/**
 * Record or correct a tenant payment from the command line (payment-recorder skill:
 * `.agents/skills/payment-recorder/SKILL.md`).
 *
 * Writes with the Admin SDK, so it is DRY-RUN by default. It only writes when
 * `--commit` is passed, and the skill requires the user to confirm the preview first.
 *
 * Usage (GOOGLE_APPLICATION_CREDENTIALS=<key.json> or FIRESTORE_EMULATOR_HOST set):
 *   npx tsx scripts/recordPayment.ts history --unit 204 [--building <id|name>]
 *   npx tsx scripts/recordPayment.ts add --unit 204 --amount 12500 --mode upi --reference 4321 \
 *       --by manager@x.com [--month 2026-09 | --invoice <id>] [--date 2026-09-08] [--note "..."] [--commit]
 *   npx tsx scripts/recordPayment.ts edit --ledger <ledgerId> [--amount N] [--mode m] [--reference r] \
 *       [--note n] --reason "why" --by manager@x.com [--commit]
 *
 * Add `--json` to `history` for machine-readable rows. Exit codes: 0 ok, 2 duplicate
 * suspected (preview printed, nothing written), 3 usage/lookup error.
 */

import { createHash } from "node:crypto";
import { getApps, initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { assertPlanInvariant, countPlanWrites } from "../lib/paymentPlan";
import { ledgerRowId, dailyRowId } from "../lib/idempotency";
import {
    buildLedgerEditPlan, buildPaymentRecordPlan, findDuplicates, formatPlanPreview, formatRoomHistory,
    paymentKey, pickTargetInvoice, validatePaymentRequest, type LedgerRow,
} from "../lib/paymentRecord";
import type { Invoice, MasterInvoice, Unit } from "../types";

const argv = process.argv.slice(2);
const command = argv[0];
const flag = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const COMMIT = argv.includes("--commit");
const LEDGER_COLS = ["ledger", "ledgerEntries"] as const;

function fail(msg: string, code = 3): never { console.error(msg); process.exit(code); }

async function findUnit(db: Firestore): Promise<Unit> {
    const num = (flag("unit") || "").trim().toLowerCase();
    if (!num) fail("--unit <unit number> is required");
    const building = (flag("building") || "").trim().toLowerCase();
    const snap = await db.collection("units").get();
    let units = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Unit).filter((u) => String(u.unitNumber || "").trim().toLowerCase() === num);
    if (building && units.length > 1) units = units.filter((u) => u.buildingId?.toLowerCase() === building || u.id === flag("building"));
    if (units.length === 0) fail(`No unit "${flag("unit")}" found`);
    if (units.length > 1) fail(`Unit "${flag("unit")}" exists in several buildings (${units.map((u) => u.buildingId).join(", ")}); pass --building <id>`);
    return units[0];
}

async function loadInvoices(db: Firestore, unit: Unit): Promise<Invoice[]> {
    const snap = await db.collection("invoices").where("unitId", "==", unit.id).get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Invoice).filter((i) => (i as { deleted?: boolean }).deleted !== true);
}

async function loadLedger(db: Firestore, unit: Unit, invoices: Invoice[]): Promise<LedgerRow[]> {
    const rows = new Map<string, LedgerRow>();
    const ids = invoices.map((i) => i.id);
    for (const col of LEDGER_COLS) {
        const add = (d: FirebaseFirestore.QueryDocumentSnapshot) => rows.set(d.id, { id: d.id, collection: col, ...d.data() } as LedgerRow);
        (await db.collection(col).where("unitId", "==", unit.id).get()).docs.forEach(add);
        for (let i = 0; i < ids.length; i += 30) {
            (await db.collection(col).where("invoiceId", "in", ids.slice(i, i + 30)).get()).docs.forEach(add);
        }
    }
    return [...rows.values()];
}

async function history(db: Firestore) {
    const unit = await findUnit(db);
    const invoices = await loadInvoices(db, unit);
    const rows = await loadLedger(db, unit, invoices);
    if (argv.includes("--json")) console.log(JSON.stringify({ unit, invoices, ledger: rows }, null, 2));
    else console.log(formatRoomHistory(unit, invoices, rows));
}

async function add(db: Firestore) {
    const { errors, request } = validatePaymentRequest({
        amount: flag("amount"), mode: flag("mode"), reference: flag("reference"), note: flag("note"),
        date: flag("date"), month: flag("month"), invoiceId: flag("invoice"), by: flag("by"),
    });
    if (!request) fail(`Invalid payment request:\n- ${errors.join("\n- ")}`);
    const unit = await findUnit(db);
    const invoices = await loadInvoices(db, unit);
    const rows = await loadLedger(db, unit, invoices);

    const target = pickTargetInvoice(request, unit, invoices);
    if ("error" in target) fail(target.error);
    const plan = buildPaymentRecordPlan(request, unit, target.invoice, invoices);
    assertPlanInvariant(plan);

    console.log(`Unit ${unit.unitNumber} · ${unit.tenantName || unit.tenantEmail || ""}\nTarget: invoice ${target.invoice.id} (${target.invoice.billingPeriod}), ${target.why}\n`);
    console.log(formatPlanPreview(plan, invoices));

    const dupes = findDuplicates(request, unit, rows);
    if (dupes.length) {
        console.log("\n⚠️  Possible duplicate payment:");
        dupes.forEach((d) => console.log(`  - ${d.why}: ${d.row.id} ₹${d.row.amountPaid} on ${(d.row.createdAt || "").slice(0, 10)}`));
        if (COMMIT && !argv.includes("--allow-duplicate")) fail("Refusing to commit a suspected duplicate. Re-run with --allow-duplicate only if the user confirms it is a separate payment.", 2);
    }

    const key = paymentKey(unit.id, target.invoice.id, request, (s) => createHash("sha1").update(s).digest("hex").slice(0, 16));
    if ((await db.collection("ledger").doc(ledgerRowId(key, 0)).get()).exists) fail(`This exact payment was already recorded (${ledgerRowId(key, 0)}). Nothing to do.`, 2);
    if (!COMMIT) { console.log("\n(DRY RUN — nothing written. Re-run with --commit after the user confirms.)"); return; }

    const batch = db.batch();
    plan.invoiceCreates.forEach((c) => batch.set(db.collection("invoices").doc(c.invoiceId), c.data));
    plan.invoicePatches.forEach((p) => batch.update(db.collection("invoices").doc(p.invoiceId), p.patch));
    if (plan.masterPatch) batch.update(db.collection("masterInvoices").doc(plan.masterPatch.masterInvoiceId), plan.masterPatch.patch);
    plan.ledgerRows.forEach((r, i) => { const { collection, ...data } = r; batch.set(db.collection(collection).doc(ledgerRowId(key, i)), data); });
    if (plan.dailyLedgerRow) batch.set(db.collection("dailyLedger").doc(dailyRowId(key)), plan.dailyLedgerRow.data);
    await batch.commit();
    console.log(`\n✅ Committed ${countPlanWrites(plan)} writes. Payment group: ${key}`);
}

async function edit(db: Firestore) {
    const ledgerId = flag("ledger");
    const reason = (flag("reason") || "").trim();
    const by = (flag("by") || "").trim();
    if (!ledgerId || !reason || !by) fail("edit needs --ledger <id>, --reason \"why\" and --by <email>");
    const amountRaw = flag("amount");
    if (amountRaw !== undefined && (!Number.isFinite(Number(amountRaw)) || Number(amountRaw) < 0)) fail("--amount must be a number >= 0");

    let col: (typeof LEDGER_COLS)[number] | undefined;
    let snap;
    for (const c of LEDGER_COLS) { const s = await db.collection(c).doc(ledgerId).get(); if (s.exists) { col = c; snap = s; break; } }
    if (!col || !snap) fail(`Ledger row ${ledgerId} not found`);
    const row = { id: snap.id, collection: col, ...snap.data() } as LedgerRow;
    if (row.deleted) fail("That ledger row is soft-deleted; restore it in the app before editing");

    const invSnap = row.invoiceId ? await db.collection("invoices").doc(row.invoiceId).get() : undefined;
    const invoice = invSnap?.exists ? ({ id: invSnap.id, ...invSnap.data() } as Invoice) : undefined;
    const allRows: LedgerRow[] = [];
    if (invoice) for (const c of LEDGER_COLS) (await db.collection(c).where("invoiceId", "==", invoice.id).get()).docs.forEach((d) => allRows.push({ id: d.id, ...d.data() } as LedgerRow));

    let master: MasterInvoice | undefined;
    let masterChildren: Invoice[] | undefined;
    if (invoice?.masterInvoiceId) {
        const m = await db.collection("masterInvoices").doc(invoice.masterInvoiceId).get();
        if (m.exists) {
            master = { id: m.id, ...m.data() } as MasterInvoice;
            masterChildren = [];
            for (const id of master.childInvoiceIds || []) { const c = await db.collection("invoices").doc(id).get(); if (c.exists) masterChildren.push({ id: c.id, ...c.data() } as Invoice); }
        }
    }

    const group = ledgerId.replace(/_l\d+$/, "");
    const grouped = group !== ledgerId;
    const dailySnap = grouped ? await db.collection("dailyLedger").doc(dailyRowId(group)).get() : undefined;
    const groupRowCount = grouped ? (await Promise.all(LEDGER_COLS.map((c) => db.collection(c).where("__name__", ">=", group).where("__name__", "<", group + "\uf8ff").get()))).flatMap((s) => s.docs).filter((d) => d.get("deleted") !== true && d.get("type") !== "credit").length : 0;

    const plan = buildLedgerEditPlan({
        req: {
            ledgerId, reason, by,
            amount: amountRaw !== undefined ? Number(amountRaw) : undefined,
            mode: flag("mode") as never, reference: flag("reference"), note: flag("note"),
        },
        row, invoice, allRows, master, masterChildren, groupRowCount,
        dailyRow: dailySnap?.exists && dailySnap.get("deleted") !== true ? { id: dailySnap.id, amount: Number(dailySnap.get("amount")) } : undefined,
    });

    console.log(`Edit ${col}/${ledgerId} · unit ${row.unitNumber || "?"} · ${row.billingPeriod || ""}\nReason: ${reason}\n`);
    plan.summary.forEach((s) => console.log(`- ${s}`));
    plan.warnings.forEach((w) => console.log(`⚠️  ${w}`));
    if (plan.summary.length === 0) return;
    if (!COMMIT) { console.log("\n(DRY RUN — nothing written. Re-run with --commit after the user confirms.)"); return; }

    const batch = db.batch();
    batch.update(snap.ref, plan.ledgerPatch);
    if (plan.invoicePatch) batch.update(db.collection("invoices").doc(plan.invoicePatch.invoiceId), plan.invoicePatch.patch);
    if (plan.masterPatch) batch.update(db.collection("masterInvoices").doc(plan.masterPatch.masterInvoiceId), plan.masterPatch.patch);
    if (plan.dailyPatch) batch.update(db.collection("dailyLedger").doc(plan.dailyPatch.id), plan.dailyPatch.patch);
    await batch.commit();
    console.log("\n✅ Correction committed.");
}

async function main() {
    if (!["history", "add", "edit"].includes(command || "")) fail("Usage: recordPayment.ts <history|add|edit> [flags]; see the header of this file");
    if (!getApps().length) {
        initializeApp(process.env.FIRESTORE_EMULATOR_HOST ? { projectId: process.env.GCLOUD_PROJECT || "demo-test" } : { credential: applicationDefault() });
    }
    const db = getFirestore();
    if (command === "history") await history(db);
    else if (command === "add") await add(db);
    else await edit(db);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(3); });
