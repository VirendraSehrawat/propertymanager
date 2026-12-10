import { describe, it, expect } from "vitest";
import { auditImageAgainstRecord, compareField, formatReport, parseDate, parseMonth, parseNumber } from "@/lib/imageAudit";

describe("normalisers", () => {
    it("parses rupee amounts", () => {
        expect(parseNumber("₹ 12,500.50")).toBe(12500.5);
        expect(parseNumber("Rs. 800")).toBe(800);
        expect(parseNumber("abc")).toBeNull();
    });
    it("parses dates day-first", () => {
        expect(parseDate("08/09/2026")).toBe("2026-09-08");
        expect(parseDate("8 Sep 2026")).toBe("2026-09-08");
        expect(parseDate("2026-09-08T10:00:00Z")).toBe("2026-09-08");
    });
    it("parses months", () => {
        expect(parseMonth("September 2026")).toBe("2026-09");
        expect(parseMonth("08/09/2026")).toBe("2026-09");
    });
});

describe("compareField", () => {
    it("flags numeric mismatch with delta", () => {
        const d = compareField({ key: "currentReading", kind: "number" }, "1250", 1205);
        expect(d.status).toBe("mismatch");
        expect(d.delta).toBe(45);
    });
    it("allows sub-rupee money rounding", () => {
        expect(compareField({ key: "amount", kind: "money" }, "₹1,000", 1000.4).status).toBe("match");
        expect(compareField({ key: "amount", kind: "money" }, "₹1,001", 1000).status).toBe("mismatch");
    });
    it("treats close text as similar, distinct text as mismatch", () => {
        expect(compareField({ key: "vendor", kind: "text" }, "Sharma Hardware Store", "Sharma Hardware").status).toBe("similar");
        expect(compareField({ key: "vendor", kind: "text" }, "Gupta Paints", "Sharma Hardware").status).toBe("mismatch");
    });
    it("distinguishes unreadable, missing-in-record and missing-in-image", () => {
        const spec = { key: "transactionId", kind: "text" as const };
        expect(compareField(spec, null, "T123").status).toBe("unreadable");
        expect(compareField(spec, "T123", undefined).status).toBe("missing-in-record");
        expect(compareField(spec, undefined, "T123").status).toBe("missing-in-image");
    });
    it("downgrades low-confidence matches to review", () => {
        const d = compareField({ key: "currentReading", kind: "number" }, { value: 1205, confidence: 0.4 }, 1205);
        expect(d.status).toBe("low-confidence");
    });
});

describe("auditImageAgainstRecord", () => {
    const record = { unitNumber: "204", previousReading: 1100, currentReading: 1205, electricityConsumed: 105 };

    it("passes when everything matches", () => {
        const r = auditImageAgainstRecord("meter", { currentReading: 1205, previousReading: "1,100" }, record);
        expect(r.verdict).toBe("pass");
    });
    it("fails and highlights differences, ignoring fields not in the image", () => {
        const r = auditImageAgainstRecord("meter", { currentReading: 1250 }, record);
        expect(r.verdict).toBe("fail");
        expect(r.diffs).toHaveLength(1);
        const md = formatReport(r);
        expect(md).toContain("**1250**");
        expect(md).toContain("**1205**");
        expect(md).toContain("image +45 vs database");
    });
});
