// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { applyVacateAmounts, buildVacateInvoice, buildVacatePlan, finalBillPlan, finalBillSuggestion, vacateAmountErrors, vacateCandidates, vacateUpdate } from "@/lib/vacateInvoice";

vi.mock("@/lib/firebase", () => ({ db: {} }));
vi.mock("@/lib/notify", () => ({ notifyInvoiceCreated: vi.fn() }));
type Op = { op: "set" | "update"; ref: { col: string; id: string }; data: Record<string, unknown> };
let batches: Op[][] = [];
vi.mock("firebase/firestore", () => ({
    doc: vi.fn((_db: unknown, col: string, id: string) => ({ col, id })),
    deleteField: vi.fn(() => "__delete__"),
    writeBatch: vi.fn(() => {
        const ops: Op[] = [];
        return {
            set: (ref: Op["ref"], data: Op["data"]) => ops.push({ op: "set", ref, data }),
            update: (ref: Op["ref"], data: Op["data"]) => ops.push({ op: "update", ref, data }),
            commit: async () => { batches.push(ops); },
        };
    }),
}));

import { VacateInvoiceModal } from "@/components/employee/modals/VacateInvoiceModal";
import type { Invoice } from "@/types";

describe("buildVacatePlan", () => {
    const unit = {
        tenantName: "Asha", tenantEmail: "a@x.com", tenantPhone: "99", moveInDate: "2026-01-01",
        securityDeposit: 20000, lastChecklistDeduction: 3000, coTenants: [{ name: "Bob" }],
    };

    it("computes refund and archives the tenant", () => {
        const p = buildVacatePlan(unit, "2026-11-01T00:00:00Z");
        expect(p.refund).toBe(17000);
        expect(p.historyEntry).toMatchObject({ tenantName: "Asha", moveOutDate: "2026-11-01T00:00:00Z", securityRefund: 17000, coTenants: [{ name: "Bob" }] });
    });

    it("clears tenant fields and marks the unit vacant", () => {
        expect(buildVacatePlan(unit, "x").unitUpdate).toMatchObject({
            status: "vacant", tenantEmail: "", tenantName: "", securityDeposit: "", coTenants: [],
        });
    });

    it("clears the old tenant's lease so the next tenant isn't shown as 'lease ended'", () => {
        const p = buildVacatePlan({ ...unit, leaseStart: "2025-12-01", leaseEnd: "2026-11-30" } as typeof unit, "x");
        expect(p.unitUpdate).toMatchObject({ leaseStart: "", leaseEnd: "" });
    });

    it("never refunds a negative amount and handles missing deposit/unit", () => {
        expect(buildVacatePlan({ securityDeposit: "1000", lastChecklistDeduction: "5000" }, "x").refund).toBe(0);
        const p = buildVacatePlan(undefined, "x");
        expect(p.deposit).toBe(0);
        expect(p.historyEntry.tenantName).toBe("");
    });
});

describe("final bill helpers", () => {
    it("validates amounts", () => {
        expect(vacateAmountErrors({ rent: 0, electricity: 0 })).toEqual([]);
        expect(vacateAmountErrors({ rent: -1, electricity: 0 })).toHaveLength(1);
        expect(vacateAmountErrors({ rent: 1, electricity: NaN })).toHaveLength(1);
    });

    it("recomputes total keeping carry-forward and custom items", () => {
        expect(applyVacateAmounts({ carryForward: 500, customItems: [{ amount: 200 }] }, { rent: 4000, electricity: 750 }))
            .toEqual({ baseRent: 4000, electricityCharge: 750, totalAmount: 5450 });
    });

    it("builds a new unpaid final invoice", () => {
        const inv = buildVacateInvoice({ unitId: "u1", unitNumber: "101", tenantEmail: "a@x.com", amounts: { rent: 3000, electricity: 400 }, now: "2026-11-05T10:00:00.000Z" });
        expect(inv.invoiceId).toBe("inv_u1_vacate_20261105100000");
        expect(inv.fields).toMatchObject({ totalAmount: 3400, status: "unpaid", billingYm: "2026-11", electricityCharge: 400 });
    });
});

describe("final bill in the local month", () => {
    const origTz = process.env.TZ;
    afterEach(() => { process.env.TZ = origTz; });

    it("files a bill made just after midnight IST on the 1st under the new month", () => {
        process.env.TZ = "Asia/Kolkata";
        // 30 Nov 20:00 UTC = 1 Dec 01:30 IST
        const inv = buildVacateInvoice({ unitId: "u1", unitNumber: "101", tenantEmail: "a@x.com", amounts: { rent: 1, electricity: 0 }, now: "2026-11-30T20:00:00.000Z" });
        expect(inv.fields.billingYm).toBe("2026-12");
    });
});

describe("vacateCandidates", () => {
    const base = { unitId: "u1", status: "unpaid", tenantEmail: "a@x.com" };
    it("offers only the leaving tenant's open, ungrouped invoices, newest first", () => {
        const list = [
            { ...base, id: "old", createdAt: "2026-09-01" },
            { ...base, id: "new", createdAt: "2026-10-01", tenantEmail: "A@X.com" },
            { ...base, id: "part", status: "pending", createdAt: "2026-08-01" },
            { ...base, id: "paid", status: "paid" },
            { ...base, id: "wo", status: "written-off" },
            { ...base, id: "other-unit", unitId: "u2" },
            { ...base, id: "prev-tenant", tenantEmail: "z@x.com" },
            { ...base, id: "grouped", masterInvoiceId: "m1" },
        ];
        expect(vacateCandidates(list, { id: "u1", tenantEmail: "a@x.com" }).map(i => i.id)).toEqual(["new", "old", "part"]);
    });

    it("keeps invoices without an email (phone-only tenants)", () => {
        const list = [{ ...base, id: "x", tenantEmail: "" }];
        expect(vacateCandidates(list, { id: "u1", tenantEmail: "" })).toHaveLength(1);
        expect(vacateCandidates(list, { id: "u1", tenantEmail: "a@x.com" })).toHaveLength(1);
    });
});

describe("vacateUpdate keeps money already received", () => {
    const now = "2026-11-20T10:00:00.000Z";
    it("leaves an unpaid invoice unpaid", () => {
        expect(vacateUpdate({ status: "unpaid" }, { rent: 3000, electricity: 200 }, now))
            .toEqual({ kind: "update", patch: { baseRent: 3000, electricityCharge: 200, totalAmount: 3200, status: "unpaid" }, clearPaidAt: false });
    });

    it("keeps a part-payment as pending when the new total is higher", () => {
        const r = vacateUpdate({ status: "pending", amountPaid: 1000 }, { rent: 3000, electricity: 0 }, now);
        expect(r).toMatchObject({ kind: "update", patch: { status: "pending", totalAmount: 3000 } });
    });

    it("marks the invoice paid when what was paid already covers the final bill", () => {
        const r = vacateUpdate({ status: "pending", amountPaid: 3000 }, { rent: 2500, electricity: 500 }, now);
        expect(r).toMatchObject({ kind: "update", patch: { status: "paid", paidAt: now }, clearPaidAt: false });
    });

    it("clears a stale paidAt when the invoice is not fully paid", () => {
        const r = vacateUpdate({ status: "pending", amountPaid: 500, paidAt: "2026-10-01" }, { rent: 3000, electricity: 0 }, now);
        expect(r).toMatchObject({ kind: "update", clearPaidAt: true });
    });

    it("refuses a total below what was already paid", () => {
        const r = vacateUpdate({ status: "pending", amountPaid: 5000 }, { rent: 3000, electricity: 0 }, now);
        expect(r.kind).toBe("blocked");
    });

    it("refuses corporate-grouped invoices", () => {
        expect(vacateUpdate({ status: "unpaid", masterInvoiceId: "m1" }, { rent: 1, electricity: 0 }, now).kind).toBe("blocked");
    });
});

describe("finalBillPlan (§3.8)", () => {
    const base = { baseRent: 10000, paymentDay: 1, moveInDate: "2026-01-01T00:00:00.000Z", lastMeterReading: 100, electricityRate: 10, invoices: [] };

    it("bills unbilled days of the cycle up to the day before move-out, plus final electricity", () => {
        const p = finalBillPlan({ ...base, moveOutDate: "2026-11-16", finalReading: 150 });
        expect(p).toMatchObject({ cycleStart: "2026-11-01", cycleEnd: "2026-12-01", rentFrom: "2026-11-01", rentTo: "2026-11-15", rentDays: 15, rentDue: 5000, units: 50, electricity: 500, target: "new" });
        expect(p.note).toMatch(/isn't billed yet/);
    });

    it("uses the tenant's payment day for the cycle", () => {
        // Pays on the 5th, leaves on 3 Dec → cycle 5 Nov – 5 Dec.
        const p = finalBillPlan({ ...base, paymentDay: 5, moveOutDate: "2026-12-03" });
        expect(p).toMatchObject({ cycleStart: "2026-11-05", cycleEnd: "2026-12-05", rentFrom: "2026-11-05", rentTo: "2026-12-02", rentDays: 28 });
    });

    it("starts at move-in when the tenant moved in during the cycle", () => {
        const p = finalBillPlan({ ...base, moveInDate: "2026-11-10", moveOutDate: "2026-11-20" });
        expect(p).toMatchObject({ rentFrom: "2026-11-10", rentTo: "2026-11-19", rentDays: 10 });
    });

    it("charges nothing for a move-out on the payment day", () => {
        const p = finalBillPlan({ ...base, moveOutDate: "2026-11-01" });
        expect(p).toMatchObject({ rentDays: 0, rentDue: 0 });
    });

    it("reduces this cycle's open invoice to the days stayed", () => {
        const inv = { id: "i-nov", billingYm: "2026-11", billingPeriod: "November 2026", status: "unpaid", baseRent: 10000, electricityCharge: 300 };
        const p = finalBillPlan({ ...base, moveOutDate: "2026-11-16", finalReading: 150, invoices: [inv] });
        expect(p).toMatchObject({ target: "i-nov", rentDue: 5000, cycleInvoice: { id: "i-nov", open: true } });
        expect(finalBillSuggestion(p, "i-nov", [inv])).toEqual({ rent: 5000, electricity: 800 });
        // A separate new invoice would only carry the final electricity.
        expect(finalBillSuggestion(p, "new", [inv])).toEqual({ rent: 0, electricity: 500 });
    });

    it("shows the rent paid for days after move-out when the cycle is already paid", () => {
        const inv = { id: "i-nov", billingYm: "2026-11", status: "paid", baseRent: 10000 };
        const p = finalBillPlan({ ...base, moveOutDate: "2026-11-21", invoices: [inv] });
        expect(p).toMatchObject({ target: "new", unusedDays: 10, unusedRent: 3333 });
        expect(p.note).toMatch(/already paid in full; ₹3,333 covers 10 days/);
        expect(finalBillSuggestion(p, "new", [])).toEqual({ rent: 0, electricity: 0 });
    });

    it("finds the cycle from a label when billingYm is missing, and ignores written-off and old final bills", () => {
        const p = finalBillPlan({ ...base, moveOutDate: "2026-11-16", invoices: [
            { id: "wo", billingYm: "2026-11", status: "written-off" },
            { id: "fb", billingPeriod: "Final bill (Move-out)", status: "unpaid" },
            { id: "lbl", billingPeriod: "November 2026", status: "pending" },
        ] });
        expect(p.target).toBe("lbl");
    });

    it("treats the move-in invoice as billing the cycle the tenant moved in", () => {
        const p = finalBillPlan({ ...base, moveInDate: "2026-11-10", moveOutDate: "2026-11-20", invoices: [{ id: "mi", billingPeriod: "November 2026 (Move-in)", status: "unpaid" }] });
        expect(p.target).toBe("mi");
    });

    it("leaves corporate-grouped cycle invoices alone", () => {
        const p = finalBillPlan({ ...base, moveOutDate: "2026-11-16", invoices: [{ id: "c", billingYm: "2026-11", status: "unpaid", masterInvoiceId: "m" }] });
        expect(p.target).toBe("new");
        expect(p.note).toMatch(/corporate/);
    });

    it("flags a final reading below the last one", () => {
        const p = finalBillPlan({ ...base, moveOutDate: "2026-11-16", finalReading: 90 });
        expect(p.readingError).toMatch(/below the last reading \(100\)/);
        expect(p.electricity).toBe(0);
    });
});

describe("VacateInvoiceModal", () => {
    const vacated = { id: "u1", unitNumber: "101", tenantEmail: "a@x.com", tenantName: "Asha", baseRent: 10000, paymentDay: 1, moveInDate: "2026-01-01", lastMeterReading: 100, electricityRate: 10 };
    const inv = { id: "inv1", unitId: "u1", tenantEmail: "a@x.com", status: "unpaid", baseRent: 10000, electricityCharge: 300, totalAmount: 10300, billingPeriod: "October 2026", billingYm: "2026-10", createdAt: "2026-10-01" } as Invoice;

    beforeEach(() => { batches = []; });

    async function setMoveOut(user: ReturnType<typeof userEvent.setup>, date: string, reading?: string) {
        const d = screen.getByLabelText(/Move-out date/);
        await user.clear(d); await user.type(d, date);
        if (reading !== undefined) await user.type(screen.getByLabelText(/Final meter reading/), reading);
    }

    it("reduces this cycle's open invoice to the days stayed, adds final electricity and moves the unit's reading", async () => {
        const user = userEvent.setup();
        const onClose = vi.fn();
        render(<VacateInvoiceModal vacated={vacated} invoices={[inv]} onClose={onClose} />);
        await setMoveOut(user, "2026-10-16", "150");
        expect(screen.getByTestId("final-bill-summary")).toHaveTextContent("15 days = ₹4,839");
        expect(screen.getByTestId("final-bill-summary")).toHaveTextContent("50 units × ₹10 = ₹500");
        expect(screen.getByLabelText(/^Rent/)).toHaveValue(4839);
        expect(screen.getByLabelText(/^Electricity/)).toHaveValue(800);
        await user.click(screen.getByRole("button", { name: "Update invoice" }));
        expect(batches[0]).toEqual([
            { op: "update", ref: { col: "invoices", id: "inv1" }, data: expect.objectContaining({
                baseRent: 4839, electricityCharge: 800, totalAmount: 5639, status: "unpaid", moveOutDate: "2026-10-16",
                finalBill: expect.objectContaining({ rentFrom: "2026-10-01", rentTo: "2026-10-15", rentDays: 15, finalReading: 150, units: 50 }),
            }) },
            { op: "update", ref: { col: "units", id: "u1" }, data: { lastMeterReading: 150 } },
        ]);
        expect(onClose).toHaveBeenCalled();
    });

    it("creates a pro-rated final invoice when the cycle isn't billed", async () => {
        const user = userEvent.setup();
        render(<VacateInvoiceModal vacated={vacated} invoices={[]} onClose={vi.fn()} />);
        await setMoveOut(user, "2026-11-16");
        await user.click(screen.getByRole("button", { name: "Create invoice" }));
        expect(batches[0]).toHaveLength(1); // no reading → unit untouched
        expect(batches[0][0]).toMatchObject({ op: "set", ref: { col: "invoices" }, data: { unitId: "u1", baseRent: 5000, totalAmount: 5000, status: "unpaid", rentPeriod: expect.stringContaining("Nov"), finalBill: { rentDays: 15 } } });
    });

    it("explains the unused rent when the cycle is already paid", async () => {
        const user = userEvent.setup();
        const paid = { ...inv, id: "nov", billingYm: "2026-11", billingPeriod: "November 2026", status: "paid" } as Invoice;
        render(<VacateInvoiceModal vacated={vacated} invoices={[paid]} onClose={vi.fn()} />);
        await setMoveOut(user, "2026-11-21");
        expect(screen.getByTestId("final-bill-summary")).toHaveTextContent(/already paid in full; ₹3,333 covers 10 days/);
        expect(screen.getByLabelText(/^Rent/)).toHaveValue(0);
    });

    it("refuses a final reading below the last one", async () => {
        const user = userEvent.setup();
        render(<VacateInvoiceModal vacated={vacated} invoices={[]} onClose={vi.fn()} />);
        await setMoveOut(user, "2026-11-16", "90");
        expect(screen.getByText(/below the last reading/)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Create invoice" })).toBeDisabled();
    });

    it("disables saving on negative amounts", async () => {
        const user = userEvent.setup();
        render(<VacateInvoiceModal vacated={vacated} invoices={[]} onClose={vi.fn()} />);
        const rent = screen.getByLabelText(/^Rent/);
        await user.clear(rent); await user.type(rent, "-5");
        expect(screen.getByRole("button", { name: "Create invoice" })).toBeDisabled();
    });

    it("does not offer the previous tenant's invoice on the same unit", () => {
        const stale = { ...inv, id: "inv0", tenantEmail: "old@x.com", billingPeriod: "Jan 2026" } as Invoice;
        render(<VacateInvoiceModal vacated={vacated} invoices={[stale]} onClose={vi.fn()} />);
        expect(screen.queryByText(/Jan 2026/)).toBeNull();
        expect(screen.getByRole("button", { name: "Create invoice" })).toBeInTheDocument();
    });

    it("blocks lowering a part-paid invoice below what was paid, instead of losing the payment", async () => {
        const user = userEvent.setup();
        const paid = { ...inv, status: "pending", amountPaid: 8000 } as Invoice;
        render(<VacateInvoiceModal vacated={vacated} invoices={[paid]} onClose={vi.fn()} />);
        await setMoveOut(user, "2026-10-16");
        const rent = screen.getByLabelText(/^Rent/);
        await user.clear(rent); await user.type(rent, "2000");
        expect(screen.getByText(/already paid/)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Update invoice" })).toBeDisabled();
        expect(batches).toHaveLength(0);
    });

    it("marks a part-paid invoice paid when the final bill is covered", async () => {
        const user = userEvent.setup();
        const paid = { ...inv, status: "pending", amountPaid: 5000 } as Invoice;
        render(<VacateInvoiceModal vacated={vacated} invoices={[paid]} onClose={vi.fn()} />);
        await setMoveOut(user, "2026-10-16");
        const rent = screen.getByLabelText(/^Rent/);
        await user.clear(rent); await user.type(rent, "4700");
        await user.click(screen.getByRole("button", { name: "Update invoice" }));
        expect(batches[0][0].data).toMatchObject({ totalAmount: 5000, status: "paid" });
        expect(batches[0][0].data).toHaveProperty("paidAt");
    });
});
