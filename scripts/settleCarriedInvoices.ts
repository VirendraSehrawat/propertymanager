/**
 * One-off repair for carry-forward paid twice-over (option A, 28 Nov 2026).
 *
 * Before the fix, paying a bill "in full" put the money for the earlier months
 * it carried onto that bill and left the earlier invoices open — so they still
 * showed as due, appeared in reminders, and could be carried again. This moves
 * that money onto the earlier invoices it was meant for (oldest first), using
 * `carryRepairPlan` in lib/balance.ts:
 *   • the later bill keeps exactly its own charges as `amountPaid`;
 *   • each earlier invoice gets the money (`paidVia: <later bill>` when paid off);
 *   • for every move, a pair of `ledger` rows of type "reallocation" (−amount on
 *     the later bill, +amount on the earlier one), so the ledger still adds up
 *     to each invoice's `amountPaid`. They are not cash: "Collected today", the
 *     Daily ledger and day closes ignore them.
 *
 * DRY-RUN by default — prints every move and writes NOTHING unless `--commit`.
 *
 * Usage:
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/serviceAccount.json \
 *   npx tsx scripts/settleCarriedInvoices.ts                 # dry run, all units
 *   ...same... --unit "SA 304"                               # one unit
 *   ...same... --commit                                      # apply
 */

import { getApps, initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { carryRepairPlan, type RepairInvoice } from "../lib/balance";

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
};
const UNIT = flag("unit");
const COMMIT = argv.includes("--commit");
const rupee = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

async function main() {
    if (!getApps().length) initializeApp({ credential: applicationDefault() });
    const db = getFirestore();
    const snap = UNIT
        ? await db.collection("invoices").where("unitNumber", "==", UNIT).get()
        : await db.collection("invoices").get();
    const invoices = snap.docs.map(d => ({ id: d.id, ...d.data() }) as RepairInvoice & { deleted?: boolean })
        .filter(i => !i.deleted);
    const byId = new Map(invoices.map(i => [i.id, i]));
    const now = new Date().toISOString();
    const { moves, patches } = carryRepairPlan(invoices, now);

    if (moves.length === 0) { console.log(`Scanned ${invoices.length} invoice(s): nothing to repair.`); return; }
    for (const m of moves) {
        const from = byId.get(m.fromId)!;
        const to = byId.get(m.toId)!;
        console.log(`MOVE ${rupee(m.amount)}  ${from.unitNumber || "?"} · ${from.billingPeriod} (${m.fromId})  →  ${to.billingPeriod} (${m.toId})${patches.get(m.toId)?.status === "paid" ? "  ✓ paid" : ""}`);
    }
    console.log(`\nScanned ${invoices.length} invoice(s); ${moves.length} move(s) touching ${patches.size} invoice(s).`);
    if (!COMMIT) { console.log("Dry run — nothing written. Re-run with --commit to apply."); return; }

    // One batch per later bill: its patch, its sources' patches and the ledger pairs.
    const fromIds = [...new Set(moves.map(m => m.fromId))];
    for (const fromId of fromIds) {
        const batch = db.batch();
        const group = moves.filter(m => m.fromId === fromId);
        for (const id of new Set([fromId, ...group.map(m => m.toId)])) {
            batch.update(db.collection("invoices").doc(id), patches.get(id)!);
        }
        for (const m of group) {
            const from = byId.get(m.fromId)!;
            const to = byId.get(m.toId)!;
            const row = (inv: RepairInvoice, amount: number, note: string) => ({
                tenantEmail: inv.tenantEmail || "",
                unitId: inv.unitId || "",
                unitNumber: inv.unitNumber || "",
                invoiceId: inv.id,
                billingPeriod: inv.billingPeriod || "",
                invoiceAmount: Number(inv.totalAmount || 0),
                amountPaid: amount,
                balance: 0,
                type: "reallocation",
                transactionId: "CARRY_FORWARD_REALLOCATION",
                settledBy: "scripts/settleCarriedInvoices",
                paymentNote: note,
                createdAt: now,
            });
            batch.set(db.collection("ledger").doc(), row(from, -m.amount, `Moved to ${to.billingPeriod} (carried on this bill)`));
            batch.set(db.collection("ledger").doc(), row(to, m.amount, `Paid via ${from.billingPeriod} (carried forward)`));
        }
        await batch.commit();
    }
    console.log(`✅ Repaired ${patches.size} invoice(s).`);
}

main().catch(err => { console.error(err); process.exit(1); });
