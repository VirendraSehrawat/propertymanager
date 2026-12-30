import { NextResponse } from "next/server";
import { getFirestore } from "firebase-admin/firestore";
import { getAdminApp, verifyAuthToken, type VerifiedUser } from "@/lib/serverAuth";

export type AppRole = "admin" | "employee" | "tenant";
export const STAFF_ROLES: readonly AppRole[] = ["admin", "employee"];

export interface AuthedUser extends VerifiedUser {
    /** Role resolved from the custom claim, falling back to `users/<uid>.role`. */
    role?: string;
}

/** Resolve the caller's role: custom claim first, then the Firestore users doc. */
async function resolveRole(user: VerifiedUser): Promise<string | undefined> {
    if (user.role) return user.role;
    try {
        const snap = await getFirestore(getAdminApp()).collection("users").doc(user.uid).get();
        const role = snap.exists ? snap.get("role") : undefined;
        return typeof role === "string" ? role : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Verifies the ID token (401 if missing/invalid) and that the caller's role is
 * one of `allowed` (403 otherwise). Returns the user, or a ready-made response.
 */
export async function requireRole(
    request: Request,
    allowed: readonly AppRole[],
): Promise<{ user: AuthedUser } | { response: NextResponse }> {
    const verified = await verifyAuthToken(request);
    if (!verified) {
        return { response: NextResponse.json({ error: "unauthenticated" }, { status: 401 }) };
    }
    const role = await resolveRole(verified);
    if (!role || !(allowed as readonly string[]).includes(role)) {
        return { response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
    }
    return { user: { ...verified, role } };
}
