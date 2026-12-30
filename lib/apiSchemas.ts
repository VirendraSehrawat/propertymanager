/**
 * Request validation for API routes (C4). Every route parses its input with
 * one of these schemas and answers 400 `{ error, issues }` when it is invalid.
 */

import { NextResponse } from "next/server";
import { z } from "zod";

export const invoiceCreatedBody = z.object({
    invoiceId: z.string().trim().min(1, "invoiceId is required"),
});

export const paymentRecordedBody = z.object({
    invoiceId: z.string().trim().min(1, "invoiceId is required"),
    amount: z.number().finite().nonnegative().optional(),
    fully: z.boolean().optional(),
    mode: z.string().optional(),
    reference: z.string().optional(),
    ledgerId: z.string().optional(),
});

/** Telegram update: only the fields the webhook reads. */
export const telegramUpdate = z.object({
    update_id: z.number(),
    message: z
        .object({
            message_id: z.number(),
            from: z.object({ id: z.number(), username: z.string().optional(), first_name: z.string().optional() }).optional(),
            chat: z.object({ id: z.number(), type: z.string() }),
            text: z.string().optional(),
        })
        .optional(),
});

/** `?tolerance=` on the ledger audit: a finite non-negative number, default 1. */
export const auditQuery = z.object({
    tolerance: z.coerce.number().finite().nonnegative().default(1),
});

/** `?dryRun=` on payment reminders. */
export const reminderQuery = z.object({
    dryRun: z.enum(["1", "0"]).optional(),
});

/** Cloudinary upload form fields (the file itself is checked in the route). */
export const uploadFields = z.object({
    path: z.string().trim().min(1, "path must not be empty").max(500).default("uploads/file"),
});

export type ParseResult<T> = { data: T } | { response: NextResponse };

function fail(error: z.ZodError, what: string): { response: NextResponse } {
    const issues = error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    const first = issues[0];
    const detail = first ? `${first.path ? `${first.path}: ` : ""}${first.message}` : "invalid";
    return { response: NextResponse.json({ error: `invalid ${what}: ${detail}`, issues }, { status: 400 }) };
}

/** Parse a JSON request body against `schema`; 400 on bad JSON or shape. */
export async function parseJsonBody<S extends z.ZodType>(request: Request, schema: S): Promise<ParseResult<z.infer<S>>> {
    let raw: unknown;
    try {
        raw = await request.json();
    } catch {
        return { response: NextResponse.json({ error: "invalid json" }, { status: 400 }) };
    }
    const r = schema.safeParse(raw);
    return r.success ? { data: r.data } : fail(r.error, "body");
}

/** Parse plain key/value input (query string, form fields) against `schema`. */
export function parseParams<S extends z.ZodType>(input: Record<string, unknown>, schema: S, what = "query"): ParseResult<z.infer<S>> {
    const r = schema.safeParse(input);
    return r.success ? { data: r.data } : fail(r.error, what);
}
