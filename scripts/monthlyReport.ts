/**
 * Monthly collection & expense report (reporter agent: `.github/agents/reporter.md`).
 * Read-only: it never writes to Firestore.
 *
 * Usage (GOOGLE_APPLICATION_CREDENTIALS=<key.json> or FIRESTORE_EMULATOR_HOST set):
 *   npx tsx scripts/monthlyReport.ts --month 2026-09 [--building <id|name>] [--json] [--out path.md]
 *
 * Exit codes: 0 ok, 2 report built but with warnings, 3 usage/lookup error.
 */

import { writeFileSync } from "node:fs";
import { getApps, initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { buildMonthlyReport, formatMonthlyReport, isValidYm } from "../lib/monthlyReport";

const argv = process.argv.slice(2);
const flag = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
function fail(msg: string): never { console.error(msg); process.exit(3); }

async function main() {
    const ym = flag("month") || "";
    if (!isValidYm(ym)) fail("--month YYYY-MM is required, e.g. --month 2026-09");
    if (!getApps().length) {
        initializeApp(process.env.FIRESTORE_EMULATOR_HOST ? { projectId: process.env.GCLOUD_PROJECT || "demo-test" } : { credential: applicationDefault() });
    }
    const db = getFirestore();
    const docs = async (col: string) => (await db.collection(col).get()).docs.map(d => ({ id: d.id, ...d.data() }) as Record<string, unknown> & { id: string });

    const [buildings, units, daily, expenses, invoices] = await Promise.all(["buildings", "units", "dailyLedger", "expenses", "invoices"].map(docs));
    const buildingNames = Object.fromEntries(buildings.map(b => [b.id, String(b.name || b.id)]));

    let buildingId: string | undefined;
    const wanted = flag("building");
    if (wanted) {
        const hit = buildings.filter(b => b.id === wanted || String(b.name || "").toLowerCase() === wanted.toLowerCase());
        if (hit.length !== 1) fail(`Building "${wanted}" ${hit.length ? "is ambiguous" : "not found"}. Known: ${buildings.map(b => `${b.name} (${b.id})`).join(", ")}`);
        buildingId = hit[0].id;
    }

    const report = buildMonthlyReport({
        ym, buildingId, buildingNames,
        daily: daily as never, expenses: expenses as never, invoices: invoices as never, units: units as never,
    });
    const out = argv.includes("--json") ? JSON.stringify(report, null, 2) : formatMonthlyReport(report, buildingId ? buildingNames[buildingId] : undefined);
    const path = flag("out");
    if (path) { writeFileSync(path, out + "\n"); console.log(`Report written to ${path}`); } else console.log(out);
    process.exit(report.warnings.length ? 2 : 0);
}

main().catch(e => fail(String(e?.stack || e)));
