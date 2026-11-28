/**
 * Give old expense rows the same category label everywhere (§4.1).
 *
 * Before the shared expense form, the Daily ➖ Outflow form saved lower-case
 * categories of its own ("labour", "material", "utilities", "repair", "other")
 * into both `dailyLedger` and `expenses`, and the Expenses / Admin forms saved
 * a lower-cased copy into `dailyLedger` ("common area", "staff salary"). So
 * "By category" split the same spending under two names.
 *
 * Mapping (`normalizeExpenseCategory` in lib/expenses.ts):
 *   labour → Labour · material → Material · utilities → Utilities (Building)
 *   repair → Maintenance · other → Other · "common area" → Common Area (any
 *   lower-cased label → its label) · empty → Other · anything else unchanged.
 * Only expense rows and Daily-ledger OUTFLOWS are touched (inflows such as
 * "rent" are not expense categories); soft-deleted rows are left as they are.
 *
 * The old value is kept on each changed doc as `categoryBefore`, so `--revert`
 * can put it back.
 *
 * DRY-RUN by default — prints the plan and writes NOTHING unless `--commit`.
 *
 * Usage:
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/serviceAccount.json \
 *   npx tsx scripts/normalizeExpenseCategories.ts            # dry run
 *   ...same... --commit                                      # apply
 *   ...same... --revert [--commit]                           # restore categoryBefore
 */

import { getApps, initializeApp, applicationDefault } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { categoryFix } from "../lib/expenses";

const argv = process.argv.slice(2);
const COMMIT = argv.includes("--commit");
const REVERT = argv.includes("--revert");
const BATCH_LIMIT = 400;
const COLLECTIONS = ["expenses", "dailyLedger"] as const;

type Write = { ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> };

async function main() {
    if (!getApps().length) initializeApp({ credential: applicationDefault() });
    const db = getFirestore();
    const writes: Write[] = [];
    const summary = new Map<string, number>();

    for (const col of COLLECTIONS) {
        const snap = await db.collection(col).get();
        let count = 0;
        for (const d of snap.docs) {
            const row = d.data() as { category?: string; direction?: string; deleted?: boolean; categoryBefore?: string };
            if (REVERT) {
                if (row.categoryBefore === undefined) continue;
                writes.push({ ref: d.ref, data: { category: row.categoryBefore, categoryBefore: FieldValue.delete() } });
                summary.set(`${col}: ${row.category} → ${row.categoryBefore || "(empty)"}`, (summary.get(`${col}: ${row.category} → ${row.categoryBefore || "(empty)"}`) || 0) + 1);
                count++;
                continue;
            }
            const fix = categoryFix(row, col);
            if (!fix) continue;
            writes.push({ ref: d.ref, data: { category: fix.to, categoryBefore: fix.from } });
            const key = `${col}: "${fix.from}" → "${fix.to}"`;
            summary.set(key, (summary.get(key) || 0) + 1);
            count++;
        }
        console.log(`${col}: scanned ${snap.size}, ${count} to ${REVERT ? "restore" : "change"}`);
    }

    if (summary.size) {
        console.log("");
        [...summary.entries()].sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log(`  ${String(n).padStart(5)} × ${k}`));
    }
    console.log(`\n${writes.length} document(s) to ${REVERT ? "restore" : "update"}.`);
    if (writes.length === 0) return;
    if (!COMMIT) { console.log("Dry run — nothing written. Re-run with --commit to apply."); return; }

    for (let i = 0; i < writes.length; i += BATCH_LIMIT) {
        const batch = db.batch();
        writes.slice(i, i + BATCH_LIMIT).forEach(w => batch.update(w.ref, w.data));
        await batch.commit();
    }
    console.log(`✅ ${REVERT ? "Restored" : "Updated"} ${writes.length} document(s).`);
}

main().catch(err => { console.error(err); process.exit(1); });
