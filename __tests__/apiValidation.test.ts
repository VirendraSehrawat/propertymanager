/**
 * C4: request validation on API routes. Bad bodies/params get a 400 with a
 * clear error before any Firestore read or side effect.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const get = vi.fn();
vi.mock("@/lib/serverAuth", () => ({
    getAdminApp: () => ({}),
    verifyAuthToken: async () => ({ uid: "u1", role: "admin" }),
}));
vi.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: () => ({
            doc: () => ({ get }),
            where: () => ({ get }),
            get,
        }),
    }),
}));
vi.mock("@/lib/telegram/messages", () => ({
    sendInvoiceCreated: vi.fn(async () => ({ ok: true })),
    sendPaymentReceived: vi.fn(async () => ({ ok: true })),
    sendPaymentPartial: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/telegram/recipients", () => ({
    getAdminChatId: () => undefined,
    resolveTenantChatIdByEmail: async () => undefined,
}));
const sendTelegramMessage = vi.fn(async () => ({ ok: true }));
vi.mock("@/lib/telegram/client", () => ({ sendTelegramMessage: (...a: unknown[]) => sendTelegramMessage(...(a as [])), esc: (s: string) => s }));

import { POST as invoiceCreated } from "@/app/api/notifications/invoice-created/route";
import { POST as paymentRecorded } from "@/app/api/notifications/payment-recorded/route";
import { POST as webhook } from "@/app/api/telegram/webhook/route";
import { GET as auditLedger } from "@/app/api/admin/audit-ledger/route";
import { POST as upload } from "@/app/api/uploads/cloudinary/route";
import { GET as reminders } from "@/app/api/notifications/payment-reminders/route";

const post = (body: unknown, raw = false) =>
    new Request("http://x/api", {
        method: "POST",
        headers: { authorization: "Bearer t" },
        body: raw ? (body as string) : JSON.stringify(body),
    });

beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
});

describe.each([
    ["invoice-created", invoiceCreated],
    ["payment-recorded", paymentRecorded],
])("%s body validation", (_n, handler) => {
    it("400 on malformed JSON", async () => {
        const res = await handler(post("{nope", true));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toBe("invalid json");
    });
    it.each([[{}], [{ invoiceId: "" }], [{ invoiceId: 42 }], [[]], [null]])("400 for %j", async (b) => {
        const res = await handler(post(b));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toMatch(/invalid body/);
        expect(get).not.toHaveBeenCalled();
    });
});

describe("payment-recorded field types", () => {
    it("400 when amount is not a number", async () => {
        const res = await paymentRecorded(post({ invoiceId: "i1", amount: "100" }));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toMatch(/amount/);
    });
    it("400 on a negative amount", async () => {
        expect((await paymentRecorded(post({ invoiceId: "i1", amount: -5 }))).status).toBe(400);
    });
    it("passes a valid body through to the invoice read (404 when missing)", async () => {
        get.mockResolvedValue({ exists: false });
        expect((await paymentRecorded(post({ invoiceId: "i1", amount: 100, fully: false }))).status).toBe(404);
    });
});

describe("telegram/webhook", () => {
    it("400 on a non-update payload", async () => {
        const res = await webhook(post({ hello: "world" }));
        expect(res.status).toBe(400);
        expect(sendTelegramMessage).not.toHaveBeenCalled();
    });
    it("ignores an update without text", async () => {
        const res = await webhook(post({ update_id: 1, message: { message_id: 1, chat: { id: 5, type: "private" } } }));
        expect(res.status).toBe(200);
        expect((await res.json()).ignored).toBe("no-text");
    });
    it("403 with a wrong secret, before parsing", async () => {
        process.env.TELEGRAM_WEBHOOK_SECRET = "s";
        expect((await webhook(post({}))).status).toBe(403);
    });
});

describe("query / form validation", () => {
    it("audit-ledger: 400 on a non-numeric tolerance", async () => {
        const res = await auditLedger(new Request("http://x/api?tolerance=abc", { headers: { authorization: "Bearer t" } }));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toMatch(/tolerance/);
    });
    it("audit-ledger: 400 on a negative tolerance", async () => {
        const res = await auditLedger(new Request("http://x/api?tolerance=-1", { headers: { authorization: "Bearer t" } }));
        expect(res.status).toBe(400);
    });
    it("payment-reminders: 400 on a bad dryRun", async () => {
        process.env.CRON_SECRET = "c";
        const res = await reminders(new Request("http://x/api?dryRun=yes", { headers: { authorization: "Bearer c" } }));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toMatch(/dryRun/);
    });
    it("cloudinary: 400 on a blank path field", async () => {
        process.env.CLOUDINARY_CLOUD_NAME = "c";
        process.env.CLOUDINARY_API_KEY = "k";
        process.env.CLOUDINARY_API_SECRET = "s";
        const fd = new FormData();
        fd.append("file", new File(["x"], "a.png", { type: "image/png" }));
        fd.append("path", "   ");
        const res = await upload(new Request("http://x/api", { method: "POST", headers: { authorization: "Bearer t" }, body: fd }));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toMatch(/path/);
    });
});
