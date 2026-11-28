/**
 * Reverse a duplicated payment: soft-delete every record of one payment group
 * and re-derive the affected invoices from the remaining ledger rows.
 *
 * A single "save payment" writes several docs sharing an id prefix, e.g.
 *   ledger/pay_xxx_l0, ledger/pay_xxx_l1 (credit), dailyLedger/pay_xxx_d
 * This script finds them all, soft-deletes them (deleted/deletedBy/deletedAt/
 * deleteReason — the same audit format the app uses), and recomputes
 * amountPaid/status of every invoice those rows touched. One atomic batch.
 *
 * DRY-RUN by default; writes nothing unless --commit.
 *
 * Usage:
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/serviceAccount.json \
 *   npx tsx scripts/reversePaymentGroup.ts --group pay_mwsrsrfm_1ccaace376cd \
 *     --reason "Duplicate entry" [--commit]
 */

import { getApps, initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore, FieldPath, type DocumentReference } from "firebase-admin/firestore";
import { softDeletePatch } from "../lib/expenseWrite";

const argv = process.argv.slice(2);
const flag = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const GROUP = flag("group");
const REASON = flag("reason") || "Duplicate payment entry";
const COMMIT = argv.includes("--commit");
if (!GROUP) { console.error('Usage: reversePaymentGroup.ts --group <pay_id_prefix> [--reason "why"] [--commit]'); process.exit(1); }
const group: string = GROUP;

const LEDGER_COLS = ["ledger", "ledgerEntries"] as const;
const rupee = (n: unknown) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;
const status = (paid: number, total: number) => (paid <= 0.009 ? "unpaid" : paid >= total - 0.009 ? "paid" : "pending");

async function main() {
    if (!getApps().length) initializeApp({ credential: applicationDefault() });
    const db = getFirestore();

    // 1. Collect every doc in the group (id prefix match), skipping already-deleted ones.
    const targets: { ref: DocumentReference; col: string; data: Record<string, unknown> }[] = [];
    for (const col of [...LEDGER_COLS, "dailyLedger"]) {
        const snap = await db.collection(col)
            .where(FieldPath.documentId(), ">=", group)
            .where(FieldPath.documentId(), "<", group + "\uf8ff").get();
        snap.docs.forEach((d) => { if (d.get("deleted") !== true) targets.push({ ref: d.ref, col, data: d.data() }); });
    }
    if (targets.length === 0) { console.log(`No live records found for group ${group}.`); return; }

    console.log(`\n=== Reverse payment group ${group} ===\nReason: ${REASON}\n`);
    targets.forEach((t) => console.log(`  delete ${t.col}/${t.ref.id}  ${t.data.type || t.data.direction}  ${rupee(t.data.amountPaid ?? t.data.amount)}  inv=${t.data.invoiceId || "-"}`));

    // 2. Recompute each invoice touched by a ledger row in the group.
    const removedIds = new Set(targets.map((t) => t.ref.id));
    const invoiceIds = new Set(targets.filter((t) => t.col !== "dailyLedger" && t.data.invoiceId).map((t) => String(t.data.invoiceId)));
    const invPatches: { id: string; patch: Record<string, unknown> }[] = [];
    for (const invId of invoiceIds) {
        const inv = (await db.collection("invoices").doc(invId).get()).data();
        if (!inv) continue;
        let sum = 0;
        for (const col of LEDGER_COLS) {
            const s = await db.collection(col).where("invoiceId", "==", invId).get();
            s.docs.forEach((d) => { if (!removedIds.has(d.id) && d.get("deleted") !== true) sum += Number(d.get("amountPaid") || 0); });
        }
        const total = Number(inv.totalAmount || 0);
        const st = status(sum, total);
        console.log(`\n  invoice ${invId} (${inv.billingPeriod})\n    paid ${rupee(inv.amountPaid)} → ${rupee(sum)}   status ${inv.status} → ${st}`);
        invPatches.push({ id: invId, patch: { amountPaid: sum, status: st, ...(st !== "paid" ? { paidAt: null } : {}) } });
    }

    if (!COMMIT) { console.log(`\n(DRY RUN — nothing written. Re-run with --commit to apply.)`); return; }

    const batch = db.batch();
    const patch = softDeletePatch("script:reversePaymentGroup", REASON, new Date().toISOString());
    targets.forEach((t) => batch.update(t.ref, patch));
    invPatches.forEach((p) => batch.update(db.collection("invoices").doc(p.id), p.patch));
    await batch.commit();
    console.log(`\n✅ Committed. ${targets.length} record(s) soft-deleted, ${invPatches.length} invoice(s) re-synced.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
