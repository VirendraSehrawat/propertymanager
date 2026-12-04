import { describe, it, expect } from "vitest";
import { formerTenants, formerTenantEditUpdates } from "@/lib/formerTenants";

const h = (o: object) => ({ tenantName: "", tenantEmail: "", tenantPhone: "", moveInDate: "", moveOutDate: "", securityDeposit: 0, ...o });

describe("formerTenants", () => {
    it("merges repeat stays by email, newest first, and skips current occupants", () => {
        const units = [
            { unitNumber: "SA 1", status: "vacant", tenantHistory: [
                h({ tenantName: "Asha", tenantEmail: "a@x.com", tenantPhone: "111", moveOutDate: "2026-01-10" }),
                h({ tenantName: "Ben", tenantEmail: "b@x.com", moveOutDate: "2026-03-01" }),
            ] },
            { unitNumber: "SA 2", status: "vacant", tenantHistory: [
                h({ tenantName: "Asha K", tenantEmail: "A@x.com", moveOutDate: "2026-06-01", securityDeposit: 5000 }),
            ] },
            { unitNumber: "SA 3", status: "occupied", tenantEmail: "b@x.com", tenantHistory: [] },
        ];
        const r = formerTenants(units);
        expect(r).toHaveLength(1);
        expect(r[0]).toMatchObject({ name: "Asha K", lastUnitNumber: "SA 2", stays: 2, lastDeposit: 5000, phone: "111" });
    });
});

describe("formerTenantEditUpdates", () => {
    it("rewrites only that person's history entries across units", () => {
        const units = [
            { id: "u1", tenantHistory: [h({ tenantName: "Asha", tenantEmail: "a@x.com" }), h({ tenantName: "Ben", tenantEmail: "b@x.com" })] },
            { id: "u2", tenantHistory: [h({ tenantName: "Asha", tenantEmail: "a@x.com" })] },
            { id: "u3", tenantHistory: [h({ tenantEmail: "c@x.com" })] },
        ];
        const r = formerTenantEditUpdates(units, "a@x.com", { name: " Asha K ", phone: "999", email: "New@X.com" });
        expect(r.map(x => x.unitId)).toEqual(["u1", "u2"]);
        expect(r[0].tenantHistory[0]).toMatchObject({ tenantName: "Asha K", tenantPhone: "999", tenantEmail: "new@x.com" });
        expect(r[0].tenantHistory[1]).toMatchObject({ tenantName: "Ben" });
    });
});
