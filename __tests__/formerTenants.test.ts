import { describe, it, expect } from "vitest";
import { formerTenants } from "@/lib/formerTenants";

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
