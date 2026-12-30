/**
 * Firestore security-rules tests for financial/audit-integrity hardening.
 *
 * Covers the soft-delete + provenance guards on `dailyLedger`, `expenses`,
 * `ledger` and `ledgerEntries`, and the end-of-day close lock on `dayCloses`:
 *   • provenance fields (createdAt/createdBy) are immutable on update
 *   • a soft-delete MUST carry a who/when audit trail
 *   • already-deleted rows are frozen for staff (admin may override)
 *   • physical deletes are admin-only (default path is soft-delete)
 *   • ledger provenance + settledBy are pinned across corrections
 *
 * Runs against the Firestore emulator (started by `npm test`).
 */

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from "firebase/firestore";

let testEnv: RulesTestEnvironment;

const employee = () =>
    testEnv.authenticatedContext("emp1", { role: "employee", email: "e@x.com" }).firestore();
const admin = () =>
    testEnv.authenticatedContext("adm1", { role: "admin", email: "a@x.com" }).firestore();

const now = () => new Date().toISOString();

beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
        projectId: "property-manager-rules-test",
        firestore: {
            host: "127.0.0.1",
            port: 8080,
            rules: readFileSync("firestore.rules", "utf8"),
        },
    });
});

afterAll(async () => {
    await testEnv.cleanup();
});

beforeEach(async () => {
    await testEnv.clearFirestore();
});

/** Seed a doc bypassing rules. */
async function seed(path: [string, string], data: Record<string, unknown>) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), path[0], path[1]), data);
    });
}

describe("role resolution — no email-based bypass", () => {
    // Token has no role claim; emails look like the old hard-coded test accounts.
    const noClaim = (uid: string, email: string) =>
        testEnv.authenticatedContext(uid, { email }).firestore();

    it("email alone grants no staff access or privileged user-doc creation", async () => {
        await seed(["users", "other"], { role: "tenant", email: "o@x.com" });
        await assertFails(getDoc(doc(noClaim("a1", "admin@example.com"), "users", "other")));
        await assertFails(setDoc(doc(noClaim("a1", "admin@example.com"), "users", "a1"), { role: "admin", email: "admin@example.com" }));
        await assertFails(setDoc(doc(noClaim("e1", "employee@example.com"), "users", "e1"), { role: "employee", email: "employee@example.com" }));
        await assertSucceeds(setDoc(doc(noClaim("t1", "t1@example.com"), "users", "t1"), { role: "tenant", email: "t1@example.com" }));
    });
});

const baseLedgerRow = {
    tenantEmail: "t@x.com",
    invoiceId: "inv1",
    invoiceAmount: 1000,
    amountPaid: 1000,
    balance: 0,
    settledBy: "e@x.com",
    createdAt: now(),
};

describe("dailyLedger — soft-delete & provenance", () => {
    it("employee can create a well-formed row", async () => {
        await assertSucceeds(
            setDoc(doc(employee(), "dailyLedger", "d1"), {
                date: "2026-10-07", direction: "inflow", category: "rent",
                amount: 500, createdBy: "e@x.com", createdAt: now(),
            }),
        );
    });

    it("employee can soft-delete WITH an audit trail", async () => {
        await seed(["dailyLedger", "d2"], { amount: 500, createdBy: "e@x.com", createdAt: now() });
        await assertSucceeds(
            updateDoc(doc(employee(), "dailyLedger", "d2"), {
                deleted: true, deletedBy: "e@x.com", deletedAt: now(),
            }),
        );
    });

    it("employee CANNOT soft-delete without a who/when audit trail", async () => {
        await seed(["dailyLedger", "d3"], { amount: 500, createdBy: "e@x.com", createdAt: now() });
        await assertFails(
            updateDoc(doc(employee(), "dailyLedger", "d3"), { deleted: true }),
        );
    });

    it("employee CANNOT rewrite provenance (createdAt)", async () => {
        await seed(["dailyLedger", "d4"], { amount: 500, createdBy: "e@x.com", createdAt: now() });
        await assertFails(
            updateDoc(doc(employee(), "dailyLedger", "d4"), { createdAt: "1999-01-01T00:00:00Z" }),
        );
    });

    it("an already-deleted row is frozen for staff but admin can restore", async () => {
        await seed(["dailyLedger", "d5"], {
            amount: 500, createdBy: "e@x.com", createdAt: now(),
            deleted: true, deletedBy: "e@x.com", deletedAt: now(),
        });
        await assertFails(
            updateDoc(doc(employee(), "dailyLedger", "d5"), { deleted: false }),
        );
        await assertSucceeds(
            updateDoc(doc(admin(), "dailyLedger", "d5"), { deleted: false }),
        );
    });

    it("physical delete is admin-only", async () => {
        await seed(["dailyLedger", "d6"], { amount: 500, createdBy: "e@x.com", createdAt: now() });
        await assertFails(deleteDoc(doc(employee(), "dailyLedger", "d6")));
        await assertSucceeds(deleteDoc(doc(admin(), "dailyLedger", "d6")));
    });
});

describe("ledger — provenance & settledBy pinning", () => {
    it("employee correction may change amountPaid/balance", async () => {
        await seed(["ledger", "l1"], baseLedgerRow);
        await assertSucceeds(
            updateDoc(doc(employee(), "ledger", "l1"), {
                amountPaid: 800, balance: -200,
                correctedAt: now(), correctionNote: "fix", correctedBy: "e@x.com",
                originalAmountPaid: 1000,
            }),
        );
    });

    it("employee CANNOT change settledBy or invoiceId", async () => {
        await seed(["ledger", "l2"], baseLedgerRow);
        await assertFails(
            updateDoc(doc(employee(), "ledger", "l2"), { settledBy: "someone-else" }),
        );
        await assertFails(
            updateDoc(doc(employee(), "ledger", "l2"), { invoiceId: "other" }),
        );
    });

    it("physical delete is admin-only", async () => {
        await seed(["ledger", "l3"], baseLedgerRow);
        await assertFails(deleteDoc(doc(employee(), "ledger", "l3")));
        await assertSucceeds(deleteDoc(doc(admin(), "ledger", "l3")));
    });
});

describe("expenses — soft-delete audit", () => {
    it("employee CANNOT soft-delete without audit trail", async () => {
        await seed(["expenses", "e1"], { amount: 500, createdBy: "e@x.com", createdAt: now() });
        await assertFails(updateDoc(doc(employee(), "expenses", "e1"), { deleted: true }));
    });

    it("employee CAN soft-delete with audit trail", async () => {
        await seed(["expenses", "e2"], { amount: 500, createdBy: "e@x.com", createdAt: now() });
        await assertSucceeds(
            updateDoc(doc(employee(), "expenses", "e2"), {
                deleted: true, deletedBy: "e@x.com", deletedAt: now(),
            }),
        );
    });
});

describe("dayCloses — end-of-day close", () => {
    const close = { date: "2026-10-30", status: "closed", actualCash: 1000, closedBy: "e@x.com", closedAt: now() };

    it("employee CAN close a day, but CANNOT change it once closed", async () => {
        await assertSucceeds(setDoc(doc(employee(), "dayCloses", "2026-10-30"), close));
        await assertFails(updateDoc(doc(employee(), "dayCloses", "2026-10-30"), { actualCash: 2000 }));
        await assertFails(deleteDoc(doc(employee(), "dayCloses", "2026-10-30")));
    });

    it("the document id must be the closed date", async () => {
        await assertFails(setDoc(doc(employee(), "dayCloses", "2026-10-31"), close));
    });

    it("admin CAN reopen; employee CAN close again only after a reopen", async () => {
        await seed(["dayCloses", "2026-10-30"], close);
        await assertSucceeds(updateDoc(doc(admin(), "dayCloses", "2026-10-30"), { status: "reopened", reopenedBy: "a@x.com" }));
        await assertSucceeds(setDoc(doc(employee(), "dayCloses", "2026-10-30"), { ...close, actualCash: 1200 }));
        await assertFails(updateDoc(doc(employee(), "dayCloses", "2026-10-30"), { status: "reopened" }));
    });
});

describe("paymentReminders — server-written", () => {
    it("staff CAN read but nobody can write from the client", async () => {
        await seed(["paymentReminders", "r1"], { unitId: "u1", sentOn: "2026-10-31", ok: true });
        await assertSucceeds(getDoc(doc(employee(), "paymentReminders", "r1")));
        await assertFails(setDoc(doc(employee(), "paymentReminders", "r2"), { unitId: "u1" }));
        await assertFails(setDoc(doc(admin(), "paymentReminders", "r2"), { unitId: "u1" }));
    });
});

describe("usageEvents — staff append, admin read", () => {
    const event = { uid: "emp1", email: "e@x.com", role: "employee", type: "tab_view", tab: "daily", sessionId: "s1", at: now(), device: "mobile" };

    it("employee can log an event about themselves", async () => {
        await assertSucceeds(setDoc(doc(employee(), "usageEvents", "e1"), event));
    });

    it("employee CANNOT log an event for someone else or add extra fields", async () => {
        await assertFails(setDoc(doc(employee(), "usageEvents", "e2"), { ...event, uid: "other" }));
        await assertFails(setDoc(doc(employee(), "usageEvents", "e3"), { ...event, tenantName: "X" }));
    });

    it("only admin can read; nobody can edit", async () => {
        await seed(["usageEvents", "e4"], event);
        await assertFails(getDoc(doc(employee(), "usageEvents", "e4")));
        await assertSucceeds(getDoc(doc(admin(), "usageEvents", "e4")));
        await assertFails(updateDoc(doc(admin(), "usageEvents", "e4"), { tab: "home" }));
    });
});
