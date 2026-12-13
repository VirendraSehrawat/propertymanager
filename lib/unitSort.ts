/**
 * Unit-name ordering for names like "SA 203": group by the first word, then sort
 * by the number after it. "SA 9" < "SA 10" < "SB 1". A bare number ("203") has an
 * empty group and sorts before named groups.
 */
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

function splitUnitName(name: string | undefined | null): { group: string; rest: string } {
    const t = String(name ?? "").trim();
    const m = /^(\S+)\s+(.+)$/.exec(t);
    if (m) return { group: m[1], rest: m[2] };
    return /^\d/.test(t) ? { group: "", rest: t } : { group: t, rest: "" };
}

export function compareUnitNames(a: string | undefined | null, b: string | undefined | null): number {
    const x = splitUnitName(a);
    const y = splitUnitName(b);
    return collator.compare(x.group, y.group) || collator.compare(x.rest, y.rest);
}
