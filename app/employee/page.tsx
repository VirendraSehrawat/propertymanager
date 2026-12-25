"use client";

import { ownBalance } from "@/lib/balance";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { signOut } from "firebase/auth";
import { auth, db } from "@/lib/firebase";
import { collection, onSnapshot, doc, updateDoc, arrayUnion, query, where, writeBatch, getDocs } from "firebase/firestore";
import { useUploadWithProgress, UploadProgressBar } from "@/lib/useUpload";
import { mapSnapshot } from "@/lib/firestore";
import { extendHistory, historyStart, subscribeMerged } from "@/lib/historyWindow";
import { HistoryNotice } from "@/components/employee/HistoryNotice";
import { SyncStatus } from "@/components/employee/SyncStatus";
import type { DayClose } from "@/lib/dayClose";
import { COL } from "@/lib/collections";
import { transferStayDays, buildTransferPlan } from "@/lib/transfer";
import { collectedOn, localDateKey } from "@/lib/payments";
import { buildMoveInInvoice, moveInRent } from "@/lib/meterInvoice";
import { notifyInvoiceCreated } from "@/lib/notify";
import type {
    Allocation,
    Building,
    Checklist,
    DailyLedgerEntry,
    Expense,
    InventoryItem,
    Invoice,
    LedgerEntry,
    MaintenanceTicket,
    MasterInvoice,
    Unit,
} from "@/types";
import { CollectionsTab, OccupancyTab, LedgerTab, TicketsTab, MeterTab, ExpensesTab, InventoryTab, DailyLedgerTab, MonthlyOverviewTab, HomeTab, ChecklistTab, UnitsTab, TenantsTab } from "@/components/employee";
import { DialogHost, confirmAction, toast } from "@/components/ui";
import { EmployeeBottomNav, EmployeeSubTabs } from "@/components/employee/EmployeeNav";
import { persistTab, readInitialTab, type EmployeeTab } from "@/lib/employeeNav";
import { useUsageTracking } from "@/lib/useUsageTracking";
import { buildVacatePlan } from "@/lib/vacateInvoice";
import { VacateInvoiceModal, type VacatedUnit } from "@/components/employee/modals/VacateInvoiceModal";
import { formerTenants, formerTenantEditUpdates, type FormerTenantEdit } from "@/lib/formerTenants";
import { ProfileBillingForm } from "@/components/employee/ProfileBillingForm";
import { SecurityParkingForm } from "@/components/employee/SecurityParkingForm";
import { MoveOutNoticeForm } from "@/components/employee/MoveOutNoticeForm";
import { openInvoicesToReassign } from "@/lib/allocation";

export default function EmployeeDashboard() {
    const { user, role, loading } = useAuth();
    const router = useRouter();
    const { uploadFile, uploadProgress, isUploading } = useUploadWithProgress();

    const [activeTickets, setActiveTickets] = useState<MaintenanceTicket[]>([]);
    const [resolvedTickets, setResolvedTickets] = useState<MaintenanceTicket[]>([]);
    // Start on ?tab=… or the last screen used on this device (§6.1). The page shows
    // "Loading…" until auth resolves, so reading the browser here can't cause a hydration mismatch.
    const [activeTab, setActiveTabState] = useState<EmployeeTab>(readInitialTab);
    const setActiveTab = useCallback((tab: EmployeeTab) => {
        setActiveTabState(tab);
        persistTab(tab);
    }, []);
    useUsageTracking(user, role, activeTab);

    // Meter Reading States
    const [occupiedUnits, setOccupiedUnits] = useState<Unit[]>([]);
    const [electricityRate] = useState(12); // ₹12 per unit consumed

    // Collections States
    const [allInvoices, setAllInvoices] = useState<Invoice[]>([]);
    const [isTodayCollectionsOpen, setIsTodayCollectionsOpen] = useState(false);
    const [homeMonth, setHomeMonth] = useState<string>(() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    });

    // Tenant Profile States
    const [isTenantProfileOpen, setIsTenantProfileOpen] = useState(false);
    const [profileUnit, setProfileUnit] = useState<Unit | null>(null);
    const [profileName, setProfileName] = useState("");
    const [profilePhone, setProfilePhone] = useState("");
    const [profileEmail, setProfileEmail] = useState("");
    const [profileNote, setProfileNote] = useState("");
    const [isSavingProfile, setIsSavingProfile] = useState(false);
    const [profileDocName, setProfileDocName] = useState("");
    const [profileDocFile, setProfileDocFile] = useState<File | null>(null);
    const [isUploadingDoc, setIsUploadingDoc] = useState(false);

    // Ledger state
    const [allLedgerEntries, setAllLedgerEntries] = useState<LedgerEntry[]>([]);
    // Start of the loaded history (§7.1): YYYY-MM-DD, or "" once everything is loaded.
    const [historyFrom, setHistoryFrom] = useState(() => historyStart(new Date()));
    const ensureHistory = useCallback((target: string) => setHistoryFrom(current => extendHistory(current, target)), []);
    // Corporate master-invoice payment rows live in `ledgerEntries`; only
    // today's are needed (for "Collected Today"), so the listener is scoped.
    const [recentMasterLedgerEntries, setRecentMasterLedgerEntries] = useState<LedgerEntry[]>([]);

    // Master invoices (corporate billing wrappers)
    const [masterInvoices, setMasterInvoices] = useState<MasterInvoice[]>([]);

    // Unit Management States
    const [allUnits, setAllUnits] = useState<Unit[]>([]);
    const [buildings, setBuildings] = useState<Building[]>([]);
    const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
    const [assignUnit, setAssignUnit] = useState<Unit | null>(null);
    const [assignEmail, setAssignEmail] = useState("");
    const [assignName, setAssignName] = useState("");
    const [assignPhone, setAssignPhone] = useState("");
    const [assignMode, setAssignMode] = useState<"new" | "existing">("new");
    const [assignExistingUnit, setAssignExistingUnit] = useState("");
    const [assignPaymentDay, setAssignPaymentDay] = useState("");
    const [assignSecurityDeposit, setAssignSecurityDeposit] = useState("");
    // First invoice on move-in: pro-rated rent from the move-in date + opening meter reading.
    const [assignMoveInDate, setAssignMoveInDate] = useState(() => localDateKey(new Date()));
    const [assignOpeningReading, setAssignOpeningReading] = useState("");
    const [assignFirstInvoice, setAssignFirstInvoice] = useState(true);
    const [isAssigning, setIsAssigning] = useState(false);
    // "⚡ Enter meter" from the Monthly overview opens the Meter tab on that unit + month.
    const [meterJump, setMeterJump] = useState<{ unitId: string; billingMonth: string } | null>(null);
    /** Unit to open the Checklist tab on as a move-out checklist (lease ending on Today, §3.8). */
    const [moveOutChecklistUnit, setMoveOutChecklistUnit] = useState("");
    const [isEditUnitModalOpen, setIsEditUnitModalOpen] = useState(false);
    const [editUnit, setEditUnit] = useState<Unit | null>(null);
    const [editUnitNumber, setEditUnitNumber] = useState("");
    const [editBaseRent, setEditBaseRent] = useState("");
    const [unitDocUnit, setUnitDocUnit] = useState<Unit | null>(null);
    const [unitDocName, setUnitDocName] = useState("");
    const [unitDocFile, setUnitDocFile] = useState<File | null>(null);
    const [isUnitDocModalOpen, setIsUnitDocModalOpen] = useState(false);
    const [expandedBuildings, setExpandedBuildings] = useState<string[]>([]);

    const [vacatedUnit, setVacatedUnit] = useState<VacatedUnit | null>(null);

    // Transfer Tenant States
    const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
    const [transferSourceUnit, setTransferSourceUnit] = useState<Unit | null>(null);
    const [transferDestUnit, setTransferDestUnit] = useState("");
    // Local (IST) date: toISOString() would give yesterday between 00:00 and 05:30.
    const [transferDate, setTransferDate] = useState(() => localDateKey(new Date()));
    const [transferInvoiceMode, setTransferInvoiceMode] = useState<"prorate" | "custom" | "none">("prorate");
    const [transferCustomAmount, setTransferCustomAmount] = useState("");
    const [transferCustomNote, setTransferCustomNote] = useState("");
    const [transferLastReading, setTransferLastReading] = useState("");
    const [transferCurrentRent, setTransferCurrentRent] = useState("");
    const [transferNewRent, setTransferNewRent] = useState("");
    const [isTransferring, setIsTransferring] = useState(false);
    // When the source unit has co-tenants, employee can choose to leave
    // them in the old room (true) or move them with the primary tenant
    // (false — current/legacy behavior).
    const [coTenantsStay, setCoTenantsStay] = useState(false);
    // Which co-tenant to promote to "primary" of the old unit when
    // co-tenants stay. Defaults to the first one in the list.
    const [promoteCoTenantIdx, setPromoteCoTenantIdx] = useState(0);

    // Units Search
    const [unitSearch, setUnitSearch] = useState("");

    // Global Tenant Search
    const [globalSearch, setGlobalSearch] = useState("");
    const [jumpToInvoiceId, setJumpToInvoiceId] = useState("");
    const [isGlobalSearchFocused, setIsGlobalSearchFocused] = useState(false);

    // Checklists (owned here for snapshot listener; ChecklistTab manages form state)
    const [allChecklists, setAllChecklists] = useState<Checklist[]>([]);

    // Multiple Tenants States
    const [isAddCoTenantOpen, setIsAddCoTenantOpen] = useState(false);
    const [coTenantUnit, setCoTenantUnit] = useState<Unit | null>(null);
    const [coTenantName, setCoTenantName] = useState("");
    const [coTenantPhone, setCoTenantPhone] = useState("");
    const [coTenantEmail, setCoTenantEmail] = useState("");

    // Expense States
    const [allExpenses, setAllExpenses] = useState<Expense[]>([]);

    // Allocation (Fund) States
    const [allAllocations, setAllAllocations] = useState<Allocation[]>([]);

    // Daily Ledger States
    const [dailyLedgerEntries, setDailyLedgerEntries] = useState<DailyLedgerEntry[]>([]);
    const [dayCloses, setDayCloses] = useState<(DayClose & { id: string })[]>([]);
    // Units whose tenant got today's automatic Telegram payment reminder.
    const [remindedUnitIds, setRemindedUnitIds] = useState<ReadonlySet<string>>(new Set());

    // Inventory States
    const [allInventory, setAllInventory] = useState<InventoryItem[]>([]);

    // Report Issue States
    // Comment on ticket States
    // (Ticket state + handlers moved into components/employee/TicketsTab.tsx)

    useEffect(() => {
        if (!loading && (!user || role !== "employee")) {
            router.push("/");
        }
        if (role === "employee") document.title = "Employee Portal | Property Manager";
    }, [user, role, loading, router]);

    useEffect(() => {
        if (role !== "employee") return;

        const unsubUnits = onSnapshot(query(collection(db, "units"), where("status", "==", "occupied")), (snapshot) => {
            setOccupiedUnits(mapSnapshot<Unit>(snapshot).sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true })));
        });

        const unsubMasterInvoices = onSnapshot(collection(db, "masterInvoices"), (snapshot) => {
            setMasterInvoices(mapSnapshot<MasterInvoice>(snapshot));
        });

        const unsubAllUnits = onSnapshot(collection(db, "units"), (snapshot) => {
            setAllUnits(mapSnapshot<Unit>(snapshot).sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true })));
        });

        const unsubBuildings = onSnapshot(collection(db, "buildings"), (snapshot) => {
            setBuildings(mapSnapshot<Building>(snapshot));
        });

        const unsubChecklists = onSnapshot(collection(db, "checklists"), (snapshot) => {
            setAllChecklists(mapSnapshot<Checklist>(snapshot).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
        });

        const unsubExpenses = onSnapshot(collection(db, "expenses"), (snapshot) => {
            setAllExpenses(mapSnapshot<Expense>(snapshot).filter(e => !e.deleted).sort((a, b) => new Date(b.date || b.createdAt).getTime() - new Date(a.date || a.createdAt).getTime()));
        });

        const unsubInventory = onSnapshot(collection(db, "inventory"), (snapshot) => {
            setAllInventory(mapSnapshot<InventoryItem>(snapshot).sort((a, b) => (a.name || "").localeCompare(b.name || "")));
        });

        const unsubAllocations = onSnapshot(collection(db, "allocations"), (snapshot) => {
            setAllAllocations(mapSnapshot<Allocation>(snapshot).sort((a, b) => new Date(b.date || b.createdAt).getTime() - new Date(a.date || a.createdAt).getTime()));
        });

        const unsubDayCloses = onSnapshot(collection(db, COL.dayCloses), (snapshot) => {
            setDayCloses(mapSnapshot<DayClose>(snapshot).map(c => ({ ...c, date: c.date || c.id })));
        });

        const unsubReminders = onSnapshot(query(collection(db, COL.paymentReminders), where("sentOn", "==", localDateKey(new Date()))), (snapshot) => {
            const sent = mapSnapshot<{ unitId?: string; ok?: boolean }>(snapshot).filter(r => r.ok && r.unitId);
            setRemindedUnitIds(new Set(sent.map(r => r.unitId as string)));
        });

        // Rows created since local midnight. If the page stays open past
        // midnight the bound goes stale, but `collectedOn` still filters by day.
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const unsubMasterLedger = onSnapshot(query(collection(db, "ledgerEntries"), where("createdAt", ">=", startOfToday.toISOString())), (snapshot) => {
            setRecentMasterLedgerEntries(mapSnapshot<LedgerEntry>(snapshot));
        });

        return () => { unsubUnits(); unsubMasterInvoices(); unsubAllUnits(); unsubBuildings(); unsubChecklists(); unsubExpenses(); unsubInventory(); unsubAllocations(); unsubDayCloses(); unsubReminders(); unsubMasterLedger(); };
    }, [role]);

    // §7.1: the large collections are loaded from a history window (default: this
    // month and the 3 before), plus anything still open whatever its age. Screens
    // that need older data widen the window with `ensureHistory`.
    useEffect(() => {
        if (role !== "employee") return;
        const since = historyFrom; // YYYY-MM-DD, or "" for everything
        const sinceIso = since ? new Date(`${since}T00:00:00`).toISOString() : "";

        // Invoices: every open one, plus those created, paid or written off in the window.
        const unsubInvoices = subscribeMerged<Invoice>(
            since
                ? [
                    query(collection(db, COL.invoices), where("status", "in", ["unpaid", "pending", "written-off"])),
                    query(collection(db, COL.invoices), where("createdAt", ">=", sinceIso)),
                    query(collection(db, COL.invoices), where("paidAt", ">=", sinceIso)),
                ]
                : [query(collection(db, COL.invoices))],
            setAllInvoices,
        );

        // Payment history rows created in the window.
        const unsubLedger = subscribeMerged<LedgerEntry>(
            [since ? query(collection(db, COL.ledger), where("createdAt", ">=", sinceIso)) : query(collection(db, COL.ledger))],
            rows => setAllLedgerEntries(rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())),
        );

        // Daily ledger rows dated in the window.
        const unsubDailyLedger = subscribeMerged<DailyLedgerEntry>(
            [since ? query(collection(db, COL.dailyLedger), where("date", ">=", since)) : query(collection(db, COL.dailyLedger))],
            rows => setDailyLedgerEntries(rows.filter(e => !e.deleted).sort((a, b) => (b.date || "").localeCompare(a.date || ""))),
        );

        // Tickets: every open one, plus those resolved in the window.
        const unsubTickets = subscribeMerged<MaintenanceTicket>(
            since
                ? [
                    query(collection(db, COL.maintenance), where("status", "in", ["pending", "in-progress"])),
                    query(collection(db, COL.maintenance), where("resolvedAt", ">=", sinceIso)),
                ]
                : [query(collection(db, COL.maintenance))],
            tickets => {
                tickets.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
                setActiveTickets(tickets.filter(t => t.status !== "resolved"));
                setResolvedTickets(tickets.filter(t => t.status === "resolved"));
            },
        );

        return () => { unsubInvoices(); unsubLedger(); unsubDailyLedger(); unsubTickets(); };
    }, [role, historyFrom]);

    const handleLogout = async () => {
        await signOut(auth);
        router.push("/");
    };

    const openTenantProfile = (unit: Unit) => {
        setProfileUnit(unit);
        setProfileName(unit.tenantName || "");
        setProfilePhone(unit.tenantPhone || "");
        setProfileEmail(unit.tenantEmail || "");
        setProfileNote("");
        setIsTenantProfileOpen(true);
    };

    const handleSaveTenantProfile = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!profileUnit) return;
        setIsSavingProfile(true);
        try {
            const newEmail = profileEmail.trim().toLowerCase();
            const oldEmail = (profileUnit.tenantEmail || "").toLowerCase();
            const batch = writeBatch(db);
            batch.update(doc(db, "units", profileUnit.id), { tenantName: profileName, tenantPhone: profilePhone, tenantEmail: newEmail });
            // Their open invoices follow the new email, so they still count in
            // carry-forward, due dates, reminders and the tenant's own portal.
            const moved = newEmail !== oldEmail
                ? openInvoicesToReassign(allInvoices, profileUnit)
                : [];
            moved.forEach(inv => batch.update(doc(db, "invoices", inv.id), { tenantEmail: newEmail }));
            await batch.commit();
            if (moved.length > 0) toast.success(`Saved. ${moved.length} open invoice${moved.length === 1 ? "" : "s"} moved to the new email.`);
            setIsTenantProfileOpen(false); setProfileUnit(null);
        } catch (error) { console.error(error); toast.error("Failed to update tenant."); } finally { setIsSavingProfile(false); }
    };

    const handleSaveFormerTenant = async (key: string, edit: FormerTenantEdit) => {
        try {
            const batch = writeBatch(db);
            formerTenantEditUpdates(allUnits, key, edit).forEach(u => batch.update(doc(db, "units", u.unitId), { tenantHistory: u.tenantHistory }));
            await batch.commit();
            toast.success("Former tenant updated.");
        } catch (error) { console.error(error); toast.error("Failed to update tenant."); throw error; }
    };

    const handleAddNote = async () => {
        if (!profileUnit || !profileNote.trim()) return;
        try {
            await updateDoc(doc(db, "units", profileUnit.id), { notes: arrayUnion({ text: profileNote.trim(), author: "Staff", createdAt: new Date().toISOString() }) });
            setProfileNote("");
            // Refresh profileUnit from occupiedUnits
            const updated = occupiedUnits.find(u => u.id === profileUnit.id);
            if (updated) setProfileUnit({ ...updated });
        } catch (error) { console.error(error); toast.error("Failed to add note."); }
    };

    const handleUploadTenantDoc = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!profileUnit || !profileDocName || !profileDocFile) return;
        setIsUploadingDoc(true);
        try {
            const fileUrl = await uploadFile(`tenant_docs/${profileUnit.id}/${Date.now()}_${profileDocFile.name}`, profileDocFile);
            await updateDoc(doc(db, "units", profileUnit.id), { documents: arrayUnion({ name: profileDocName, url: fileUrl, uploadedAt: new Date().toISOString() }) });
            setProfileDocName(""); setProfileDocFile(null);
        } catch (error) { console.error(error); toast.error("Failed to upload document."); } finally { setIsUploadingDoc(false); }
    };

    // --- Unit Management Handlers ---
    const vacantUnits = allUnits.filter(u => u.status === "vacant");
    const todayCollected = collectedOn([...allLedgerEntries, ...recentMasterLedgerEntries], localDateKey(new Date()));
    const occupiedForAssign = allUnits.filter(u => u.status === "occupied");
    const formerTenantList = formerTenants(allUnits);

    /** Payment day the first invoice is pro-rated to: the form's, or the transferring tenant's. */
    const assignSourceUnit = assignMode === "existing" ? occupiedForAssign.find(u => u.id === assignExistingUnit) : undefined;
    const assignEffectivePaymentDay = assignMode === "new" ? Number(assignPaymentDay) || undefined : Number(assignSourceUnit?.paymentDay) || undefined;
    const assignRentPreview = assignUnit && assignMoveInDate
        ? moveInRent(Number(assignUnit.baseRent || 0), assignMoveInDate, assignEffectivePaymentDay)
        : null;

    const handleAssignTenant = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!assignUnit) return;
        if (assignMode === "new" && !assignName && !assignEmail && !assignPhone) { toast.error("Please enter at least a name, email, or phone."); return; }
        const source = assignMode === "existing" ? assignSourceUnit : undefined;
        if (assignMode === "existing" && !source) return;

        const tenantEmail = assignMode === "new" ? (assignEmail ? assignEmail.toLowerCase() : "") : (source?.tenantEmail || "");
        const isToday = assignMoveInDate === localDateKey(new Date());
        const [my, mm, md] = assignMoveInDate.split("-").map(Number);
        const moveInDate = isToday ? new Date().toISOString() : new Date(my, mm - 1, md).toISOString();
        const openingReading = assignOpeningReading !== "" ? Number(assignOpeningReading) : Number(assignUnit.lastMeterReading || 0);

        setIsAssigning(true);
        try {
            const batch = writeBatch(db);
            batch.update(doc(db, "units", assignUnit.id), assignMode === "new"
                ? {
                    status: "occupied",
                    tenantEmail,
                    tenantName: assignName,
                    tenantPhone: assignPhone,
                    moveInDate,
                    lastMeterReading: openingReading,
                    // A new tenant starts without a lease end; never inherit the previous tenant's.
                    leaseStart: "",
                    leaseEnd: "",
                    plannedMoveOut: "",
                    ...(assignPaymentDay ? { paymentDay: Number(assignPaymentDay) } : {}),
                    ...(assignSecurityDeposit ? { securityDeposit: Number(assignSecurityDeposit), securityDepositDate: new Date().toISOString() } : {})
                }
                : { status: "occupied", tenantEmail, tenantName: source?.tenantName || "", tenantPhone: source?.tenantPhone || "", moveInDate, lastMeterReading: openingReading, leaseStart: source?.leaseStart || "", leaseEnd: source?.leaseEnd || "", plannedMoveOut: "",
                    // The first invoice runs to this payment day, so the unit must bill on it too.
                    ...(assignEffectivePaymentDay ? { paymentDay: Number(assignEffectivePaymentDay) } : {}) });

            const firstInvoice = assignFirstInvoice
                ? buildMoveInInvoice({ unit: assignUnit, tenantEmail, moveInDate: assignMoveInDate, paymentDay: assignEffectivePaymentDay, openingReading })
                : null;
            if (firstInvoice) batch.set(doc(db, "invoices", firstInvoice.invoiceId), firstInvoice.fields);
            await batch.commit();
            if (firstInvoice) notifyInvoiceCreated(firstInvoice.invoiceId);

            setIsAssignModalOpen(false); setAssignUnit(null); setAssignEmail(""); setAssignName(""); setAssignPhone(""); setAssignPaymentDay(""); setAssignSecurityDeposit(""); setAssignExistingUnit("");
            const verb = assignMode === "new" ? "moved in to" : "transferred to";
            toast.success(firstInvoice
                ? `✅ Tenant ${verb} ${assignUnit.unitNumber}.\n\n📄 First invoice ₹${firstInvoice.rent.rent.toLocaleString("en-IN")} created for ${firstInvoice.rent.rentPeriod}${firstInvoice.rent.fullMonth ? "" : ` (${firstInvoice.rent.days} days)`}. It's in Collections.`
                : `✅ Tenant ${verb} ${assignUnit.unitNumber}.\n\n📄 No invoice created. The next Meter round will bill rent and electricity from reading ${openingReading}.`);
        } catch (error) { console.error(error); toast.error("Failed to assign tenant."); } finally { setIsAssigning(false); }
    };

    const handleEditUnit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editUnit || !editUnitNumber || !editBaseRent) return;
        try {
            await updateDoc(doc(db, "units", editUnit.id), { unitNumber: editUnitNumber, baseRent: Number(editBaseRent) });

            // Update unit name in active invoices if it changed
            if (editUnitNumber !== editUnit.unitNumber) {
                const activeInvSnap = await getDocs(query(collection(db, "invoices"), where("unitId", "==", editUnit.id), where("status", "in", ["unpaid", "pending"])));
                const batch = writeBatch(db);
                activeInvSnap.docs.forEach(d => batch.update(d.ref, { unitNumber: editUnitNumber }));
                if (activeInvSnap.docs.length > 0) await batch.commit();
            }

            setIsEditUnitModalOpen(false); setEditUnit(null);
        } catch (error) { console.error(error); toast.error("Failed to update unit."); }
    };

    // After a move-out the unit shows "🧹 Getting ready" until it's cleaned / checked (§3.8).
    const handleMarkUnitReady = async (unit: Unit) => {
        try {
            await updateDoc(doc(db, "units", unit.id), { readyForLet: true, readyAt: new Date().toISOString(), readyBy: user?.email || "" });
            toast.success(`${unit.unitNumber} is ready for the next tenant.`);
        } catch (error) { console.error(error); toast.error("Failed to update the unit."); }
    };

    const handleRemoveTenant = async (unitId: string) => {
        const unit = allUnits.find(u => u.id === unitId);
        const { deposit, deduction, refund, historyEntry, unitUpdate } = buildVacatePlan(unit, new Date().toISOString());

        let msg = "Their details move to the unit's tenant history.";
        if (deposit > 0) {
            msg = `💰 Security Deposit: ₹${deposit.toLocaleString("en-IN")}${deduction > 0 ? `\n⚠️ Deduction: ₹${deduction.toLocaleString("en-IN")}` : ""}\n✅ Refund Due: ₹${refund.toLocaleString("en-IN")}\n\nMake sure to return the security deposit to the tenant.`;
        }
        if (!(await confirmAction({ title: `Remove tenant from ${unit?.unitNumber || "this unit"}?`, message: msg, confirmLabel: "Remove tenant", destructive: true }))) return;
        try {
            await updateDoc(doc(db, "units", unitId), { tenantHistory: arrayUnion(historyEntry), ...unitUpdate });
            setVacatedUnit({
                id: unitId,
                unitNumber: unit?.unitNumber || "",
                tenantEmail: unit?.tenantEmail || "",
                tenantName: unit?.tenantName || "",
                baseRent: Number(unit?.baseRent || 0),
                // Captured before the unit was cleared, for the pro-rated final bill (§3.8).
                paymentDay: Number(unit?.paymentDay) || undefined,
                moveInDate: unit?.moveInDate || "",
                lastMeterReading: Number(unit?.lastMeterReading || 0),
                electricityRate: Number(unit?.electricityRate) > 0 ? Number(unit?.electricityRate) : electricityRate,
                securityDeposit: deposit,
                securityDeduction: deduction,
                buildingId: unit?.buildingId,
            });
            const leaver = (unit?.tenantEmail || "").toLowerCase();
            const unpaidForUnit = allInvoices.filter(inv => inv.unitId === unitId && (inv.status === "unpaid" || inv.status === "pending")
                && (!leaver || !inv.tenantEmail || inv.tenantEmail.toLowerCase() === leaver));
            const unpaidNote = unpaidForUnit.length > 0
                ? `\n\n⚠️ ${unpaidForUnit.length} unpaid invoice(s) still open for this unit — settle or write them off before billing the new tenant.`
                : "";
            const readyNote = `\n\n🧹 ${unit?.unitNumber || "The unit"} shows as "Getting ready" in Units until you mark it ready for the next tenant.`;
            if (deposit > 0) {
                toast.success(`✅ Tenant removed.\n\n💰 Please return ₹${refund.toLocaleString("en-IN")} security deposit to the tenant.${unpaidNote}${readyNote}`);
            } else {
                toast.success(`✅ Tenant removed.${unpaidNote}${readyNote}`);
            }
        } catch (error) { console.error(error); toast.error("Failed to remove tenant."); }
    };

    const handleUnitDocUpload = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!unitDocUnit || !unitDocName || !unitDocFile) return;
        setIsUploadingDoc(true);
        try {
            const fileUrl = await uploadFile(`tenant_docs/${unitDocUnit.id}/${Date.now()}_${unitDocFile.name}`, unitDocFile);
            await updateDoc(doc(db, "units", unitDocUnit.id), { documents: arrayUnion({ name: unitDocName, url: fileUrl, uploadedAt: new Date().toISOString() }) });
            setIsUnitDocModalOpen(false); setUnitDocUnit(null); setUnitDocName(""); setUnitDocFile(null);
        } catch (error) { console.error(error); toast.error("Failed to upload document."); } finally { setIsUploadingDoc(false); }
    };

    // --- Transfer Tenant Handler ---
    const openTransferModal = (unit: Unit) => {
        setTransferSourceUnit(unit);
        setTransferDestUnit("");
        setTransferDate(localDateKey(new Date()));
        setTransferInvoiceMode("prorate");
        setTransferCustomAmount("");
        setTransferCustomNote("");
        setTransferLastReading(String(unit.lastMeterReading || 0));
        setTransferCurrentRent(String(unit.baseRent || ""));
        setTransferNewRent("");
        setCoTenantsStay(false);
        setPromoteCoTenantIdx(0);
        setIsTransferModalOpen(true);
    };

    const handleTransferTenant = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!transferSourceUnit || !transferDestUnit) return;
        const destUnit = allUnits.find(u => u.id === transferDestUnit);
        if (!destUnit) return;
        if (destUnit.status === "occupied") { toast.error("Destination unit is already occupied."); return; }

        setIsTransferring(true);
        try {
            const batch = writeBatch(db);
            const now = new Date().toISOString();
            // "YYYY-MM-DD" as a LOCAL date — new Date("2026-11-10") is UTC midnight (05:30 IST),
            // which counted one extra day of rent.
            const [tdY, tdM, tdD] = transferDate.split("-").map(Number);
            const tDate = new Date(tdY, tdM - 1, tdD);
            /** Final reading on the old unit, so its next bill doesn't charge these units again. */
            let sourceFinalReading: number | null = null;

            // --- Generate invoice for old unit ---
            if (transferInvoiceMode !== "none") {
                const monthName = tDate.toLocaleString("default", { month: "long", year: "numeric" });
                const invoiceId = `inv_${transferSourceUnit.id}_transfer_${transferDate}`;

                let totalAmount: number;
                let invoiceData: Record<string, unknown> = {
                    unitId: transferSourceUnit.id,
                    unitNumber: transferSourceUnit.unitNumber,
                    tenantEmail: transferSourceUnit.tenantEmail || "",
                    billingPeriod: `${monthName} (Transfer)`,
                    status: "unpaid",
                    transactionId: "",
                    isCustom: true,
                    createdAt: now,
                    manualUnitsReason: `Room transfer on ${transferDate}`,
                };

                if (transferInvoiceMode === "prorate") {
                    // Pro-rate: days in month tenant stayed
                    const daysInMonth = new Date(tDate.getFullYear(), tDate.getMonth() + 1, 0).getDate();
                    const daysStayed = transferStayDays(transferDate, transferSourceUnit.moveInDate);
                    const currentRoomRent = transferCurrentRent !== "" ? Number(transferCurrentRent) : Number(transferSourceUnit.baseRent || 0);
                    const proratedRent = Math.round((currentRoomRent / daysInMonth) * daysStayed);

                    // Electricity: if last reading provided, use difference
                    const prevReading = Number(transferSourceUnit.lastMeterReading || 0);
                    const currReading = transferLastReading ? Number(transferLastReading) : prevReading;
                    const unitsConsumed = Math.max(0, currReading - prevReading);
                    if (currReading >= prevReading) sourceFinalReading = currReading;
                    const transferRate = Number(transferSourceUnit.electricityRate) > 0 ? Number(transferSourceUnit.electricityRate) : electricityRate;
                    const elecCharge = unitsConsumed * transferRate;

                    totalAmount = proratedRent + elecCharge;
                    invoiceData = {
                        ...invoiceData,
                        baseRent: proratedRent,
                        previousReading: prevReading,
                        currentReading: currReading,
                        electricityConsumed: unitsConsumed,
                        electricityRate: transferRate,
                        electricityCharge: elecCharge,
                        totalAmount,
                    };
                } else {
                    // Custom amount
                    totalAmount = Number(transferCustomAmount) || 0;
                    invoiceData = {
                        ...invoiceData,
                        baseRent: totalAmount,
                        electricityCharge: 0,
                        electricityConsumed: 0,
                        totalAmount,
                        manualUnitsReason: transferCustomNote || `Custom transfer invoice — ${transferDate}`,
                    };
                }

                batch.set(doc(db, "invoices", invoiceId), invoiceData);
            }

            // --- Build the transfer plan (pure logic in lib/transfer.ts) ---
            const plan = buildTransferPlan({
                source: transferSourceUnit,
                destUnitId: transferDestUnit,
                transferDate,
                coTenantsStay,
                promoteCoTenantIdx,
                now,
                destUnitNumber: destUnit.unitNumber,
            });

            // --- Source unit update ---
            batch.update(doc(db, "units", transferSourceUnit.id), {
                tenantHistory: arrayUnion(plan.historyEntry),
                ...plan.sourceUpdate,
                ...(sourceFinalReading !== null ? { lastMeterReading: sourceFinalReading } : {}),
            });

            // --- Assign tenant to destination unit ---
            const destUpdate: Record<string, unknown> = { ...plan.destUpdate };
            if (transferNewRent !== "") {
                destUpdate.baseRent = Number(transferNewRent);
            }
            batch.update(doc(db, "units", transferDestUnit), destUpdate);

            await batch.commit();
            const hasCoTenants = (transferSourceUnit.coTenants?.length ?? 0) > 0;
            const coTenantMsg = hasCoTenants
                ? (plan.keepCoTenantsInSource
                    ? `\n🏠 Co-tenant(s) stayed in ${transferSourceUnit.unitNumber}`
                    : `\n👥 Co-tenant(s) moved to ${destUnit.unitNumber}`)
                : "";
            toast.success(`✅ Tenant transferred from ${transferSourceUnit.unitNumber} → ${destUnit.unitNumber}${transferInvoiceMode !== "none" ? "\n📄 Invoice generated for old unit." : ""}${coTenantMsg}`);
            setIsTransferModalOpen(false);
            setTransferSourceUnit(null);
        } catch (error) {
            console.error(error);
            toast.error("Failed to transfer tenant.");
        } finally {
            setIsTransferring(false);
        }
    };

    // --- Checklist Handlers ---


    // --- Multiple Tenants (Co-Tenants) ---
    const handleAddCoTenant = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!coTenantUnit || (!coTenantEmail && !coTenantName && !coTenantPhone)) { toast.error("Please enter at least a name, email, or phone."); return; }
        try {
            const newCoTenant = { name: coTenantName, phone: coTenantPhone, email: coTenantEmail ? coTenantEmail.toLowerCase() : "", addedAt: new Date().toISOString() };
            await updateDoc(doc(db, "units", coTenantUnit.id), { coTenants: arrayUnion(newCoTenant) });
            setIsAddCoTenantOpen(false); setCoTenantUnit(null); setCoTenantName(""); setCoTenantPhone(""); setCoTenantEmail("");
        } catch (error) { console.error(error); toast.error("Failed to add co-tenant."); }
    };

    const handleRemoveCoTenant = async (unitId: string, coTenant: { addedAt: string; name?: string; email?: string; phone?: string }) => {
        if (!(await confirmAction({ title: `Remove co-tenant ${coTenant.name || coTenant.email || coTenant.phone}?`, message: "They will no longer be listed on this unit.", confirmLabel: "Remove", destructive: true }))) return;
        try {
            const unitDoc = allUnits.find(u => u.id === unitId);
            const updatedCoTenants = (unitDoc?.coTenants || []).filter((ct) => ct.addedAt !== coTenant.addedAt);
            await updateDoc(doc(db, "units", unitId), { coTenants: updatedCoTenants });
        } catch (error) { console.error(error); toast.error("Failed to remove co-tenant."); }
    };

    // --- Inventory Handlers ---
    // (moved into components/employee/InventoryTab.tsx)

    // Counts on the bottom navigation and sub-tabs.
    const currentMonthLabel = new Date().toLocaleString("default", { month: "long", year: "numeric" });
    const navBadges: Partial<Record<EmployeeTab, number>> = {
        collections: allInvoices.filter(inv => inv.status === "unpaid" || inv.status === "pending").length,
        active: activeTickets.length,
        meter: occupiedUnits.filter(u => !allInvoices.some(inv => inv.unitId === u.id && inv.billingPeriod === currentMonthLabel)).length,
    };

    if (loading) return <div className="min-h-screen flex items-center justify-center bg-gray-50">Loading...</div>;
    if (!user || role !== "employee") return null;

    return (
        <div className="min-h-screen bg-gray-100 pb-28">
            {/* MOBILE FRIENDLY NAV */}
            <nav className="bg-orange-600 px-4 py-4 flex justify-between items-center text-white shadow-md sticky top-0 z-10">
                <div>
                    <h1 className="text-xl font-bold tracking-tight">Staff Portal</h1>
                    <p className="text-xs text-orange-200">{user.email}</p>
                </div>
                <button onClick={handleLogout} className="text-sm bg-orange-700 hover:bg-orange-800 px-3 py-2 rounded-md font-medium transition shadow-sm">
                    Log Out
                </button>
                <Link href="/employee/help" className="text-sm bg-orange-700 hover:bg-orange-800 px-3 py-2 rounded-md font-medium transition shadow-sm">
                    ❓ Help
                </Link>
            </nav>
            {/* Offline / waiting-to-sync badge (§7.2). */}
            <div className="max-w-2xl mx-auto px-4 pt-2 empty:hidden"><SyncStatus /></div>

            <main className="p-4 max-w-2xl mx-auto space-y-6 mt-2">

                {/* GLOBAL TENANT SEARCH */}
                <div className="relative">
                    <input
                        type="text"
                        placeholder="🔍 Quick search tenant by name or phone..."
                        value={globalSearch}
                        onChange={(e) => setGlobalSearch(e.target.value)}
                        onFocus={() => setIsGlobalSearchFocused(true)}
                        onBlur={() => setTimeout(() => setIsGlobalSearchFocused(false), 200)}
                        className="w-full px-4 py-3 border border-gray-300 rounded-xl text-sm shadow-sm focus:border-orange-400 focus:ring-2 focus:ring-orange-100 outline-none bg-white"
                    />
                    {globalSearch.trim() && isGlobalSearchFocused && (() => {
                        const q = globalSearch.toLowerCase().trim();
                        const results = allUnits.filter(u => u.status === "occupied" && ((u.tenantName && u.tenantName.toLowerCase().includes(q)) || (u.tenantPhone && u.tenantPhone.includes(q)) || (u.tenantEmail && u.tenantEmail.toLowerCase().includes(q)) || (u.unitNumber && u.unitNumber.toLowerCase().includes(q))));
                        return results.length > 0 ? (
                            <div className="absolute top-full left-0 right-0 mt-1 bg-white rounded-xl border border-gray-200 shadow-lg z-40 max-h-64 overflow-y-auto">
                                {results.map(u => {
                                    // Oldest pending invoice for this unit — "Record Payment" jumps
                                    // straight to Collections' settle modal for it (no scrolling).
                                    const duePending = allInvoices
                                        .filter(inv => inv.unitId === u.id && (inv.status === "unpaid" || inv.status === "pending") && !inv.masterInvoiceId)
                                        .sort((a, b) => new Date(a.billingPeriod || "").getTime() - new Date(b.billingPeriod || "").getTime())[0];
                                    const due = duePending ? ownBalance(duePending) : 0;
                                    return (
                                        <div key={u.id} className="px-4 py-3 flex justify-between items-center hover:bg-orange-50 border-b border-gray-100 last:border-0">
                                            <button onClick={() => { openTenantProfile(u); setGlobalSearch(""); }} className="text-left flex-1 min-w-0">
                                                <p className="font-bold text-gray-900 text-sm">{u.tenantName || u.tenantEmail || "—"}</p>
                                                <p className="text-[10px] text-gray-500">{u.unitNumber} {u.tenantPhone ? `· ${u.tenantPhone}` : ""}</p>
                                                {duePending && <p className="text-[10px] font-bold text-red-600 mt-0.5">Due ₹{due.toLocaleString("en-IN")} · {duePending.billingPeriod}</p>}
                                            </button>
                                            {duePending ? (
                                                <button
                                                    onClick={() => { setJumpToInvoiceId(duePending.id); setActiveTab("collections"); setGlobalSearch(""); }}
                                                    className="shrink-0 ml-2 text-xs font-bold bg-green-600 text-white px-3 py-1.5 rounded-lg hover:bg-green-700"
                                                >💳 Record Payment</button>
                                            ) : (
                                                <span className="shrink-0 ml-2 text-xs text-orange-600 font-medium">View →</span>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        ) : (
                            <div className="absolute top-full left-0 right-0 mt-1 bg-white rounded-xl border border-gray-200 shadow-lg z-40 p-4 text-center">
                                <p className="text-sm text-gray-500">No tenants found for &quot;{globalSearch}&quot;</p>
                            </div>
                        );
                    })()}
                </div>

                {/* Sub-tabs of the current section (e.g. Collections | Monthly); main nav is at the bottom. */}
                <EmployeeSubTabs activeTab={activeTab} onSelect={setActiveTab} badges={navBadges} />

                {/* HOME / DAILY SUMMARY TAB */}
                {activeTab === "home" && (
                    <HomeTab
                        allInvoices={allInvoices}
                        occupiedUnits={occupiedUnits}
                        allUnits={allUnits}
                        vacantUnits={vacantUnits}
                        activeTickets={activeTickets}
                        resolvedTickets={resolvedTickets}
                        allExpenses={allExpenses}
                        allLedgerEntries={allLedgerEntries}
                        todayCollected={todayCollected}
                        homeMonth={homeMonth}
                        setHomeMonth={(m) => { setHomeMonth(m); ensureHistory(m); }}
                        onNavigate={setActiveTab}
                        onOpenTodayCollections={() => setIsTodayCollectionsOpen(true)}
                        onRecordPayment={(invoiceId) => { setJumpToInvoiceId(invoiceId); setActiveTab("collections"); }}
                        openTenantProfile={openTenantProfile}
                        buildings={buildings}
                        remindedUnitIds={remindedUnitIds}
                        currentUserEmail={user?.email || ""}
                        onOpenMoveOutChecklist={(unitId) => { setMoveOutChecklistUnit(unitId); setActiveTab("checklist"); }}
                    />
                )}

                {/* COLLECTIONS TAB */}
                {activeTab === "collections" && (
                    <HistoryNotice from={historyFrom} onLoadAll={() => ensureHistory("all")} what="Paid invoices and payment history" />
                )}
                {activeTab === "collections" && (
                    <CollectionsTab allInvoices={allInvoices} occupiedUnits={occupiedUnits} electricityRate={electricityRate} openTenantProfile={openTenantProfile} allLedgerEntries={allLedgerEntries} masterInvoices={masterInvoices} userEmail={user?.email || "employee"} jumpToInvoiceId={jumpToInvoiceId} onJumpConsumed={() => setJumpToInvoiceId("")} />
                )}

                {/* METER READING TAB */}
                {activeTab === "meter" && (
                    <MeterTab
                        occupiedUnits={occupiedUnits}
                        allInvoices={allInvoices}
                        electricityRate={electricityRate}
                        buildings={buildings}
                        initialUnitId={meterJump?.unitId}
                        initialBillingMonth={meterJump?.billingMonth}
                        onInitialConsumed={() => setMeterJump(null)}
                        onNeedHistory={ensureHistory}
                    />
                )}

                {/* LEDGER TAB */}
                {activeTab === "ledger" && (
                    <>
                        <HistoryNotice from={historyFrom} onLoadAll={() => ensureHistory("all")} what="Payments" />
                        <LedgerTab allLedgerEntries={allLedgerEntries} occupiedUnits={occupiedUnits} />
                    </>
                )}

                {/* DAILY LEDGER TAB */}
                {activeTab === "daily" && (
                    <DailyLedgerTab onNeedHistory={ensureHistory} entries={dailyLedgerEntries} buildings={buildings} allUnits={allUnits} currentUserEmail={user?.email || ""} onGoToCollections={() => setActiveTab("collections")} dayCloses={dayCloses} />
                )}

                {/* MONTHLY OVERVIEW TAB */}
                {activeTab === "monthly" && (
                    <MonthlyOverviewTab
                        onNeedHistory={ensureHistory}
                        allUnits={allUnits}
                        buildings={buildings}
                        allInvoices={allInvoices}
                        allExpenses={allExpenses}
                        onRecordPayment={(invoiceId) => { setJumpToInvoiceId(invoiceId); setActiveTab("collections"); }}
                        onOpenCollections={() => setActiveTab("collections")}
                        onEnterMeter={(unitId, billingMonth) => { setMeterJump({ unitId, billingMonth }); setActiveTab("meter"); }}
                        allLedgerEntries={allLedgerEntries}
                        dailyLedgerEntries={dailyLedgerEntries}
                        currentUserEmail={user?.email || ""}
                    />
                )}

                {/* UNITS TAB */}
                {activeTab === "tenants" && (
                    <TenantsTab allUnits={allUnits} onEditCurrent={openTenantProfile} onSaveFormer={handleSaveFormerTenant} />
                )}

                {activeTab === "units" && (
                    <UnitsTab
                        allUnits={allUnits}
                        onMarkReady={handleMarkUnitReady}
                        buildings={buildings}
                        unitSearch={unitSearch}
                        setUnitSearch={setUnitSearch}
                        expandedBuildings={expandedBuildings}
                        setExpandedBuildings={setExpandedBuildings}
                        onEditUnit={(unit) => {
                            setEditUnit(unit);
                            setEditUnitNumber(unit.unitNumber);
                            setEditBaseRent(String(unit.baseRent || 8000));
                            setIsEditUnitModalOpen(true);
                        }}
                        onEditTenant={openTenantProfile}
                        onAssignUnit={(unit) => {
                            setAssignUnit(unit);
                            setAssignMode("new");
                            setAssignEmail("");
                            setAssignName("");
                            setAssignPhone("");
                            setAssignExistingUnit("");
                            setAssignMoveInDate(localDateKey(new Date()));
                            setAssignOpeningReading(String(unit.lastMeterReading ?? 0));
                            setAssignFirstInvoice(true);
                            setIsAssignModalOpen(true);
                        }}
                        onRemoveTenant={handleRemoveTenant}
                        onTransferUnit={openTransferModal}
                        onUploadDoc={(unit) => {
                            setUnitDocUnit(unit);
                            setUnitDocName("");
                            setUnitDocFile(null);
                            setIsUnitDocModalOpen(true);
                        }}
                        onAddCoTenant={(unit) => {
                            setCoTenantUnit(unit);
                            setCoTenantName("");
                            setCoTenantPhone("");
                            setCoTenantEmail("");
                            setIsAddCoTenantOpen(true);
                        }}
                        onRemoveCoTenant={handleRemoveCoTenant}
                    />
                )}

                {/* OCCUPANCY DASHBOARD TAB */}
                {activeTab === "occupancy" && (
                    <OccupancyTab allUnits={allUnits} buildings={buildings} />
                )}

                {/* CHECKLIST TAB */}
                {activeTab === "checklist" && (
                    <ChecklistTab allUnits={allUnits} occupiedUnits={occupiedUnits} buildings={buildings} allChecklists={allChecklists} userEmail={user?.email || ""} initialUnitId={moveOutChecklistUnit} onInitialConsumed={() => setMoveOutChecklistUnit("")} />
                )}

                {activeTab === "expenses" && (
                    <ExpensesTab allExpenses={allExpenses} allAllocations={allAllocations} buildings={buildings} units={allUnits} userEmail={user?.email || ""} dayCloses={dayCloses} />
                )}

                {/* INVENTORY TAB */}
                {activeTab === "inventory" && (
                    <InventoryTab allInventory={allInventory} buildings={buildings} />
                )}

                {/* TICKET LIST */}
                {activeTab === "resolved" && (
                    <HistoryNotice from={historyFrom} onLoadAll={() => ensureHistory("all")} what="Resolved tasks" />
                )}
                {(activeTab === "active" || activeTab === "resolved") && (
                    <TicketsTab
                        tickets={activeTab === "active" ? activeTickets : resolvedTickets}
                        isResolved={activeTab === "resolved"}
                        allUnits={allUnits}
                        buildings={buildings}
                        userEmail={user?.email || ""}
                    />
                )}
            </main>

            {/* TENANT PROFILE MODAL */}
            {isTenantProfileOpen && profileUnit && (
                <div className="fixed inset-0 bg-black bg-opacity-60 flex items-end sm:items-center justify-center p-4 z-50 overflow-y-auto">
                    <div className="bg-white rounded-t-2xl sm:rounded-2xl p-6 w-full max-w-md shadow-2xl my-8 max-h-[calc(100dvh-2rem)] overflow-y-auto">
                        <h2 className="text-xl font-bold mb-1">👤 {profileUnit.unitNumber} — Tenant Profile</h2>
                        <p className="text-sm text-gray-500 mb-5">Edit details, manage documents, and add notes.</p>

                        {/* Edit Details */}
                        <form onSubmit={handleSaveTenantProfile} className="space-y-3 mb-5">
                            <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Name</label><input type="text" value={profileName} onChange={(e) => setProfileName(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg" /></div>
                            <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Phone</label><input type="tel" value={profilePhone} onChange={(e) => setProfilePhone(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg" /></div>
                            <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Email</label><input type="email" required value={profileEmail} onChange={(e) => setProfileEmail(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg" /></div>
                            <button type="submit" disabled={isSavingProfile} className="w-full py-2.5 bg-indigo-600 text-white rounded-lg text-sm font-bold hover:bg-indigo-700 disabled:bg-indigo-400">{isSavingProfile ? "Saving..." : "Save Details"}</button>
                        </form>

                        {/* Payment Day, Security Deposit & Electricity Rate */}
                        <ProfileBillingForm
                            key={profileUnit.id}
                            unit={profileUnit}
                            defaultElectricityRate={electricityRate}
                            onSaved={(fields) => setProfileUnit({ ...profileUnit, ...fields })}
                        />

                        {profileUnit.status === "occupied" && (
                            <SecurityParkingForm
                                key={`sp-${profileUnit.id}-${profileUnit.tenantEmail}`}
                                unit={profileUnit}
                                collectedBy={user?.email || ""}
                                onSaved={(fields) => setProfileUnit({ ...profileUnit, ...fields })}
                            />
                        )}

                        {/* Notice given → Home "Coming up" and Today (§3.8) */}
                        {profileUnit.status === "occupied" && (
                            <MoveOutNoticeForm
                                key={`notice-${profileUnit.id}`}
                                unit={profileUnit}
                                currentUserEmail={user?.email || ""}
                                onSaved={(fields) => setProfileUnit({ ...profileUnit, ...fields })}
                            />
                        )}

                        {/* Documents */}
                        <div className="border-t border-gray-200 pt-4 mb-4">
                            <h3 className="text-sm font-bold text-gray-800 mb-2">📄 Documents</h3>
                            {profileUnit.documents && profileUnit.documents.length > 0 ? (
                                <ul className="space-y-1 max-h-28 overflow-y-auto mb-3">
                                    {profileUnit.documents.map((d, i: number) => (
                                        <li key={i}><a href={d.url} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-600 hover:underline">📄 {d.name}</a></li>
                                    ))}
                                </ul>
                            ) : (<p className="text-xs text-gray-400 italic mb-3">No documents.</p>)}
                            <form onSubmit={handleUploadTenantDoc} className="flex gap-2 items-end">
                                <div className="flex-1">
                                    <input type="text" value={profileDocName} onChange={(e) => setProfileDocName(e.target.value)} placeholder="Doc name" required className="w-full px-2 py-1.5 border border-gray-300 rounded text-xs mb-1" />
                                    <input type="file" accept="image/*,.pdf" required onChange={(e) => setProfileDocFile(e.target.files ? e.target.files[0] : null)} className="w-full text-xs text-gray-500" />
                                </div>
                                <button type="submit" disabled={isUploadingDoc} className="px-3 py-1.5 bg-blue-600 text-white rounded text-xs font-bold hover:bg-blue-700 disabled:bg-blue-400">{isUploadingDoc ? "..." : "Upload"}</button>
                            </form>
                        </div>

                        {/* Invoice & Payment History — read-only, newest first. Lets staff see
                            what's been billed/collected for this tenant without leaving the
                            profile to search the Collections tab. */}
                        <div className="border-t border-gray-200 pt-4 mb-4">
                            <details>
                                <summary className="text-sm font-bold text-gray-800 mb-2 cursor-pointer">📜 Invoice & Payment History</summary>
                                <div className="mt-2 max-h-56 overflow-y-auto space-y-2">
                                    <HistoryNotice from={historyFrom} onLoadAll={() => ensureHistory("all")} what="Invoices and payments" />
                                    {(() => {
                                        const invs = allInvoices
                                            .filter(inv => inv.unitId === profileUnit.id)
                                            .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
                                        if (invs.length === 0) return <p className="text-xs text-gray-400 italic">No invoices yet.</p>;
                                        return invs.map(inv => {
                                            const total = Number(inv.totalAmount || 0);
                                            const paid = Number(inv.amountPaid || 0);
                                            const payments = allLedgerEntries
                                                .filter(l => l.invoiceId === inv.id)
                                                .sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
                                            return (
                                                <div key={inv.id} className="bg-gray-50 border border-gray-200 rounded-lg p-2 text-xs">
                                                    <div className="flex justify-between items-center">
                                                        <span className="font-bold text-gray-800">{inv.billingPeriod}</span>
                                                        <span className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded ${inv.status === "paid" ? "bg-green-100 text-green-700" : inv.status === "written-off" ? "bg-gray-200 text-gray-600" : paid > 0 ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-700"}`}>{inv.status}</span>
                                                    </div>
                                                    <p className="text-[11px] text-gray-600 mt-0.5">₹{total.toLocaleString("en-IN")} total · ₹{paid.toLocaleString("en-IN")} paid{total - paid > 0 ? ` · ₹${(total - paid).toLocaleString("en-IN")} due` : ""}</p>
                                                    {payments.length > 0 && (
                                                        <div className="mt-1 pl-2 border-l-2 border-indigo-200 space-y-0.5">
                                                            {payments.map(p => (
                                                                <div key={p.id} className="flex justify-between text-[10px] text-gray-500">
                                                                    <span>{p.createdAt ? new Date(p.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "—"} · {(p.paymentMode || "cash").toUpperCase()}{p.paymentReference ? ` · ${p.paymentReference}` : ""}</span>
                                                                    <span className="font-bold text-gray-700">₹{Number(p.amountPaid || 0).toLocaleString("en-IN")}</span>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        });
                                    })()}
                                </div>
                            </details>
                        </div>

                        {/* Notes */}
                        <div className="border-t border-gray-200 pt-4">
                            <h3 className="text-sm font-bold text-gray-800 mb-2">📝 Notes</h3>
                            <div className="max-h-32 overflow-y-auto space-y-2 mb-3">
                                {profileUnit.notes && profileUnit.notes.length > 0 ? (
                                    profileUnit.notes.map((n, i: number) => (
                                        <div key={i} className="bg-yellow-50 border border-yellow-200 rounded p-2 text-xs">
                                            <p className="text-gray-800">{n.text}</p>
                                            <p className="text-gray-400 mt-1">{n.author} • {new Date(n.createdAt).toLocaleDateString()}</p>
                                        </div>
                                    ))
                                ) : (<p className="text-xs text-gray-400 italic">No notes yet.</p>)}
                            </div>
                            <div className="flex gap-2">
                                <input type="text" value={profileNote} onChange={(e) => setProfileNote(e.target.value)} placeholder="Add a note..." className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm" />
                                <button onClick={handleAddNote} disabled={!profileNote.trim()} className="px-4 py-2 bg-yellow-500 text-white rounded-lg text-sm font-bold hover:bg-yellow-600 disabled:bg-yellow-300">Add</button>
                            </div>
                        </div>

                        <button onClick={() => { setIsTenantProfileOpen(false); setProfileUnit(null); }} className="w-full mt-5 py-3 text-gray-600 hover:bg-gray-100 rounded-xl font-bold transition">Close</button>
                    </div>
                </div>
            )}

            {/* TODAY'S COLLECTIONS MODAL */}
            {isTodayCollectionsOpen && (() => {
                const { rows: todays, total } = todayCollected;
                const TYPE_BADGE: Record<string, { label: string; cls: string }> = {
                    "payment": { label: "PAID", cls: "bg-green-100 text-green-700" },
                    "partial-payment": { label: "PARTIAL", cls: "bg-amber-100 text-amber-800" },
                    "credit": { label: "ADVANCE", cls: "bg-purple-100 text-purple-700" },
                    "master-payment": { label: "CORPORATE", cls: "bg-indigo-100 text-indigo-700" },
                };
                const decodeMode = (txn: string) => {
                    if (!txn) return { mode: "—", ref: "" };
                    if (txn === "CASH_COLLECTED") return { mode: "CASH", ref: "" };
                    if (txn === "DAILY_LEDGER_AUTOSETTLE") return { mode: "LEDGER", ref: "" };
                    if (txn.includes(":")) { const [m, ...rest] = txn.split(":"); return { mode: m, ref: rest.join(":") }; }
                    return { mode: "OTHER", ref: txn };
                };
                return (
                    <div className="fixed inset-0 bg-black/60 flex items-end sm:items-center justify-center p-4 z-50 overflow-y-auto" onClick={() => setIsTodayCollectionsOpen(false)}>
                        <div className="bg-white rounded-t-2xl sm:rounded-2xl w-full max-w-lg shadow-2xl my-8 overflow-hidden max-h-[calc(100dvh-2rem)] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                            <div className="bg-green-50 px-5 py-4 border-b border-green-200 flex justify-between items-center">
                                <div>
                                    <h2 className="text-lg font-bold text-green-800">💵 Collected Today</h2>
                                    <p className="text-xs text-green-600 mt-0.5">{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · {todays.length} payment{todays.length !== 1 ? "s" : ""} · ₹{total.toLocaleString("en-IN")}</p>
                                </div>
                                <button onClick={() => setIsTodayCollectionsOpen(false)} className="text-2xl text-gray-400 hover:text-gray-700">×</button>
                            </div>
                            <div className="max-h-[70vh] overflow-y-auto divide-y divide-gray-100">
                                {todays.length === 0 ? (
                                    <p className="text-sm text-gray-500 text-center py-10">No collections today yet.</p>
                                ) : todays.map(row => {
                                    // Newer rows carry paymentMode; older ones only encode it in transactionId.
                                    const decoded = decodeMode(row.transactionId || "");
                                    const mode = row.paymentMode ? row.paymentMode.toUpperCase() : decoded.mode;
                                    const ref = row.paymentReference || decoded.ref;
                                    const badge = TYPE_BADGE[row.type] || TYPE_BADGE.payment;
                                    return (
                                        <div key={row.id} className="px-5 py-3 hover:bg-gray-50">
                                            <div className="flex justify-between items-start gap-3">
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <span className="font-bold text-gray-900 text-sm">{row.unitNumber || "—"}</span>
                                                        <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${badge.cls}`}>{badge.label}</span>
                                                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">{mode}</span>
                                                    </div>
                                                    <p className="text-xs text-gray-600 mt-0.5 truncate">{row.tenantEmail || "—"}</p>
                                                    <p className="text-[10px] text-gray-500 mt-0.5">{row.billingPeriod}</p>
                                                    <p className="text-[10px] text-gray-500 mt-0.5">📅 {new Date(row.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</p>
                                                    {ref && <p className="text-[10px] text-gray-500 mt-0.5">🔖 {ref}</p>}
                                                    {row.paymentNote && <p className="text-[10px] text-gray-500 mt-0.5">📝 {row.paymentNote}</p>}
                                                </div>
                                                <div className="text-right shrink-0">
                                                    <p className="font-bold text-green-700 text-base">₹{Number(row.amountPaid || 0).toLocaleString("en-IN")}</p>
                                                    {row.type === "partial-payment" && row.balance < 0 && (
                                                        <p className="text-[10px] text-amber-700 mt-0.5">₹{Math.abs(row.balance).toLocaleString("en-IN")} still due</p>
                                                    )}
                                                    {row.type !== "partial-payment" && Number(row.invoiceAmount || 0) > 0 && (
                                                        <p className="text-[10px] text-gray-500 mt-0.5">of ₹{Number(row.invoiceAmount).toLocaleString("en-IN")} invoice</p>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                            <div className="px-5 py-3 border-t border-gray-200 flex justify-between items-center bg-gray-50">
                                <span className="text-sm font-bold text-gray-700">Total</span>
                                <span className="text-lg font-bold text-green-700">₹{total.toLocaleString("en-IN")}</span>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* ASSIGN TENANT MODAL */}
            {isAssignModalOpen && assignUnit && (
                <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setIsAssignModalOpen(false)}>
                    <div className="bg-white p-6 rounded-xl shadow-xl max-w-md w-full space-y-4 max-h-[calc(100dvh-2rem)] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-lg font-bold text-gray-800">Assign Tenant to {assignUnit.unitNumber}</h3>
                        <div className="flex gap-2">
                            <button onClick={() => setAssignMode("new")} className={`flex-1 py-2 rounded-md text-sm font-medium ${assignMode === "new" ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-600"}`}>New Tenant</button>
                            <button onClick={() => setAssignMode("existing")} className={`flex-1 py-2 rounded-md text-sm font-medium ${assignMode === "existing" ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-600"}`}>Existing Tenant</button>
                        </div>
                        <form onSubmit={handleAssignTenant} className="space-y-3">
                            {assignMode === "new" ? (
                                <>
                                    {formerTenantList.length > 0 && (
                                        <select
                                            value=""
                                            onChange={(e) => {
                                                const t = formerTenantList.find(x => x.key === e.target.value);
                                                if (!t) return;
                                                setAssignName(t.name); setAssignEmail(t.email); setAssignPhone(t.phone);
                                            }}
                                            className="w-full px-3 py-2 border border-indigo-200 bg-indigo-50 rounded-md text-sm text-indigo-800"
                                        >
                                            <option value="">📜 Pick a former tenant…</option>
                                            {formerTenantList.map(t => (
                                                <option key={t.key} value={t.key}>{t.name || t.email || t.phone} · left {t.lastUnitNumber}{t.lastMoveOut ? ` ${new Date(t.lastMoveOut).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}` : ""}</option>
                                            ))}
                                        </select>
                                    )}
                                    <input type="text" placeholder="Tenant Email (optional)" value={assignEmail} onChange={(e) => setAssignEmail(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                                    <input type="text" placeholder="Tenant Name" value={assignName} onChange={(e) => setAssignName(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                                    <input type="text" placeholder="Phone Number" value={assignPhone} onChange={(e) => setAssignPhone(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                                    <div className="grid grid-cols-2 gap-2">
                                        <div>
                                            <label className="block text-[10px] font-bold text-gray-500 uppercase mb-0.5">Payment Day (1-31)</label>
                                            <input type="number" inputMode="decimal" min="1" max="31" placeholder="e.g. 5" value={assignPaymentDay} onChange={(e) => setAssignPaymentDay(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-bold text-gray-500 uppercase mb-0.5">Security Deposit (₹)</label>
                                            <input type="number" inputMode="decimal" min="0" placeholder="e.g. 10000" value={assignSecurityDeposit} onChange={(e) => setAssignSecurityDeposit(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                                        </div>
                                    </div>
                                </>
                            ) : (
                                <select required value={assignExistingUnit} onChange={(e) => setAssignExistingUnit(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm">
                                    <option value="">Select existing tenant...</option>
                                    {occupiedForAssign.map(u => (
                                        <option key={u.id} value={u.id}>{u.unitNumber} — {u.tenantName || u.tenantEmail}</option>
                                    ))}
                                </select>
                            )}
                            <div className="grid grid-cols-2 gap-2">
                                <div>
                                    <label htmlFor="assignMoveInDate" className="block text-[10px] font-bold text-gray-500 uppercase mb-0.5">Move-in Date</label>
                                    <input id="assignMoveInDate" type="date" required value={assignMoveInDate} onChange={(e) => setAssignMoveInDate(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                                </div>
                                <div>
                                    <label htmlFor="assignOpeningReading" className="block text-[10px] font-bold text-gray-500 uppercase mb-0.5">Opening Meter Reading</label>
                                    <input id="assignOpeningReading" type="number" inputMode="numeric" min="0" value={assignOpeningReading} onChange={(e) => setAssignOpeningReading(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                                </div>
                            </div>
                            <div className="bg-blue-50 border border-blue-200 rounded-md p-3 text-xs text-blue-900 space-y-1">
                                <label className="flex items-center gap-2 font-bold cursor-pointer">
                                    <input type="checkbox" checked={assignFirstInvoice} onChange={(e) => setAssignFirstInvoice(e.target.checked)} className="w-4 h-4 accent-blue-600" />
                                    📄 Generate first invoice now
                                </label>
                                {assignFirstInvoice && assignRentPreview && (
                                    <p>
                                        Rent <strong>₹{assignRentPreview.rent.toLocaleString("en-IN")}</strong> for {assignRentPreview.rentPeriod}
                                        {assignRentPreview.fullMonth ? " (full month)" : ` (${assignRentPreview.days} days, pro-rated)`}.
                                        {" "}No electricity — billing starts from the opening reading.
                                    </p>
                                )}
                                {assignFirstInvoice && !assignEffectivePaymentDay && (
                                    <p className="text-blue-700">No payment day set, so rent runs to the 1st of next month.</p>
                                )}
                            </div>
                            <div className="flex gap-2">
                                <button type="button" onClick={() => setIsAssignModalOpen(false)} className="flex-1 py-2 border border-gray-300 rounded-md text-sm text-gray-600">Cancel</button>
                                <button type="submit" disabled={isAssigning} className="flex-1 py-2 bg-green-600 text-white rounded-md text-sm font-medium hover:bg-green-700 disabled:bg-green-300">{isAssigning ? "Saving..." : assignFirstInvoice ? "Assign & Invoice" : "Assign Tenant"}</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* EDIT UNIT MODAL */}
            {isEditUnitModalOpen && editUnit && (
                <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setIsEditUnitModalOpen(false)}>
                    <div className="bg-white p-6 rounded-xl shadow-xl max-w-md w-full space-y-4 max-h-[calc(100dvh-2rem)] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-lg font-bold text-gray-800">Edit Unit</h3>
                        <form onSubmit={handleEditUnit} className="space-y-3">
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1">Unit Name</label>
                                <input type="text" required value={editUnitNumber} onChange={(e) => setEditUnitNumber(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1">Base Rent (₹)</label>
                                <input type="number" inputMode="decimal" required value={editBaseRent} onChange={(e) => setEditBaseRent(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                            </div>
                            <div className="flex gap-2">
                                <button type="button" onClick={() => setIsEditUnitModalOpen(false)} className="flex-1 py-2 border border-gray-300 rounded-md text-sm text-gray-600">Cancel</button>
                                <button type="submit" className="flex-1 py-2 bg-blue-600 text-white rounded-md text-sm font-medium hover:bg-blue-700">Save Changes</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* UNIT DOCUMENT UPLOAD MODAL */}
            {isUnitDocModalOpen && unitDocUnit && (
                <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setIsUnitDocModalOpen(false)}>
                    <div className="bg-white p-6 rounded-xl shadow-xl max-w-md w-full space-y-4 max-h-[calc(100dvh-2rem)] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-lg font-bold text-gray-800">Upload Document for {unitDocUnit.unitNumber}</h3>
                        <p className="text-xs text-gray-500">{unitDocUnit.tenantName || unitDocUnit.tenantEmail}</p>
                        <form onSubmit={handleUnitDocUpload} className="space-y-3">
                            <input type="text" required placeholder="Document Name (e.g. Aadhaar, Lease)" value={unitDocName} onChange={(e) => setUnitDocName(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                            <input type="file" required accept="image/*,.pdf" onChange={(e) => setUnitDocFile(e.target.files ? e.target.files[0] : null)} className="w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:bg-blue-50 file:text-blue-700" />
                            {isUploading && <UploadProgressBar progress={uploadProgress} />}
                            <div className="flex gap-2">
                                <button type="button" onClick={() => setIsUnitDocModalOpen(false)} className="flex-1 py-2 border border-gray-300 rounded-md text-sm text-gray-600">Cancel</button>
                                <button type="submit" disabled={isUploadingDoc || isUploading} className="flex-1 py-2 bg-purple-600 text-white rounded-md text-sm font-medium hover:bg-purple-700 disabled:bg-purple-300">{isUploadingDoc ? "Uploading..." : "Upload Document"}</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ADD CO-TENANT MODAL */}
            {isAddCoTenantOpen && coTenantUnit && (
                <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setIsAddCoTenantOpen(false)}>
                    <div className="bg-white p-6 rounded-xl shadow-xl max-w-md w-full space-y-4 max-h-[calc(100dvh-2rem)] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-lg font-bold text-gray-800">👥 Add Co-Tenant to {coTenantUnit.unitNumber}</h3>
                        <p className="text-xs text-gray-500">Primary: {coTenantUnit.tenantName || coTenantUnit.tenantEmail}</p>
                        {coTenantUnit.coTenants && coTenantUnit.coTenants.length > 0 && (
                            <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-3">
                                <p className="text-[10px] font-bold text-indigo-600 uppercase mb-1">Current Co-tenants</p>
                                {coTenantUnit.coTenants.map((ct, i: number) => (
                                    <p key={i} className="text-xs text-gray-700">• {ct.name || ct.email} {ct.phone ? `(${ct.phone})` : ""}</p>
                                ))}
                            </div>
                        )}
                        <form onSubmit={handleAddCoTenant} className="space-y-3">
                            <input type="text" placeholder="Co-tenant Email (optional)" value={coTenantEmail} onChange={(e) => setCoTenantEmail(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                            <input type="text" placeholder="Co-tenant Name" value={coTenantName} onChange={(e) => setCoTenantName(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                            <input type="text" placeholder="Phone Number" value={coTenantPhone} onChange={(e) => setCoTenantPhone(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                            <div className="flex gap-2">
                                <button type="button" onClick={() => setIsAddCoTenantOpen(false)} className="flex-1 py-2 border border-gray-300 rounded-md text-sm text-gray-600">Cancel</button>
                                <button type="submit" className="flex-1 py-2 bg-indigo-600 text-white rounded-md text-sm font-medium hover:bg-indigo-700">Add Co-Tenant</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* TRANSFER TENANT MODAL */}
            <VacateInvoiceModal vacated={vacatedUnit} invoices={allInvoices} settledBy={user?.email || ""} onClose={() => setVacatedUnit(null)} />
            {isTransferModalOpen && transferSourceUnit && (
                <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setIsTransferModalOpen(false)}>
                    <div className="bg-white p-6 rounded-xl shadow-xl max-w-md w-full space-y-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-lg font-bold text-gray-800">🔄 Transfer Tenant</h3>
                        <div className="bg-orange-50 border border-orange-200 rounded-lg p-3 text-xs text-orange-800">
                            <p><strong>From:</strong> {transferSourceUnit.unitNumber}</p>
                            <p><strong>Tenant:</strong> {transferSourceUnit.tenantName || transferSourceUnit.tenantEmail || "—"}</p>
                        </div>
                        <form onSubmit={handleTransferTenant} className="space-y-3">
                            <div>
                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Destination Unit *</label>
                                <select required value={transferDestUnit} onChange={(e) => {
                                    setTransferDestUnit(e.target.value);
                                    const u = allUnits.find(x => x.id === e.target.value);
                                    setTransferNewRent(u ? String(u.baseRent || "") : "");
                                }} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm">
                                    <option value="" disabled>Choose a vacant unit...</option>
                                    {allUnits.filter(u => u.status === "vacant" && u.id !== transferSourceUnit.id).map(u => (
                                        <option key={u.id} value={u.id}>{u.unitNumber} (Rent: ₹{u.baseRent || 0})</option>
                                    ))}
                                </select>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Rent — Current Room</label>
                                    <input type="number" inputMode="decimal" min="0" value={transferCurrentRent} onChange={(e) => setTransferCurrentRent(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" placeholder="Old room rent" />
                                    <p className="text-[10px] text-gray-400 mt-0.5">Used to pro-rate old unit invoice.</p>
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Rent — New Room</label>
                                    <input type="number" inputMode="decimal" min="0" value={transferNewRent} onChange={(e) => setTransferNewRent(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" placeholder="New room rent" disabled={!transferDestUnit} />
                                    <p className="text-[10px] text-gray-400 mt-0.5">Applied to destination unit.</p>
                                </div>
                            </div>
                            <div>
                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Transfer Date</label>
                                <input type="date" required value={transferDate} onChange={(e) => setTransferDate(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                            </div>

                            {/* Co-tenant handling — only when source has co-tenants */}
                            {(transferSourceUnit.coTenants?.length ?? 0) > 0 && (
                                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
                                    <p className="text-xs font-bold text-amber-800 uppercase">
                                        👥 Co-tenant(s) on this unit ({transferSourceUnit.coTenants!.length})
                                    </p>
                                    <div className="text-[11px] text-amber-700 space-y-0.5 pl-1">
                                        {transferSourceUnit.coTenants!.map((c, i) => (
                                            <p key={i}>• {c.name || c.email || c.phone || "—"}</p>
                                        ))}
                                    </div>
                                    <div className="space-y-1.5 pt-1">
                                        <label className="flex items-start gap-2 cursor-pointer">
                                            <input
                                                type="radio"
                                                name="coTenantsStay"
                                                checked={!coTenantsStay}
                                                onChange={() => setCoTenantsStay(false)}
                                                className="accent-amber-600 mt-0.5"
                                            />
                                            <span className="text-xs text-amber-900">
                                                Move co-tenant(s) with primary → <strong>{transferSourceUnit.unitNumber} unit becomes vacant</strong>
                                            </span>
                                        </label>
                                        <label className="flex items-start gap-2 cursor-pointer">
                                            <input
                                                type="radio"
                                                name="coTenantsStay"
                                                checked={coTenantsStay}
                                                onChange={() => setCoTenantsStay(true)}
                                                className="accent-amber-600 mt-0.5"
                                            />
                                            <span className="text-xs text-amber-900">
                                                Co-tenant(s) stay in <strong>{transferSourceUnit.unitNumber}</strong> → one promoted to primary tenant
                                            </span>
                                        </label>
                                    </div>
                                    {coTenantsStay && transferSourceUnit.coTenants!.length > 1 && (
                                        <div className="pt-1">
                                            <label className="block text-[10px] font-bold text-amber-700 uppercase mb-1">
                                                Promote to primary
                                            </label>
                                            <select
                                                value={promoteCoTenantIdx}
                                                onChange={(e) => setPromoteCoTenantIdx(Number(e.target.value))}
                                                className="w-full px-2 py-1.5 border border-amber-300 rounded-md text-xs bg-white"
                                            >
                                                {transferSourceUnit.coTenants!.map((c, i) => (
                                                    <option key={i} value={i}>
                                                        {c.name || c.email || c.phone || `Co-tenant #${i + 1}`}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Invoice Mode */}
                            <div>
                                <label className="block text-xs font-bold text-gray-500 uppercase mb-2">Invoice for Old Unit</label>
                                <div className="space-y-2">
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input type="radio" name="transferInvMode" checked={transferInvoiceMode === "prorate"} onChange={() => setTransferInvoiceMode("prorate")} className="accent-orange-600" />
                                        <span className="text-sm">📊 Auto Pro-rate (days stayed + electricity)</span>
                                    </label>
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input type="radio" name="transferInvMode" checked={transferInvoiceMode === "custom"} onChange={() => setTransferInvoiceMode("custom")} className="accent-orange-600" />
                                        <span className="text-sm">✍️ Custom Amount (no meter)</span>
                                    </label>
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input type="radio" name="transferInvMode" checked={transferInvoiceMode === "none"} onChange={() => setTransferInvoiceMode("none")} className="accent-orange-600" />
                                        <span className="text-sm">🚫 No invoice (handle separately)</span>
                                    </label>
                                </div>
                            </div>

                            {/* Pro-rate: show meter reading field */}
                            {transferInvoiceMode === "prorate" && (
                                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 space-y-2">
                                    <p className="text-xs text-blue-700 font-medium">Electricity reading at transfer</p>
                                    <div>
                                        <label className="block text-[10px] text-gray-500 mb-0.5">Previous: {transferSourceUnit.lastMeterReading || 0}</label>
                                        <input type="number" inputMode="decimal" min="0" placeholder="Current meter reading" value={transferLastReading} onChange={(e) => setTransferLastReading(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                                    </div>
                                    <p className="text-[10px] text-blue-600">Leave same as previous if meter not applicable.</p>
                                </div>
                            )}

                            {/* Custom amount fields */}
                            {transferInvoiceMode === "custom" && (
                                <div className="bg-purple-50 border border-purple-200 rounded-lg p-3 space-y-2">
                                    <div>
                                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Amount (₹) *</label>
                                        <input type="number" inputMode="decimal" required min="0" value={transferCustomAmount} onChange={(e) => setTransferCustomAmount(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" placeholder="e.g. 5000" />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Note / Reason</label>
                                        <input type="text" value={transferCustomNote} onChange={(e) => setTransferCustomNote(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" placeholder="e.g. Partial month, no electricity" />
                                    </div>
                                </div>
                            )}

                            <div className="flex gap-2 pt-2 sticky bottom-0 bg-white pb-1">
                                <button type="button" onClick={() => setIsTransferModalOpen(false)} className="flex-1 py-2 border border-gray-300 rounded-md text-sm text-gray-600">Cancel</button>
                                <button type="submit" disabled={isTransferring} className="flex-1 py-2 bg-orange-600 text-white rounded-md text-sm font-medium hover:bg-orange-700 disabled:bg-orange-400">{isTransferring ? "Transferring..." : "Transfer Tenant"}</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            <EmployeeBottomNav activeTab={activeTab} onSelect={setActiveTab} badges={navBadges} />
            {/* Toasts and confirm / reason dialogs (§6.2) — last, so they sit above other modals. */}
            <DialogHost />
        </div>
    );
}
