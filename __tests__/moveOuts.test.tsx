// @vitest-environment jsdom
/** §3.8: notice given / lease ending → Today (7 days) and Coming up (30 days); ready-to-let after vacating. */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { moveOutWhen, noticePatch, upcomingMoveOuts } from "@/lib/moveOuts";
import { buildTodayList } from "@/lib/todayList";
import { buildVacatePlan } from "@/lib/vacateInvoice";
import { buildTransferPlan } from "@/lib/transfer";
import { ComingUpCard } from "@/components/employee/ComingUpCard";
import { UnitsTab, isReadyToLet } from "@/components/employee/UnitsTab";
import type { Unit } from "@/types";

const NOW = new Date(2026, 10, 28, 10, 0); // 28 Nov 2026, local
const unit = (id: string, extra: Partial<Unit> = {}): Unit =>
    ({ id, buildingId: "b1", unitNumber: id.toUpperCase(), baseRent: 5000, status: "occupied", tenantName: `T-${id}`, tenantEmail: `${id}@x.com`, ...extra }) as Unit;

describe("upcomingMoveOuts", () => {
    it("lists notice and lease dates within the window, soonest first, notice winning over the lease", () => {
        const list = upcomingMoveOuts([
            unit("a", { leaseEnd: "2026-12-20" }),
            unit("b", { leaseEnd: "2027-03-01", plannedMoveOut: "2026-12-02" }), // notice beats the far lease end
            unit("c", { leaseEnd: "2027-01-15" }), // beyond 30 days
            unit("d", { leaseEnd: "2026-11-25" }), // already passed, still occupied
            unit("e", { status: "vacant", leaseEnd: "2026-12-01" }),
        ], NOW);
        expect(list.map(m => [m.unitId, m.source, m.daysLeft])).toEqual([["d", "lease", -3], ["b", "notice", 4], ["a", "lease", 22]]);
        expect(list[1].date).toBe("2026-12-02");
    });

    it("reads plain dates as local days (no UTC shift)", () => {
        expect(upcomingMoveOuts([unit("a", { plannedMoveOut: "2026-11-28" })], NOW)[0].daysLeft).toBe(0);
    });

    it("describes the timing", () => {
        expect(moveOutWhen({ daysLeft: 3, source: "notice" })).toBe("leaves in 3d");
        expect(moveOutWhen({ daysLeft: 0, source: "lease" })).toBe("lease ends today");
        expect(moveOutWhen({ daysLeft: -2, source: "lease" })).toBe("lease ended 2d ago");
    });
});

describe("noticePatch", () => {
    it("records the date with who and when, or clears it", () => {
        expect(noticePatch("2026-12-15", { moveInDate: "2026-01-01" }, "e@x.com", "now")).toEqual({ set: { plannedMoveOut: "2026-12-15", noticeRecordedAt: "now", noticeRecordedBy: "e@x.com" } });
        expect(noticePatch("", {}, "e@x.com", "now")).toEqual({ clear: true });
    });
    it("refuses junk and dates before move-in", () => {
        expect(noticePatch("15/12/2026", {}, "e", "n")).toHaveProperty("error");
        expect(noticePatch("2025-12-15", { moveInDate: "2026-01-01T00:00:00.000Z" }, "e", "n")).toHaveProperty("error");
    });
});

describe("Today list uses notices too", () => {
    it("shows a notice move-out within 7 days, marked as notice", () => {
        const list = buildTodayList({ units: [unit("a", { plannedMoveOut: "2026-12-01" }), unit("b", { plannedMoveOut: "2026-12-20" })], invoices: [], activeTickets: [], buildingNames: { b1: "Block A" }, now: NOW });
        const items = list.groups.flatMap(g => g.items);
        expect(items).toEqual([expect.objectContaining({ kind: "leaseEnd", unitId: "a", source: "notice", leaseEnd: "2026-12-01", daysLeft: 3 })]);
    });
});

describe("vacate / transfer clear the notice", () => {
    it("vacating clears the notice and marks the unit not ready yet", () => {
        expect(buildVacatePlan({ tenantName: "A" }, "x").unitUpdate).toMatchObject({ plannedMoveOut: "", noticeRecordedAt: "", readyForLet: false });
    });
    it("a transfer doesn't carry the notice to the new room", () => {
        const plan = buildTransferPlan({ source: unit("a", { plannedMoveOut: "2026-12-01" }), destUnitId: "b", destUnitNumber: "B", transferDate: "2026-11-28", now: "2026-11-28T10:00:00Z", coTenantsStay: false });
        expect(plan.sourceUpdate).toMatchObject({ plannedMoveOut: "", readyForLet: false });
        expect(plan.destUpdate).toMatchObject({ plannedMoveOut: "" });
    });
});

describe("ComingUpCard", () => {
    it("lists move-outs with checklist and profile actions", async () => {
        const user = userEvent.setup();
        const onChecklist = vi.fn();
        const onProfile = vi.fn();
        const moveOuts = upcomingMoveOuts([unit("a", { plannedMoveOut: "2026-12-02" }), unit("b", { leaseEnd: "2026-12-20" })], NOW);
        render(<ComingUpCard moveOuts={moveOuts} buildingNames={{ b1: "Block A" }} onOpenMoveOutChecklist={onChecklist} onOpenProfile={onProfile} />);
        expect(screen.getByText("🗓 Coming up (30 days)")).toBeInTheDocument();
        expect(screen.getByText("leaves in 4d")).toBeInTheDocument();
        expect(screen.getByText("lease ends in 22d")).toBeInTheDocument();
        await user.click(screen.getAllByRole("button", { name: "📋 Move-out checklist" })[0]);
        expect(onChecklist).toHaveBeenCalledWith("a");
        await user.click(screen.getAllByRole("button", { name: "👤 Profile" })[1]);
        expect(onProfile).toHaveBeenCalledWith("b");
    });

    it("renders nothing when nothing is coming up", () => {
        const { container } = render(<ComingUpCard moveOuts={[]} />);
        expect(container).toBeEmptyDOMElement();
    });
});

describe("Ready for the next tenant", () => {
    it("treats older vacant units (no flag) as ready and vacated ones as not", () => {
        expect(isReadyToLet({ status: "vacant" })).toBe(true);
        expect(isReadyToLet({ status: "vacant", readyForLet: false })).toBe(false);
        expect(isReadyToLet({ status: "occupied" })).toBe(false);
    });

    it("shows Getting ready with a Mark ready button on vacated units", async () => {
        const user = userEvent.setup();
        const onMarkReady = vi.fn();
        const units = [unit("a", { status: "vacant", readyForLet: false }), unit("b", { status: "vacant" })];
        const noop = () => {};
        render(<UnitsTab allUnits={units} buildings={[{ id: "b1", name: "Block A" }] as never} unitSearch="" setUnitSearch={noop}
            expandedBuildings={["b1"]} setExpandedBuildings={noop} onEditUnit={noop} onAssignUnit={noop} onRemoveTenant={noop}
            onTransferUnit={noop} onUploadDoc={noop} onAddCoTenant={noop} onRemoveCoTenant={noop} onMarkReady={onMarkReady} />);
        expect(screen.getByText(/2 vacant \(1 ready\)/)).toBeInTheDocument();
        expect(screen.getByText("🧹 Getting ready")).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "✓ Mark ready for next tenant" }));
        expect(onMarkReady).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
    });
});
