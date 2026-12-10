/**
 * Read-only: compare data extracted from an image with a Firestore record.
 * See `.agents/skills/auditor/SKILL.md`.
 *
 * Usage:
 *   npx tsx scripts/auditImageVsRecord.ts --type meter --extracted ex.json --record rec.json
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/key.json \
 *   npx tsx scripts/auditImageVsRecord.ts --type payment --extracted ex.json --collection invoices --id <docId>
 *
 * Flags:
 *   --type        meter | invoice | payment | expense | dailyLedger
 *   --extracted   JSON file: { "field": value | null | { "value": v, "confidence": 0-1 } }
 *   --record      JSON file with the database record (offline), OR
 *   --collection/--id  fetch the document from Firestore (never writes)
 *   --json        print the raw report as JSON
 *
 * Exit code: 0 pass, 1 differences found, 2 needs review, 3 usage/error.
 */

import { readFileSync } from "node:fs";
import { auditImageAgainstRecord, formatReport, PRESETS, type ExtractedValue } from "../lib/imageAudit";

function arg(name: string): string | undefined {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
}

async function loadRecord(): Promise<Record<string, unknown>> {
    const file = arg("record");
    if (file) return JSON.parse(readFileSync(file, "utf8"));
    const collection = arg("collection");
    const id = arg("id");
    if (!collection || !id) throw new Error("Provide --record <file> or --collection <name> --id <docId>");
    const { getApps, initializeApp, applicationDefault } = await import("firebase-admin/app");
    const { getFirestore } = await import("firebase-admin/firestore");
    if (!getApps().length) initializeApp({ credential: applicationDefault() });
    const snap = await getFirestore().collection(collection).doc(id).get();
    if (!snap.exists) throw new Error(`${collection}/${id} not found`);
    return { id: snap.id, ...snap.data() };
}

async function main() {
    const type = arg("type");
    const extractedFile = arg("extracted");
    if (!type || !PRESETS[type] || !extractedFile) {
        console.error(`Usage: --type <${Object.keys(PRESETS).join("|")}> --extracted <file> (--record <file> | --collection <c> --id <id>) [--json]`);
        process.exit(3);
    }
    const extracted = JSON.parse(readFileSync(extractedFile, "utf8")) as Record<string, ExtractedValue>;
    const record = await loadRecord();
    const report = auditImageAgainstRecord(type, extracted, record);
    console.log(process.argv.includes("--json") ? JSON.stringify(report, null, 2) : formatReport(report));
    process.exit(report.verdict === "fail" ? 1 : report.verdict === "review" ? 2 : 0);
}

main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(3);
});
