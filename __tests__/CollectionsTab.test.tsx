// @vitest-environment jsdom
/**
 * Component tests for the Employee Collections tab (backlog B5).
 *
 * Covers two user-facing flows:
 *   1. Settle flow — clicking "Settle" opens the Record Payment modal; saving a
 *      full payment writes the invoice + ledger row and fires the Telegram
 *      notification with the correct amount.
 *   2. Carry-forward preview — an unpaid invoice from the *previous* month
 *      surfaces in the "Carry Forward" section for the right unit/period.
 *
 * Firestore + notification side-effects are mocked so the test asserts on the
 * payloads the component produces, not on real network writes.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Invoice, Unit } from "@/types";

// ---- Mocks ---------------------------------------------------------------

vi.mock("@/lib/firebase", () => ({ db: {} }));

const notifyPaymentRecorded = vi.fn();
vi.mock("@/lib/notify", () => ({
    notifyPaymentRecorded: (payload: unknown) => notifyPaymentRecorded(payload),
}));

const updateDoc = vi.fn<(ref: unknown, data: Record<string, unknown>) => Promise<void>>(
    () => Promise.resolve(),
);
const addDoc = vi.fn<(ref: unknown, data: Record<string, unknown>) => Promise<{ id: string }>>(
    () => Promise.resolve({ id: "ledger1" }),
);
// Captures for the atomic batch path (commitPaymentPlan): every batch.update /
// batch.set is recorded so the settle tests can assert on the committed writes.
const batchUpdate = vi.fn<(ref: unknown, data: Record<string, unknown>) => void>();
const batchSet = vi.fn<(ref: unknown, data: Record<string, unknown>) => void>();
const batchCommit = vi.fn(() => Promise.resolve());
vi.mock("firebase/firestore", () => ({
    doc: vi.fn(() => ({ __doc: true })),
    collection: vi.fn(() => ({ __collection: true })),
    updateDoc: (ref: unknown, data: Record<string, unknown>) => updateDoc(ref, data),
    addDoc: (ref: unknown, data: Record<string, unknown>) => addDoc(ref, data),
    deleteField: vi.fn(() => "__delete__"),
    writeBatch: vi.fn(() => ({
        update: (ref: unknown, data: Record<string, unknown>) => batchUpdate(ref, data),
        set: (ref: unknown, data: Record<string, unknown>) => batchSet(ref, data),
        commit: () => batchCommit(),
    })),
}));

// Import AFTER mocks are registered.
import { CollectionsTab } from "@/components/employee/CollectionsTab";

// ---- Fixtures ------------------------------------------------------------

const currentMonth = new Date().toLocaleString("default", { month: "long", year: "numeric" });
const prevMonthDate = new Date();
prevMonthDate.setDate(1);
prevMonthDate.setMonth(prevMonthDate.getMonth() - 1);
const previousMonth = prevMonthDate.toLocaleString("default", { month: "long", year: "numeric" });

const unitA: Unit = {
    id: "u1", buildingId: "b1", unitNumber: "101", baseRent: 5000,
    status: "occupied", tenantEmail: "alice@x.com", tenantName: "Alice",
};
const unitB: Unit = {
    id: "u2", buildingId: "b1", unitNumber: "102", baseRent: 4000,
    status: "occupied", tenantEmail: "bob@x.com", tenantName: "Bob",
};

/** Current-month unpaid invoice for unit 101 — the one we settle. */
const invoiceCurrent: Invoice = {
    id: "inv-current", unitId: "u1", unitNumber: "101", tenantEmail: "alice@x.com",
    status: "unpaid", totalAmount: 6000, billingPeriod: currentMonth,
    baseRent: 5000, electricityCharge: 1000, createdAt: new Date().toISOString(),
};

/** Previous-month unpaid invoice for unit 102 — the carry-forward source. */
const invoicePrev: Invoice = {
    id: "inv-prev", unitId: "u2", unitNumber: "102", tenantEmail: "bob@x.com",
    status: "unpaid", totalAmount: 4000, billingPeriod: previousMonth,
    baseRent: 4000, electricityCharge: 0, createdAt: prevMonthDate.toISOString(),
};

function renderTab(invoices: Invoice[]) {
    return render(
        <CollectionsTab
            allInvoices={invoices}
            occupiedUnits={[unitA, unitB]}
            electricityRate={10}
            openTenantProfile={() => {}}
            allLedgerEntries={[]}
            masterInvoices={[]}
            userEmail="employee@x.com"
        />,
    );
}

beforeEach(() => {
    vi.clearAllMocks();
});

// ---- Tests ---------------------------------------------------------------

describe("CollectionsTab — settle flow", () => {
    it("opens Record Payment straight away for a deep-linked invoice and tells the parent", async () => {
        const onJumpConsumed = vi.fn();
        render(
            <CollectionsTab allInvoices={[invoiceCurrent]} occupiedUnits={[unitA, unitB]} electricityRate={10}
                openTenantProfile={() => {}} allLedgerEntries={[]} masterInvoices={[]} userEmail="employee@x.com"
                jumpToInvoiceId="inv-current" onJumpConsumed={onJumpConsumed} />,
        );
        expect(await screen.findByText("✓ Record Payment")).toBeInTheDocument();
        expect(onJumpConsumed).toHaveBeenCalledTimes(1);
    });

    it("opens the Record Payment modal and persists a full settlement", async () => {
        const user = userEvent.setup();
        renderTab([invoiceCurrent]);

        // The pending row exposes a Settle action.
        await user.click(screen.getByRole("button", { name: /Settle/ }));

        // Modal is open.
        const dialogHeading = await screen.findByText("✓ Record Payment");
        expect(dialogHeading).toBeInTheDocument();

        // Default kind = full, received = remaining (6000). Save it.
        await user.click(screen.getByRole("button", { name: /Save ₹6,000/ }));

        // Atomic commit: invoice patch via batch.update, ledger row via batch.set.
        expect(batchUpdate).toHaveBeenCalledTimes(1);
        const invoicePatch = batchUpdate.mock.calls[0][1] as Record<string, unknown>;
        expect(invoicePatch.status).toBe("paid");
        expect(invoicePatch.amountPaid).toBe(6000);
        expect(invoicePatch).toHaveProperty("paidAt");

        // Ledger row written for the full amount in the same batch.
        expect(batchSet).toHaveBeenCalledTimes(2);
        const ledgerRow = batchSet.mock.calls[0][1] as Record<string, unknown>;
        expect(ledgerRow.amountPaid).toBe(6000);
        expect(ledgerRow.invoiceId).toBe("inv-current");
        expect(ledgerRow.type).toBe("payment");
        expect(batchCommit).toHaveBeenCalledTimes(1);

        // Daily Ledger inflow row written in the SAME atomic batch so the
        // settlement is immediately visible in the Daily Ledger inflow section.
        const dailyLedgerRow = batchSet.mock.calls[1][1] as Record<string, unknown>;
        expect(dailyLedgerRow.direction).toBe("inflow");
        expect(dailyLedgerRow.amount).toBe(6000);
        expect(dailyLedgerRow.invoiceId).toBe("inv-current");

        // Notification fired with the right amount.
        expect(notifyPaymentRecorded).toHaveBeenCalledTimes(1);
        expect(notifyPaymentRecorded.mock.calls[0][0]).toMatchObject({
            invoiceId: "inv-current", amount: 6000, fully: true,
        });
    });

    it("records a partial payment without closing the invoice", async () => {
        const user = userEvent.setup();
        renderTab([invoiceCurrent]);

        await user.click(screen.getByRole("button", { name: /Settle/ }));
        await screen.findByText("✓ Record Payment");

        // Switch to "Other amount" and enter 2000 (covers rent-first portion only).
        await user.click(screen.getByRole("button", { name: /Other amount/ }));
        const amountInput = screen.getByPlaceholderText(/Amount the tenant handed over/i);
        await user.clear(amountInput);
        await user.type(amountInput, "2000");

        await user.click(screen.getByRole("button", { name: /Save ₹2,000/ }));

        const invoicePatch = batchUpdate.mock.calls[0][1] as Record<string, unknown>;
        expect(invoicePatch.status).toBe("pending");
        expect(invoicePatch.amountPaid).toBe(2000);
        expect(invoicePatch).not.toHaveProperty("paidAt");

        const ledgerRow = batchSet.mock.calls[0][1] as Record<string, unknown>;
        expect(ledgerRow.type).toBe("partial-payment");
        const dailyLedgerRow = batchSet.mock.calls[1][1] as Record<string, unknown>;
        expect(dailyLedgerRow.direction).toBe("inflow");
        expect(dailyLedgerRow.amount).toBe(2000);
        expect(notifyPaymentRecorded.mock.calls[0][0]).toMatchObject({ amount: 2000, fully: false });
    });

    it("paying a bill in full also pays the earlier month it carries (option A)", async () => {
        const user = userEvent.setup();
        const older: Invoice = {
            ...invoiceCurrent, id: "inv-older", totalAmount: 5000, baseRent: 5000, electricityCharge: 0, billingPeriod: previousMonth,
            createdAt: prevMonthDate.toISOString(),
        };
        // This month's bill shows the older month as carry-forward: own 6,000 + 5,000 = 11,000.
        const carrying: Invoice = { ...invoiceCurrent, carryForward: 5000, totalAmount: 11000 };
        renderTab([carrying, older]);

        // The row shows its own balance and notes the carried month (listed on its own row).
        expect(screen.getByText("+ ₹5,000 earlier months on this bill")).toBeInTheDocument();

        const settleButtons = screen.getAllByRole("button", { name: /Settle/ });
        await user.click(settleButtons[settleButtons.length - 1]);
        await screen.findByText("✓ Record Payment");
        expect(screen.getByText("101 — " + currentMonth)).toBeInTheDocument();
        expect(screen.getByTestId("carried-preview")).toHaveTextContent(previousMonth);
        await user.click(screen.getByRole("button", { name: /Save ₹11,000/ }));

        const patches = batchUpdate.mock.calls.map(c => c[1]);
        expect(patches).toEqual([
            expect.objectContaining({ status: "paid", amountPaid: 5000 }),  // the older month, on its own invoice
            expect.objectContaining({ status: "paid", amountPaid: 6000 }),  // this bill's own charges
        ]);
        const daily = batchSet.mock.calls.map(c => c[1] as Record<string, unknown>).find(r => r.direction === "inflow");
        expect(daily).toMatchObject({ amount: 11000 });
    });

    it("never uses an advance to pay the PREVIOUS tenant's dues on the same unit (bug sweep #4)", async () => {
        const user = userEvent.setup();
        const oldTenants: Invoice = {
            ...invoiceCurrent, id: "inv-old-tenant", tenantEmail: "gone@x.com", totalAmount: 5000, billingPeriod: previousMonth,
            createdAt: prevMonthDate.toISOString(),
        };
        renderTab([invoiceCurrent, oldTenants]);
        const settleButtons = screen.getAllByRole("button", { name: /Settle/ });
        await user.click(settleButtons[settleButtons.length - 1]);
        await screen.findByText("✓ Record Payment");
        await user.click(screen.getByRole("button", { name: /Other amount/ }));
        const amountInput = screen.getByPlaceholderText(/Amount the tenant handed over/i);
        await user.clear(amountInput);
        await user.type(amountInput, "8000");
        await user.click(screen.getByRole("button", { name: /Save ₹8,000/ }));

        const patched = batchUpdate.mock.calls.map(c => (c[0] as { id?: string }).id ?? c[1]);
        expect(batchUpdate).toHaveBeenCalledTimes(1); // only Alice's own invoice
        expect(batchUpdate.mock.calls[0][1]).toMatchObject({ status: "paid", amountPaid: 6000 });
        const sets = batchSet.mock.calls.map(c => c[1] as Record<string, unknown>);
        expect(sets.some(r => r.type === "credit" && r.amountPaid === 2000)).toBe(true);
        expect(patched).toHaveLength(1);
    });

    it("applies an amount above the balance to the unit's other pending invoices, then keeps the rest as an advance", async () => {
        const user = userEvent.setup();
        // An older unpaid invoice for the SAME unit (101) as invoiceCurrent.
        const older: Invoice = {
            ...invoiceCurrent, id: "inv-older", totalAmount: 5000, billingPeriod: previousMonth,
            createdAt: prevMonthDate.toISOString(),
        };
        renderTab([invoiceCurrent, older]);

        // Settle the current-month card (6,000 due) with 12,000 in hand.
        const settleButtons = screen.getAllByRole("button", { name: /Settle/ });
        await user.click(settleButtons[settleButtons.length - 1]);
        await screen.findByText("✓ Record Payment");
        expect(screen.getByText("101 — " + currentMonth)).toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: /Other amount/ }));
        const amountInput = screen.getByPlaceholderText(/Amount the tenant handed over/i);
        await user.clear(amountInput);
        await user.type(amountInput, "12000");

        // Preview shows the waterfall and the advance before saving.
        expect(screen.getByText(/Extra ₹6,000 will be applied oldest-first/)).toBeInTheDocument();
        expect(screen.getByText(/₹1,000 kept as advance/)).toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: /Save ₹12,000/ }));

        // Selected invoice cleared first, then the older one.
        const patches = batchUpdate.mock.calls.map(c => c[1]);
        expect(patches).toHaveLength(2);
        expect(patches[0]).toMatchObject({ status: "paid", amountPaid: 6000 });
        expect(patches[1]).toMatchObject({ status: "paid", amountPaid: 5000 });

        // 3 ledger rows (2 payments + advance) and ONE consolidated daily-ledger inflow.
        const sets = batchSet.mock.calls.map(c => c[1]);
        expect(sets.slice(0, 3).map(r => r.type)).toEqual(["payment", "payment", "credit"]);
        expect(sets[2].amountPaid).toBe(1000);
        expect(sets[3]).toMatchObject({ direction: "inflow", amount: 12000 });

        // One notification per invoice paid, none for the advance.
        expect(notifyPaymentRecorded).toHaveBeenCalledTimes(2);
    });
});

describe("CollectionsTab — carry-forward preview", () => {
    it("surfaces a previous-month unpaid invoice for the correct unit", () => {
        renderTab([invoiceCurrent, invoicePrev]);

        const heading = screen.getByText(/Carry Forward \(Outstanding from Previous Month\)/i);
        const section = heading.closest("div")!;

        // Unit 102's previous-month balance shows; it is NOT in the current
        // month's pending list (filtered out by the month selector default).
        expect(within(section).getByText("102")).toBeInTheDocument();
        expect(within(section).getByText(new RegExp(previousMonth))).toBeInTheDocument();
        expect(within(section).getByText("₹4,000")).toBeInTheDocument();
    });

    it("shows an empty-state when no previous-month dues exist", () => {
        renderTab([invoiceCurrent]);
        expect(
            screen.getByText(/No outstanding carry forward for any unit/i),
        ).toBeInTheDocument();
    });
});

describe("CollectionsTab — payment-day order", () => {
    it("lists rent due today before overdue rent, with due badges, and can switch to unit order", async () => {
        const user = userEvent.setup();
        const dueToday: Invoice = { ...invoiceCurrent, id: "inv-today", unitId: "u2", unitNumber: "102", tenantEmail: "bob@x.com" };
        const overdue: Invoice = { ...invoicePrev, id: "inv-late", unitId: "u1", unitNumber: "101", tenantEmail: "alice@x.com" };
        render(
            <CollectionsTab
                allInvoices={[overdue, dueToday]}
                occupiedUnits={[unitA, { ...unitB, paymentDay: new Date().getDate() }]}
                electricityRate={10}
                openTenantProfile={() => {}}
                userEmail="employee@x.com"
            />,
        );
        await user.selectOptions(screen.getByRole("option", { name: /All Pending/ }).closest("select") as HTMLSelectElement, "all");
        const list = screen.getByText("Pending Invoices").closest("div.rounded-xl") as HTMLElement;
        const order = () => within(list).getAllByText(/^10[12]$/).map(el => el.textContent);

        expect(order()).toEqual(["102", "101"]);
        expect(within(list).getByText("DUE TODAY")).toBeInTheDocument();
        expect(within(list).getByText(/^\d+D LATE$/)).toBeInTheDocument();

        await user.selectOptions(within(list).getByLabelText("Sort pending invoices"), "unit");
        expect(order()).toEqual(["101", "102"]);
    });
});

describe("CollectionsTab — no double payments (§7.3)", () => {
    it("a retry after a failed save reuses the same plan and document ids", async () => {
        const user = userEvent.setup();
        const { doc } = await import("firebase/firestore");
        vi.spyOn(window, "alert").mockImplementation(() => {});
        batchCommit.mockImplementationOnce(() => Promise.reject(new Error("network")));
        renderTab([invoiceCurrent]);
        await user.click(screen.getByRole("button", { name: /Settle/ }));
        await user.click(screen.getByRole("button", { name: /Save ₹6,000/ }));
        // The first attempt failed; the modal stays open and the user taps Save again.
        await user.click(screen.getByRole("button", { name: /Save ₹6,000/ }));

        expect(batchCommit).toHaveBeenCalledTimes(2);
        const keyed = (doc as unknown as { mock: { calls: unknown[][] } }).mock.calls
            .filter(c => c.length === 3 && (c[1] === "ledger" || c[1] === "dailyLedger"))
            .map(c => `${c[1]}/${c[2]}`);
        expect(keyed).toHaveLength(4);
        expect(keyed.slice(0, 2)).toEqual(keyed.slice(2)); // same ids both times
        expect(keyed[0]).toMatch(/^ledger\/pay_[a-z0-9]+_[a-z0-9]+_l0$/);
        // Both attempts wrote the same absolute invoice patch (amountPaid 6,000, not 12,000).
        expect(batchUpdate.mock.calls.map(c => (c[1] as { amountPaid: number }).amountPaid)).toEqual([6000, 6000]);
    });
});
