import { describe, it, expect } from "vitest";
import { compareUnitNames } from "../lib/unitSort";

const sorted = (names: string[]) => [...names].sort(compareUnitNames);

describe("compareUnitNames", () => {
    it("groups by first word, then orders by the number", () => {
        expect(sorted(["SB 1", "SA 203", "SA 9", "SA 10", "SB 12", "SB 2"]))
            .toEqual(["SA 9", "SA 10", "SA 203", "SB 1", "SB 2", "SB 12"]);
    });
    it("is case-insensitive and tolerates extra spaces and suffixes", () => {
        expect(sorted(["sa  20B", "SA 20A", "Sa 3"])).toEqual(["Sa 3", "SA 20A", "sa  20B"]);
    });
    it("puts bare numbers first and handles missing names", () => {
        expect(sorted(["SA 1", "203", "12", ""])).toEqual(["", "12", "203", "SA 1"]);
        expect(compareUnitNames(undefined, "SA 1")).toBeLessThan(0);
    });
});
