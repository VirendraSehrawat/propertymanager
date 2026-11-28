// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { applyVacateAmounts, buildVacateInvoice, buildVacatePlan, vacateAmountErrors, vacateCandidates, vacateUpdate } from "@/lib/vacateInvoice";

vi.mock("@/lib/firebase", () => ({ db: {} }));
vi.mock("@/lib/notify", () => ({ notifyInvoiceCreated: vi.fn() }));
const updateDoc = vi.fn<(ref: unknown, data: Record<string, unknown>) => Promise<void>>(() => Promise.resolve());
const setDoc = vi.fn<(ref: unknown, data: Record<string, unknown>) => Promise<void>>(() => Promise.resolve());
vi.mock("firebase/firestore", () => ({
    doc: vi.fn((_db: unknown, col: string, id: string) => ({ col, id })),
    deleteField: vi.fn(() => "__delete__"),
    updateDoc: (r: unknown, d: Record<string, unknown>) => updateDoc(r, d),
    setDoc: (r: unknown, d: Record<string, unknown>) => setDoc(r, d),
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

describe("VacateInvoiceModal", () => {
    const vacated = { id: "u1", unitNumber: "101", tenantEmail: "a@x.com", tenantName: "Asha", baseRent: 10000 };
    const inv = { id: "inv1", unitId: "u1", status: "unpaid", baseRent: 10000, electricityCharge: 300, totalAmount: 10300, billingPeriod: "Oct 2026", createdAt: "2026-10-01" } as Invoice;

    beforeEach(() => { updateDoc.mockClear(); setDoc.mockClear(); });

    it("overrides rent and electricity on the open invoice", async () => {
        const user = userEvent.setup();
        const onClose = vi.fn();
        render(<VacateInvoiceModal vacated={vacated} invoices={[inv]} onClose={onClose} />);
        const rent = screen.getByLabelText(/Rent/);
        await user.clear(rent); await user.type(rent, "4500");
        const el = screen.getByLabelText(/Electricity/);
        await user.clear(el); await user.type(el, "900");
        await user.click(screen.getByRole("button", { name: "Update invoice" }));
        expect(updateDoc).toHaveBeenCalledWith({ col: "invoices", id: "inv1" }, { baseRent: 4500, electricityCharge: 900, totalAmount: 5400, status: "unpaid" });
        expect(onClose).toHaveBeenCalled();
    });

    it("creates a final invoice when none is open", async () => {
        const user = userEvent.setup();
        render(<VacateInvoiceModal vacated={vacated} invoices={[]} onClose={vi.fn()} />);
        await user.click(screen.getByRole("button", { name: "Create invoice" }));
        expect(setDoc).toHaveBeenCalledTimes(1);
        expect(setDoc.mock.calls[0][1]).toMatchObject({ unitId: "u1", baseRent: 10000, totalAmount: 10000, status: "unpaid" });
    });

    it("disables saving on negative amounts", async () => {
        const user = userEvent.setup();
        render(<VacateInvoiceModal vacated={vacated} invoices={[]} onClose={vi.fn()} />);
        const rent = screen.getByLabelText(/Rent/);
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
        const paid = { ...inv, tenantEmail: "a@x.com", status: "pending", amountPaid: 8000 } as Invoice;
        render(<VacateInvoiceModal vacated={vacated} invoices={[paid]} onClose={vi.fn()} />);
        const rent = screen.getByLabelText(/Rent/);
        await user.clear(rent); await user.type(rent, "2000");
        expect(screen.getByText(/already paid/)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Update invoice" })).toBeDisabled();
        expect(updateDoc).not.toHaveBeenCalled();
        expect(setDoc).not.toHaveBeenCalled();
    });

    it("marks a part-paid invoice paid when the final bill is covered", async () => {
        const user = userEvent.setup();
        const paid = { ...inv, tenantEmail: "a@x.com", status: "pending", amountPaid: 5000 } as Invoice;
        render(<VacateInvoiceModal vacated={vacated} invoices={[paid]} onClose={vi.fn()} />);
        const rent = screen.getByLabelText(/Rent/);
        await user.clear(rent); await user.type(rent, "4700");
        await user.click(screen.getByRole("button", { name: "Update invoice" }));
        expect(updateDoc.mock.calls[0][1]).toMatchObject({ totalAmount: 5000, status: "paid" });
        expect(updateDoc.mock.calls[0][1]).toHaveProperty("paidAt");
    });
});
