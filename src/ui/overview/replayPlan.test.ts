import { describe, expect, it } from "vitest";
import type { Trip, Station } from "../../domain/types";
import {
  replayRange,
  replayRows,
  replayPlan,
  replayFrame,
  replaySeconds,
  type ReplayOptions,
} from "./replayPlan";

const stations: Station[] = [
  { id: "a", city: "上海", name: "上海虹桥", lng: 121, lat: 31 },
  { id: "b", name: "杭州东", city: "杭州", lng: 120, lat: 30 },
  { id: "c", name: "上海南", city: "上海", lng: 121.5, lat: 31.2 },
];
const trip: Trip = {
  id: "1",
  date: "2025-12-31",
  fromStationId: "a",
  toStationId: "b",
  trainNo: "G1",
  category: "G",
  fingerprint: "1",
  source: "manual",
  ticketPrice: 68,
  notes: "私人备注",
};
const options: ReplayOptions = { dates: false, granularity: "city", duration: 0 };

describe("视频时间范围", () => {
  it("uses rolling calendar dates including today and handles leap day", () => {
    expect(replayRange("recent", "", "", "2026-12-16")).toEqual({ start: "2025-12-17", end: "2026-12-16" });
    expect(replayRange("recent", "", "", "2024-02-29").start).toBe("2023-03-01");
    expect(replayRange("month", "", "", "2024-03-01").start).toBe("2024-02-01");
    expect(replayRange("2025", "", "")).toEqual({ start: "2025-01-01", end: "2025-12-31" });
    expect(replayRange("all", "2026-02-01", "")).toEqual({ start: "", end: "" });
  });
  it("includes both boundaries with untimed trips last and leaves source intact", () => {
    const rows = [
      trip,
      { ...trip, departureTime: "14:30" },
      { ...trip, departureTime: "8:00" },
      { ...trip, date: "2026-01-01" },
      { ...trip, date: "2026-01-02" },
    ];
    expect(replayRows(rows, replayRange("custom", "2025-12-31", "2026-01-01"))).toEqual([
      rows[2],
      rows[1],
      rows[0],
      rows[3],
    ]);
    expect(rows[0]).toBe(trip);
  });
});
describe("视频分镜", () => {
  it("shows only month and city by default and honors date and station opt-ins", () => {
    const plan = replayPlan([trip], stations, options);
    expect(plan.steps[0]).toMatchObject({
      title: "上海 → 杭州",
      period: "2025.12",
      trips: 1,
      cities: 2,
      days: 1,
    });
    expect(
      replayPlan([trip], stations, { ...options, dates: true, granularity: "station" }).steps[0],
    ).toMatchObject({ title: "上海虹桥 → 杭州东", period: "2025.12.31" });
    expect(plan.seconds).toBe(6);
    expect(replayFrame(plan, 0)).toMatchObject({ travel: 0, finished: false });
    expect(replayFrame(plan, 4)).toMatchObject({ travel: 1, finished: true });
  });
  it("includes same-city trips and counts incomplete trips without leaking unknown station ids", () => {
    const plan = replayPlan(
      [
        { ...trip, toStationId: "c" },
        { ...trip, toStationId: "unresolved" },
      ],
      stations,
      options,
    );
    expect(plan.steps[0].title).toBe("上海 · 同城");
    expect(plan.steps[1].title).toBe("上海 → 未知地点");
    expect(plan.graph.unplotted).toBe(1);
    expect(plan.graph.internal).toBe(1);
  });
  it("groups large archives without losing trips or double counting cities", () => {
    const rows = Array.from({ length: 4201 }, (_, i) => ({ ...trip, id: String(i) }));
    const plan = replayPlan(rows, stations, { ...options, duration: 15 });
    expect(plan.steps.flatMap((s) => s.legs)).toHaveLength(rows.length);
    expect(plan.steps.length).toBeLessThan(16);
    expect(plan.steps[plan.steps.length - 1]).toMatchObject({ trips: 4201, cities: 2, days: 1 });
    expect(replayFrame(plan, 15)).toMatchObject({ index: plan.steps.length - 1, finished: true });
    expect(replaySeconds(4201, 0)).toBe(45);
  });
});
