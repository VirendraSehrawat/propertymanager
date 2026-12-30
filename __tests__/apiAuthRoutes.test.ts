/**
 * Auth tests for the notification + Telegram link-code routes (PB-01, PB-02):
 * 401 without a valid ID token, 403 for the wrong role, and link-code using
 * the verified token's email (never the body) with no stub users for non-staff.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

let verified: { uid: string; email?: string; role?: string } | null = null;
let userDocRole: string | undefined;
vi.mock("@/lib/serverAuth", () => ({
    getAdminApp: () => ({}),
    verifyAuthToken: async () => verified,
}));
vi.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: () => ({
            doc: () => ({
                get: async () => ({ exists: userDocRole !== undefined, get: () => userDocRole }),
            }),
        }),
    }),
}));

const getDoc = vi.fn();
const getDocs = vi.fn();
const addDoc = vi.fn(async () => ({ id: "new-user" }));
const updateDoc = vi.fn(async () => undefined);
const where = vi.fn((...a: unknown[]) => a);
vi.mock("firebase/firestore", () => ({
    doc: (...a: unknown[]) => a,
    getDoc: (...a: unknown[]) => getDoc(...a),
    collection: (...a: unknown[]) => a,
    query: (...a: unknown[]) => a,
    where: (...a: unknown[]) => where(...a),
    getDocs: (...a: unknown[]) => getDocs(...a),
    addDoc: (...a: unknown[]) => addDoc(...(a as [])),
    updateDoc: (...a: unknown[]) => updateDoc(...(a as [])),
}));
vi.mock("@/lib/firebase", () => ({ db: {} }));
vi.mock("@/lib/telegram/messages", () => ({
    sendInvoiceCreated: vi.fn(async () => ({ ok: true })),
    sendPaymentReceived: vi.fn(async () => ({ ok: true })),
    sendPaymentPartial: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/telegram/recipients", () => ({
    getAdminChatId: () => undefined,
    resolveTenantChatIdByEmail: async () => undefined,
    generateLinkCode: () => "CODE123",
    getBotUsername: () => "bot",
}));

import { POST as invoiceCreated } from "@/app/api/notifications/invoice-created/route";
import { POST as paymentRecorded } from "@/app/api/notifications/payment-recorded/route";
import { POST as linkCode } from "@/app/api/telegram/link-code/route";

const req = (body: unknown) =>
    new Request("http://x/api", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify(body) });

beforeEach(() => {
    verified = null;
    userDocRole = undefined;
    vi.clearAllMocks();
    getDoc.mockResolvedValue({ exists: () => true, data: () => ({ totalAmount: 100 }) });
});

describe.each([
    ["invoice-created", invoiceCreated],
    ["payment-recorded", paymentRecorded],
])("%s auth", (_name, handler) => {
    it("401 without a valid token", async () => {
        const res = await handler(req({ invoiceId: "i1" }));
        expect(res.status).toBe(401);
        expect(getDoc).not.toHaveBeenCalled();
    });

    it("403 for a tenant", async () => {
        verified = { uid: "u1", email: "t@x.com", role: "tenant" };
        const res = await handler(req({ invoiceId: "i1" }));
        expect(res.status).toBe(403);
        expect(getDoc).not.toHaveBeenCalled();
    });

    it("403 when the role is unknown", async () => {
        verified = { uid: "u1" };
        expect((await handler(req({ invoiceId: "i1" }))).status).toBe(403);
    });

    it("200 for an employee (role from users doc)", async () => {
        verified = { uid: "u1" };
        userDocRole = "employee";
        expect((await handler(req({ invoiceId: "i1" }))).status).toBe(200);
    });

    it("200 for an admin claim", async () => {
        verified = { uid: "u1", role: "admin" };
        expect((await handler(req({ invoiceId: "i1" }))).status).toBe(200);
    });
});

describe("telegram/link-code auth", () => {
    beforeEach(() => {
        process.env.TELEGRAM_BOT_USERNAME = "bot";
    });

    it("401 without a valid token", async () => {
        expect((await linkCode(req({ email: "a@x.com" }))).status).toBe(401);
        expect(getDocs).not.toHaveBeenCalled();
    });

    it("403 when the caller has no known role", async () => {
        verified = { uid: "u1", email: "a@x.com" };
        expect((await linkCode(req({}))).status).toBe(403);
    });

    it("uses the token email and ignores the body email", async () => {
        verified = { uid: "u1", email: "Me@X.com", role: "tenant" };
        getDocs.mockResolvedValue({
            empty: false,
            docs: [{ id: "d1", data: () => ({}) }],
        });
        const res = await linkCode(req({ email: "victim@x.com" }));
        expect(res.status).toBe(200);
        expect(where).toHaveBeenCalledWith("email", "==", "me@x.com");
        expect(updateDoc).toHaveBeenCalled();
    });

    it("does not create a stub user for a tenant", async () => {
        verified = { uid: "u1", email: "me@x.com", role: "tenant" };
        getDocs.mockResolvedValue({ empty: true, docs: [] });
        const res = await linkCode(req({}));
        expect(res.status).toBe(404);
        expect(addDoc).not.toHaveBeenCalled();
    });

    it("creates a stub user only for staff", async () => {
        verified = { uid: "u1", email: "me@x.com", role: "employee" };
        getDocs.mockResolvedValue({ empty: true, docs: [] });
        const res = await linkCode(req({}));
        expect(res.status).toBe(200);
        expect(addDoc).toHaveBeenCalledTimes(1);
    });
});
