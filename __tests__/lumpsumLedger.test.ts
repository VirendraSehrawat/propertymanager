/**
 * B2: a lump-sum payment through the real write path, against the emulator.
 *
 * `paymentPlan.test.ts` checks the pure plan. This suite commits that plan with
 * `commitPaymentPlan` as an employee, under the real `firestore.rules`, and then
 * reads back what was actually stored:
 *   • the selected invoice is cleared first, the rest waterfalls oldest-first,
 *     and any leftover becomes one credit row;
 *   • every rupee lands in exactly one payment-history row, and the Daily
 *     Ledger gets ONE inflow for the full amount handed over;
 *   • retrying with the same idempotency key does not record the money twice.
 *
 * Runs against the Firestore emulator (started by `npm test`).
 */

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, doc, getDoc, getDocs, setDoc, type Firestore } from "firebase/firestore";
import { buildCollectionPaymentPlan } from "@/lib/paymentPlan";
import { commitPaymentPlan } from "@/lib/commitPaymentPlan";
import { COL } from "@/lib/collections";

let testEnv: RulesTestEnvironment;

const employeeDb = () =>
    testEnv.authenticatedContext("emp1", { role: "employee", email: "e@x.com" }).firestore() as unknown as Firestore;

const NOW = "2026-10-08T10:00:00.000Z";
const TENANT = "t@example.com";

const invoice = (id: string, billingPeriod: string, createdAt: string, totalAmount: number, amountPaid = 0) => ({
    id, unitId: "u1", unitNumber: "101", tenantEmail: TENANT,
    billingPeriod, createdAt, totalAmount, amountPaid,
    baseRent: totalAmount, electricityCharge: 0,
    status: amountPaid > 0 ? "pending" : "unpaid",
});

// Selected (October) invoice with ₹1,000 already paid, plus two older open months.
const oct = invoice("oct", "October 2026", "2026-10-01", 6000, 1000);
const aug = invoice("aug", "August 2026", "2026-08-01", 3000);
const sep = invoice("sep", "September 2026", "2026-09-01", 4000);

beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
        projectId: "property-manager-lumpsum-test",
        firestore: { host: "127.0.0.1", port: 8080, rules: readFileSync("firestore.rules", "utf8") },
    });
});

afterAll(async () => {
    await testEnv.cleanup();
});

beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
        for (const inv of [oct, aug, sep]) {
            const { id, ...data } = inv;
            await setDoc(doc(ctx.firestore(), COL.invoices, id), data);
        }
    });
});

/** Read every doc of a collection, bypassing rules. */
async function readAll(col: string) {
    let rows: Array<Record<string, unknown> & { id: string }> = [];
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const snap = await getDocs(collection(ctx.firestore(), col));
        rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    });
    return rows;
}

async function readInvoice(id: string) {
    let data: Record<string, unknown> | undefined;
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
        data = (await getDoc(doc(ctx.firestore(), COL.invoices, id))).data();
    });
    return data!;
}

const plan = (received: number, otherPending = [sep, aug]) =>
    buildCollectionPaymentPlan({
        invoice: oct,
        otherPending,
        received,
        mode: "upi",
        reference: "TXN-9",
        settledBy: "e@x.com",
        now: NOW,
    });

describe("B2: lump-sum payment committed through the Daily Ledger path", () => {
    it("clears the selected invoice, then older months oldest-first, and keeps the rest as credit", async () => {
        // 5,000 clears Oct; 8,000 extra → Aug 3,000, Sep 4,000, 1,000 advance.
        const res = await commitPaymentPlan(employeeDb(), plan(13000), { idempotencyKey: "pay_b2" });
        expect(res.outcome).toBe("synced");

        expect(await readInvoice("oct")).toMatchObject({ amountPaid: 6000, status: "paid" });
        expect(await readInvoice("aug")).toMatchObject({ amountPaid: 3000, status: "paid" });
        expect(await readInvoice("sep")).toMatchObject({ amountPaid: 4000, status: "paid" });

        const ledger = (await readAll(COL.ledger)).sort((a, b) => a.id.localeCompare(b.id));
        expect(ledger.map((r) => [r.invoiceId || null, r.type, r.amountPaid])).toEqual([
            ["oct", "payment", 5000],
            ["aug", "payment", 3000],
            ["sep", "payment", 4000],
            [null, "credit", 1000], // advance: not tied to an invoice
        ]);
        // Exactly the money handed over: no rupee lost or counted twice.
        expect(ledger.reduce((s, r) => s + Number(r.amountPaid), 0)).toBe(13000);

        const daily = await readAll(COL.dailyLedger);
        expect(daily).toHaveLength(1);
        expect(daily[0]).toMatchObject({
            direction: "inflow", amount: 13000, paymentMode: "upi", invoiceId: "oct",
            invoiceIds: ["oct", "aug", "sep"],
        });
    });

    it("leaves the next month part-paid when the extra does not cover it", async () => {
        // 5,000 clears Oct; 2,000 extra → Aug part-paid, Sep untouched.
        await commitPaymentPlan(employeeDb(), plan(7000), { idempotencyKey: "pay_b2_partial" });

        expect(await readInvoice("oct")).toMatchObject({ amountPaid: 6000, status: "paid" });
        expect(await readInvoice("aug")).toMatchObject({ amountPaid: 2000 });
        expect((await readInvoice("aug")).status).not.toBe("paid");
        expect(await readInvoice("sep")).toMatchObject({ amountPaid: 0, status: "unpaid" });

        const ledger = await readAll(COL.ledger);
        expect(ledger.map((r) => r.type).sort()).toEqual(["partial-payment", "payment"]);
        expect(ledger.some((r) => r.type === "credit")).toBe(false);
        expect((await readAll(COL.dailyLedger))[0]).toMatchObject({ amount: 7000 });
    });

    it("does not record the money twice when the same payment is retried", async () => {
        const p = plan(13000);
        await commitPaymentPlan(employeeDb(), p, { idempotencyKey: "pay_b2_retry" });
        // e.g. the first attempt timed out on a slow network and the employee taps Save again.
        await commitPaymentPlan(employeeDb(), p, { idempotencyKey: "pay_b2_retry" });

        const ledger = await readAll(COL.ledger);
        expect(ledger).toHaveLength(4);
        expect(ledger.reduce((s, r) => s + Number(r.amountPaid), 0)).toBe(13000);
        expect(await readAll(COL.dailyLedger)).toHaveLength(1);
        expect(await readInvoice("aug")).toMatchObject({ amountPaid: 3000, status: "paid" });
    });
});
