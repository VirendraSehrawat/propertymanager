// @vitest-environment jsdom
/**
 * Component tests for §4.4 / §4.5: the employee and admin Expenses tabs save
 * the expense and its Daily-ledger mirror in one batch, refuse closed days,
 * soft-delete both together, and the admin never counts deleted expenses.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Expense } from "@/types";
import type { DayClose } from "@/lib/dayClose";
import { localDateKey } from "@/lib/payments";

vi.mock("@/lib/firebase", () => ({ db: {} }));

type Op = { op: "set" | "update"; ref: { col: string; id: string }; data: Record<string, unknown> };
let batches: Op[][] = [];
let ids = 0;
vi.mock("firebase/firestore", () => ({
    collection: vi.fn((_db: unknown, col: string) => ({ col })),
    doc: vi.fn((parent: { col?: string }, col?: string, id?: string) =>
        typeof col === "string" ? { col, id } : { col: parent.col, id: `new${++ids}` }),
    writeBatch: vi.fn(() => {
        const ops: Op[] = [];
        return {
            set: (ref: Op["ref"], data: Op["data"]) => ops.push({ op: "set", ref, data }),
            update: (ref: Op["ref"], data: Op["data"]) => ops.push({ op: "update", ref, data }),
            commit: async () => { batches.push(ops); },
        };
    }),
    addDoc: vi.fn(), updateDoc: vi.fn(), deleteDoc: vi.fn(), deleteField: vi.fn(),
}));

import { ExpensesTab } from "@/components/employee/ExpensesTab";
import { AdminExpensesTab } from "@/components/admin/AdminExpensesTab";
import { DailyLedgerTab } from "@/components/employee/DailyLedgerTab";
import { DialogHost } from "@/components/ui";
import { updateDoc } from "firebase/firestore";

const today = localDateKey(new Date());
const exp = (id: string, amount: number, extra: Partial<Expense> = {}): Expense => ({
    id, amount, category: "Plumbing", description: `Job ${id}`, date: today, createdAt: new Date().toISOString(), dailyLedgerId: `L-${id}`, ...extra,
});

beforeEach(() => {
    batches = [];
    ids = 0;
    vi.spyOn(window, "alert").mockImplementation(() => {});
});

async function logExpense(user: ReturnType<typeof userEvent.setup>, amount: string, date?: string) {
    await user.type(screen.getByPlaceholderText("e.g. 500"), amount);
    await user.type(screen.getByPlaceholderText("What was the expense for?"), "Tap washer");
    if (date) {
        const input = document.querySelector('form input[type="date"]') as HTMLInputElement;
        await user.clear(input);
        await user.type(input, date);
    }
    await user.click(screen.getByRole("button", { name: "Log Expense" }));
}

describe("Employee Expenses tab", () => {
    it("saves the expense and its Daily-ledger row in one batch, dated today (local)", async () => {
        const user = userEvent.setup();
        render(<ExpensesTab allExpenses={[]} allAllocations={[]} buildings={[]} userEmail="e@x.com" />);
        await user.click(screen.getByRole("button", { name: "+ Add" }));
        await logExpense(user, "450");

        expect(batches).toHaveLength(1);
        const [expenseOp, ledgerOp] = batches[0];
        expect(expenseOp).toMatchObject({ op: "set", ref: { col: "expenses" }, data: { amount: 450, date: today, dailyLedgerId: ledgerOp.ref.id } });
        expect(ledgerOp).toMatchObject({ op: "set", ref: { col: "dailyLedger" }, data: { direction: "outflow", amount: 450, date: today, expenseId: expenseOp.ref.id } });
    });

    it("refuses a closed day", async () => {
        const user = userEvent.setup();
        const closes = [{ date: today, status: "closed" }] as DayClose[];
        render(<ExpensesTab allExpenses={[]} allAllocations={[]} buildings={[]} userEmail="e@x.com" dayCloses={closes} />);
        await user.click(screen.getByRole("button", { name: "+ Add" }));
        await logExpense(user, "450");
        expect(batches).toHaveLength(0);
        expect(window.alert).toHaveBeenCalledWith(expect.stringMatching(/is closed/));
    });

    it("soft-deletes the expense and its mirror together", async () => {
        const user = userEvent.setup();
        vi.spyOn(window, "prompt").mockReturnValue("Duplicate");
        render(<ExpensesTab allExpenses={[exp("a", 300)]} allAllocations={[]} buildings={[]} userEmail="e@x.com" />);
        await user.click(screen.getByTitle("Delete with reason"));
        expect(batches[0]).toEqual([
            expect.objectContaining({ op: "update", ref: { col: "expenses", id: "a" }, data: expect.objectContaining({ deleted: true, deleteReason: "Duplicate", deletedBy: "e@x.com" }) }),
            expect.objectContaining({ op: "update", ref: { col: "dailyLedger", id: "L-a" }, data: expect.objectContaining({ deleted: true }) }),
        ]);
    });
});

describe("Employee Expenses tab — settle with Undo (§6.2)", () => {
    it("settles straight away and Undo reverses it", async () => {
        const user = userEvent.setup();
        render(<><ExpensesTab allExpenses={[exp("a", 300)]} allAllocations={[]} buildings={[]} userEmail="e@x.com" /><DialogHost /></>);
        await user.click(screen.getByRole("button", { name: "✓ Settle" }));
        expect(updateDoc).toHaveBeenLastCalledWith({ col: "expenses", id: "a" }, expect.objectContaining({ settled: true, settledBy: "e@x.com" }));
        expect(screen.getByRole("status")).toHaveTextContent("Settled ₹300");
        await user.click(screen.getByRole("button", { name: "Undo" }));
        expect(updateDoc).toHaveBeenLastCalledWith({ col: "expenses", id: "a" }, expect.objectContaining({ settled: false }));
    });
});

describe("Admin Expenses tab", () => {
    const expenses = [exp("a", 1000), exp("b", 500, { deleted: true, deletedBy: "e@x.com", deleteReason: "Duplicate" })];

    it("doesn't count deleted expenses, and shows them only on request", async () => {
        const user = userEvent.setup();
        render(<AdminExpensesTab expenses={expenses} currentUserEmail="a@x.com" />);
        expect(screen.getByText(/Total spent: ₹1,000 across 1 records/)).toBeInTheDocument();
        expect(screen.queryByText("Job b")).not.toBeInTheDocument();
        await user.click(screen.getByLabelText(/Show 1 deleted/));
        expect(screen.getByText("Job b")).toBeInTheDocument();
        expect(screen.getByText(/Deleted by e@x.com.*Duplicate/)).toBeInTheDocument();
    });

    it("soft-deletes with a reason instead of erasing, cascading to the Daily ledger", async () => {
        const user = userEvent.setup();
        vi.spyOn(window, "prompt").mockReturnValue("Wrong amount");
        render(<AdminExpensesTab expenses={expenses} currentUserEmail="a@x.com" />);
        await user.click(screen.getByTitle("Delete with reason"));
        expect(batches[0].map(o => [o.op, o.ref.col, o.ref.id, o.data.deleted])).toEqual([
            ["update", "expenses", "a", true],
            ["update", "dailyLedger", "L-a", true],
        ]);
    });

    it("lists Daily-ledger outflows left behind by deleted expenses and removes them", async () => {
        const user = userEvent.setup();
        vi.spyOn(window, "confirm").mockReturnValue(true);
        const ledger = [
            { id: "L-a", direction: "outflow", expenseId: "a", amount: 1000 },
            { id: "L-old", direction: "outflow", expenseId: "hard-deleted", amount: 700, date: "2026-09-02", description: "Paint" },
        ];
        render(<AdminExpensesTab expenses={expenses} dailyLedgerEntries={ledger} currentUserEmail="a@x.com" />);
        const banner = screen.getByText(/1 Daily-ledger outflow \(₹700\) belong to deleted expenses/).closest("div.rounded-xl") as HTMLElement;
        await user.click(within(banner).getByRole("button", { name: "Remove from Daily ledger" }));
        expect(batches[0]).toEqual([expect.objectContaining({ op: "update", ref: { col: "dailyLedger", id: "L-old" }, data: expect.objectContaining({ deleted: true, deletedBy: "a@x.com" }) })]);
    });

    it("adds an expense in one batch with a local date", async () => {
        const user = userEvent.setup();
        render(<AdminExpensesTab expenses={[]} currentUserEmail="a@x.com" />);
        await user.click(screen.getByRole("button", { name: "+ Record Expense" }));
        await user.type(screen.getByPlaceholderText("e.g. 1500"), "900");
        await user.type(screen.getByPlaceholderText(/Describe expense/), "Gate lock");
        await user.click(screen.getByRole("button", { name: "Save Expense" }));
        expect(batches[0].map(o => [o.ref.col, o.data.date, o.data.source])).toEqual([
            ["expenses", today, "admin-expense"],
            ["dailyLedger", today, "admin-expense"],
        ]);
    });
});

describe("Employee Expenses tab — edit (§4.9)", () => {
    it("edits the expense and its Daily mirror in one batch, keeping the old values", async () => {
        const user = userEvent.setup();
        render(<ExpensesTab allExpenses={[exp("a", 300)]} allAllocations={[]} buildings={[]} userEmail="e@x.com" />);
        await user.click(screen.getByRole("button", { name: "Edit expense" }));
        expect(screen.getByText("✏️ Edit Expense")).toBeInTheDocument();
        const amount = screen.getByPlaceholderText("e.g. 500");
        expect(amount).toHaveValue(300);
        await user.clear(amount);
        await user.type(amount, "350");
        await user.click(screen.getByRole("button", { name: "Save Changes" }));

        expect(batches).toHaveLength(1);
        expect(batches[0]).toEqual([
            expect.objectContaining({ op: "update", ref: { col: "expenses", id: "a" }, data: expect.objectContaining({
                amount: 350, editedBy: "e@x.com",
                editHistory: [expect.objectContaining({ by: "e@x.com", previous: { amount: 300 } })],
            }) }),
            expect.objectContaining({ op: "update", ref: { col: "dailyLedger", id: "L-a" }, data: expect.objectContaining({ amount: 350, category: "Plumbing" }) }),
        ]);
    });

    it("saves nothing when nothing changed", async () => {
        const user = userEvent.setup();
        render(<ExpensesTab allExpenses={[exp("a", 300)]} allAllocations={[]} buildings={[]} userEmail="e@x.com" />);
        await user.click(screen.getByRole("button", { name: "Edit expense" }));
        await user.click(screen.getByRole("button", { name: "Save Changes" }));
        expect(batches).toHaveLength(0);
    });

    it("fixes an old lower-case category to its label when edited (§4.1)", async () => {
        const user = userEvent.setup();
        render(<ExpensesTab allExpenses={[exp("a", 300, { category: "labour" })]} allAllocations={[]} buildings={[]} userEmail="e@x.com" />);
        await user.click(screen.getByRole("button", { name: "Edit expense" }));
        await user.type(screen.getByPlaceholderText("What was the expense for?"), " (2 days)");
        await user.click(screen.getByRole("button", { name: "Save Changes" }));
        const patch = batches[0][0].data;
        expect(patch.category).toBe("Labour");
        expect(patch.editHistory).toEqual([expect.objectContaining({ previous: { category: "labour", description: "Job a" } })]);
        expect(batches[0][1].data.category).toBe("Labour");
    });

    it("offers no edit on settled expenses and refuses closed days", async () => {
        const user = userEvent.setup();
        const { unmount } = render(<ExpensesTab allExpenses={[exp("s", 300, { settled: true })]} allAllocations={[]} buildings={[]} userEmail="e@x.com" />);
        expect(screen.queryByRole("button", { name: "Edit expense" })).toBeNull();
        unmount();

        render(<ExpensesTab allExpenses={[exp("a", 300)]} allAllocations={[]} buildings={[]} userEmail="e@x.com" dayCloses={[{ date: today, status: "closed" }] as DayClose[]} />);
        await user.click(screen.getByRole("button", { name: "Edit expense" }));
        expect(screen.queryByText("✏️ Edit Expense")).toBeNull();
        expect(window.alert).toHaveBeenCalledWith(expect.stringMatching(/is closed/));
    });
});

describe("Employee Expenses tab — find expenses (§4.13)", () => {
    it("searches by text or amount and filters by building", async () => {
        const user = userEvent.setup();
        const list = [
            exp("a", 1200, { description: "Tank cleaning", buildingId: "b1", buildingName: "Block A" }),
            exp("b", 450, { description: "Tap washer", buildingId: "b2", buildingName: "Block B" }),
        ];
        render(<ExpensesTab allExpenses={list} allAllocations={[]} buildings={[{ id: "b1", name: "Block A" }, { id: "b2", name: "Block B" }] as never} userEmail="e@x.com" />);
        await user.type(screen.getByLabelText("Search expenses"), "tank");
        expect(screen.getByText("Tank cleaning")).toBeInTheDocument();
        expect(screen.queryByText("Tap washer")).toBeNull();
        expect(screen.getByText("1 match")).toBeInTheDocument();

        await user.clear(screen.getByLabelText("Search expenses"));
        await user.type(screen.getByLabelText("Search expenses"), "450");
        expect(screen.getByText("Tap washer")).toBeInTheDocument();
        expect(screen.queryByText("Tank cleaning")).toBeNull();

        await user.clear(screen.getByLabelText("Search expenses"));
        await user.selectOptions(screen.getByLabelText("Filter by building"), "b1");
        expect(screen.getByText("Tank cleaning")).toBeInTheDocument();
        expect(screen.queryByText("Tap washer")).toBeNull();
    });

    it("shows 25 at a time with Show more", async () => {
        const user = userEvent.setup();
        const many = Array.from({ length: 30 }, (_, i) => exp(`e${i}`, 100 + i));
        render(<ExpensesTab allExpenses={many} allAllocations={[]} buildings={[]} userEmail="e@x.com" />);
        expect(screen.getAllByRole("button", { name: "Edit expense" })).toHaveLength(25);
        await user.click(screen.getByRole("button", { name: "Show more (5 left)" }));
        expect(screen.getAllByRole("button", { name: "Edit expense" })).toHaveLength(30);
        expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();
    });
});

describe("Receipt picker (§4.2)", () => {
    it("offers the rear camera and a file picker, and previews the pick", async () => {
        const user = userEvent.setup();
        render(<ExpensesTab allExpenses={[]} allAllocations={[]} buildings={[]} userEmail="e@x.com" />);
        await user.click(screen.getByRole("button", { name: "+ Add" }));
        const camera = screen.getByTestId("receipt-camera");
        expect(camera).toHaveAttribute("capture", "environment");
        expect(camera).toHaveAttribute("accept", "image/*");
        expect(screen.getByTestId("receipt-file").getAttribute("accept")).toContain(".pdf");

        await user.upload(screen.getByTestId("receipt-file"), new File(["%PDF"], "bill.pdf", { type: "application/pdf" }));
        expect(screen.getByText("bill.pdf")).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "✕ Remove" }));
        expect(screen.queryByText("bill.pdf")).toBeNull();
    });
});

describe("One expense form everywhere (§4.1)", () => {
    const buildings = [{ id: "b1", name: "Block A" }];
    const units = [{ id: "u1", unitNumber: "101", buildingId: "b1", tenantName: "Asha" }];

    it("Daily ➖ Outflow saves Labour with worker details, same label in both documents", async () => {
        const user = userEvent.setup();
        render(<DailyLedgerTab entries={[]} buildings={buildings} allUnits={units} currentUserEmail="e@x.com" />);
        await user.click(screen.getByRole("button", { name: "− Outflow" }));
        expect(screen.getByLabelText("Category")).toHaveValue("Labour");
        await user.type(screen.getByLabelText(/Amount/), "800");
        await user.selectOptions(screen.getByLabelText("Building"), "b1");
        await user.selectOptions(screen.getByLabelText("Apartment / Unit"), "u1");
        await user.type(screen.getByLabelText("Worker name"), "Ramesh");
        await user.type(screen.getByLabelText("Hours"), "6");
        await user.click(screen.getByRole("button", { name: "Save Entry" }));

        const [ledgerOp, expenseOp] = batches[0];
        expect(ledgerOp).toMatchObject({ ref: { col: "dailyLedger" }, data: { category: "Labour", direction: "outflow", unitId: "u1", unitNumber: "101", tenantName: "Asha", workerName: "Ramesh", hoursWorked: 6, expenseId: expenseOp.ref.id } });
        expect(expenseOp).toMatchObject({ ref: { col: "expenses" }, data: { category: "Labour", description: "Labour", unitId: "u1", workerName: "Ramesh", source: "dailyLedger", dailyLedgerId: ledgerOp.ref.id } });
    });

    it("shows quantity + vendor for Material and vendor for other categories", async () => {
        const user = userEvent.setup();
        render(<ExpensesTab allExpenses={[]} allAllocations={[]} buildings={[]} userEmail="e@x.com" />);
        await user.click(screen.getByRole("button", { name: "+ Add" }));
        expect(screen.getByLabelText("Paid to / vendor")).toBeInTheDocument();
        expect(screen.queryByLabelText("Worker name")).toBeNull();
        await user.selectOptions(screen.getByLabelText("Category"), "Material");
        expect(screen.getByLabelText("Qty")).toBeInTheDocument();
        expect(screen.getByLabelText("Vendor")).toBeInTheDocument();
    });

    it("Admin uses the same form, with building and the label in both documents", async () => {
        const user = userEvent.setup();
        render(<AdminExpensesTab expenses={[]} currentUserEmail="a@x.com" buildings={buildings} units={units} />);
        await user.click(screen.getByRole("button", { name: "+ Record Expense" }));
        await user.type(screen.getByPlaceholderText("e.g. 1500"), "900");
        await user.selectOptions(screen.getByLabelText("Category"), "Common Area");
        await user.selectOptions(screen.getByLabelText("Building"), "b1");
        await user.type(screen.getByPlaceholderText(/Describe expense/), "Corridor bulbs");
        await user.click(screen.getByRole("button", { name: "Save Expense" }));
        expect(batches[0].map(o => [o.ref.col, o.data.category, o.data.buildingName])).toEqual([
            ["expenses", "Common Area", "Block A"],
            ["dailyLedger", "Common Area", "Block A"],
        ]);
    });

    it("groups old lower-case rows with their label in By Category", async () => {
        const user = userEvent.setup();
        const list = [exp("a", 300, { category: "labour" }), exp("b", 200, { category: "Labour" })];
        render(<ExpensesTab allExpenses={list} allAllocations={[]} buildings={[]} userEmail="e@x.com" />);
        await user.click(screen.getByRole("button", { name: "📅 Daily" }));
        const breakdown = screen.getByText("📊 By Category").closest("details") as HTMLElement;
        expect(within(breakdown).getByText(/1 category/)).toBeInTheDocument();
        expect(within(breakdown).getByText("1 category · ₹500")).toBeInTheDocument();
        expect(within(breakdown).getAllByText(/Labour/)).toHaveLength(1);
    });
});

describe("Paid from (§4.6)", () => {
    it("saves a UPI payment on both documents; cash isn't stored", async () => {
        const user = userEvent.setup();
        render(<DailyLedgerTab entries={[]} buildings={[]} allUnits={[]} currentUserEmail="e@x.com" />);
        await user.click(screen.getByRole("button", { name: "− Outflow" }));
        await user.type(screen.getByLabelText(/Amount/), "1200");
        await user.selectOptions(screen.getByLabelText("Paid from"), "upi");
        expect(screen.getByText(/Not taken from the cash in hand/)).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Save Entry" }));
        expect(batches[0].map(o => o.data.paidFrom)).toEqual(["upi", "upi"]);

        batches = [];
        await user.click(screen.getByRole("button", { name: "− Outflow" }));
        await user.type(screen.getByLabelText(/Amount/), "50");
        await user.click(screen.getByRole("button", { name: "Save Entry" }));
        expect(batches[0].map(o => "paidFrom" in o.data)).toEqual([false, false]);
    });

    it("editing an expense to UPI updates both documents and records the change", async () => {
        const user = userEvent.setup();
        render(<ExpensesTab allExpenses={[exp("a", 300)]} allAllocations={[]} buildings={[]} userEmail="e@x.com" />);
        await user.click(screen.getByRole("button", { name: "Edit expense" }));
        expect(screen.getByLabelText("Paid from")).toHaveValue("cash");
        await user.selectOptions(screen.getByLabelText("Paid from"), "upi");
        await user.click(screen.getByRole("button", { name: "Save Changes" }));
        expect(batches[0][0].data).toMatchObject({ paidFrom: "upi", editHistory: [expect.objectContaining({ previous: { paidFrom: "cash" } })] });
        expect(batches[0][1].data).toMatchObject({ paidFrom: "upi" });
    });
});
