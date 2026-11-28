// @vitest-environment jsdom
/** §3.8: a lease ending on Home → Today opens the move-out checklist for that unit. */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Unit } from "@/types";
import type { TodayList } from "@/lib/todayList";

vi.mock("@/lib/firebase", () => ({ db: {}, auth: {} }));
vi.mock("firebase/firestore", () => ({ addDoc: vi.fn(), collection: vi.fn() }));

import { TodayCard } from "@/components/employee/TodayCard";
import { ChecklistTab } from "@/components/employee/ChecklistTab";

const unit = (id: string, unitNumber: string, extra: Partial<Unit> = {}): Unit =>
    ({ id, buildingId: "b1", unitNumber, baseRent: 5000, status: "occupied", tenantEmail: `${id}@x.com`, ...extra }) as Unit;

describe("TodayCard lease-end row", () => {
    const today = {
        count: 1, promisedLater: 0, general: [],
        groups: [{ buildingId: "b1", buildingName: "Block A", items: [
            { kind: "leaseEnd", key: "lease:u2", unitId: "u2", unitNumber: "102", tenantName: "Asha", leaseEnd: "2026-12-01", daysLeft: 3 },
        ] }],
    } as unknown as TodayList;

    it("opens the move-out checklist for that unit", async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        const onNavigate = vi.fn();
        render(<TodayCard today={today} onNavigate={onNavigate} onOpenMoveOutChecklist={onOpen} />);
        await user.click(screen.getByRole("button", { name: /102[\s\S]*Move-out checklist/ }));
        expect(onOpen).toHaveBeenCalledWith("u2");
        expect(onNavigate).not.toHaveBeenCalled();
    });

    it("falls back to the Checklist tab when no handler is given", async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        render(<TodayCard today={today} onNavigate={onNavigate} />);
        await user.click(screen.getByRole("button", { name: /Move-out checklist/ }));
        expect(onNavigate).toHaveBeenCalledWith("checklist");
    });
});

describe("ChecklistTab prefill", () => {
    const units = [unit("u1", "101"), unit("u2", "102")];
    const props = { allUnits: units, occupiedUnits: units, buildings: [{ id: "b1", name: "Block A" }] as never, allChecklists: [], userEmail: "e@x.com" };

    it("starts as a move-out checklist for the given unit and tells the parent once", () => {
        const consumed = vi.fn();
        render(<ChecklistTab {...props} initialUnitId="u2" onInitialConsumed={consumed} />);
        expect((screen.getAllByRole("combobox")[0] as HTMLSelectElement).value).toBe("u2");
        expect(screen.getByRole("button", { name: "📦 Move-Out" }).className).toMatch(/bg-red-600/);
        expect(consumed).toHaveBeenCalledTimes(1);
    });

    it("starts blank as a move-in checklist without a unit (or with an unknown one)", () => {
        render(<ChecklistTab {...props} initialUnitId="gone" />);
        expect((screen.getAllByRole("combobox")[0] as HTMLSelectElement).value).toBe("");
        expect(screen.getByRole("button", { name: "🏠 Move-In" }).className).toMatch(/bg-green-600/);
    });
});
