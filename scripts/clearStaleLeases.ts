/**
 * Clear lease dates that a previous tenant left on a unit.
 *
 * Before the vacate / transfer fix, Remove Tenant and Transfer kept
 * `leaseStart` / `leaseEnd`, and Assign Tenant didn't reset them, so the next
 * tenant showed on Home → Today as "lease ended N days ago". Rules live in
 * `lib/staleLease.ts`:
 *   • CLEAR  — vacant unit with lease dates; lease ended before the current
 *              move-in; or lease started while an earlier tenant still lived there.
 *   • REVIEW — ambiguous (no move-in date, or lease starts before move-in with no
 *              earlier tenant on record). Printed only, never changed.
 *
 * The old values are kept on the unit as `clearedLease` { leaseStart, leaseEnd,
 * clearedAt, reason, by }, so `--revert` can put them back.
 *
 * DRY-RUN by default — prints the plan and writes NOTHING unless `--commit`.
 *
 * Usage:
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/serviceAccount.json \
 *   npx tsx scripts/clearStaleLeases.ts                 # dry run, all units
 *   ...same... --unit "SA 304"                          # one unit only
 *   ...same... --commit                                 # apply
 *   ...same... --revert [--unit "SA 304"] [--commit]    # restore from clearedLease
 */

import { getApps, initializeApp, applicationDefault } from "firebase-admin/app";
import { FieldValue, getFirestore, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { classifyLease, type LeaseUnit } from "../lib/staleLease";

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
};
const UNIT = flag("unit");
const COMMIT = argv.includes("--commit");
const REVERT = argv.includes("--revert");
const BATCH_LIMIT = 400;

async function commitInBatches(db: FirebaseFirestore.Firestore, writes: { ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }[]) {
    for (let i = 0; i < writes.length; i += BATCH_LIMIT) {
        const batch = db.batch();
        writes.slice(i, i + BATCH_LIMIT).forEach(w => batch.update(w.ref, w.data));
        await batch.commit();
    }
}

const label = (d: QueryDocumentSnapshot) => `${d.get("unitNumber") || "?"} (${d.id})`;

async function main() {
    if (!getApps().length) initializeApp({ credential: applicationDefault() });
    const db = getFirestore();

    const snap = UNIT
        ? await db.collection("units").where("unitNumber", "==", UNIT).get()
        : await db.collection("units").get();
    if (UNIT && snap.empty) { console.error(`No unit "${UNIT}".`); process.exit(1); }

    const writes: { ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }[] = [];

    if (REVERT) {
        for (const d of snap.docs) {
            const saved = d.get("clearedLease") as { leaseStart?: string; leaseEnd?: string } | undefined;
            if (!saved) continue;
            if (d.get("leaseStart") || d.get("leaseEnd")) {
                console.log(`SKIP    ${label(d)} — lease was set again since (${d.get("leaseStart") || "—"} → ${d.get("leaseEnd") || "—"})`);
                continue;
            }
            console.log(`RESTORE ${label(d)} — ${saved.leaseStart || "—"} → ${saved.leaseEnd || "—"}`);
            writes.push({ ref: d.ref, data: { leaseStart: saved.leaseStart || "", leaseEnd: saved.leaseEnd || "", clearedLease: FieldValue.delete() } });
        }
    } else {
        const review: string[] = [];
        for (const d of snap.docs) {
            const unit = d.data() as LeaseUnit;
            const v = classifyLease(unit);
            if (v.action === "keep") continue;
            const lease = `${unit.leaseStart || "—"} → ${unit.leaseEnd || "—"}`;
            if (v.action === "review") { review.push(`REVIEW  ${label(d)} [${lease}] — ${v.reason}`); continue; }
            console.log(`CLEAR   ${label(d)} [${lease}] tenant: ${unit.tenantName || "—"} — ${v.reason}`);
            writes.push({
                ref: d.ref,
                data: {
                    leaseStart: "",
                    leaseEnd: "",
                    clearedLease: {
                        leaseStart: unit.leaseStart || "",
                        leaseEnd: unit.leaseEnd || "",
                        clearedAt: new Date().toISOString(),
                        reason: v.reason,
                        by: "scripts/clearStaleLeases",
                    },
                },
            });
        }
        if (review.length) {
            console.log(`\n${review.length} unit(s) need a human check (not changed) — fix the lease in Admin → Tenants if wrong:`);
            review.forEach(r => console.log(r));
        }
    }

    console.log(`\nScanned ${snap.size} unit(s); ${writes.length} to ${REVERT ? "restore" : "clear"}.`);
    if (writes.length === 0) return;
    if (!COMMIT) { console.log("Dry run — nothing written. Re-run with --commit to apply."); return; }
    await commitInBatches(db, writes);
    console.log(`✅ ${REVERT ? "Restored" : "Cleared"} ${writes.length} unit(s).`);
}

main().catch(err => { console.error(err); process.exit(1); });
