import { describe, it, expect } from "vitest";
import type { Station, Trip } from "../../domain/types";
import { buildMapGraph } from "../../map/buildLayers";
import { frameGraph, national, ZOOM_RANGE } from "./mapView";
import { filterMapTrips, noFilters, filterOptions } from "./MapFilters";
import { describeSelection } from "./MapDetail";
import { buildMapSeries, nearbyRoutes, type PointDatum } from "./tripMapChart";

const stations: Station[] = [
  { id: "a", name: "上海虹桥", city: "上海", lng: 121, lat: 31 },
  { id: "b", name: "杭州东", city: "杭州", lng: 120, lat: 30 },
  { id: "c", name: "乌鲁木齐", city: "乌鲁木齐", lng: 87, lat: 44 },
];
const trip: Trip = {
  fromStationId: "a",
  toStationId: "b",
  id: "1",
  date: "2024-12-31",
  trainNo: "G2",
  category: "G",
  fingerprint: "1",
  source: "manual",
  tags: "度假，江南",
  journey: "元旦",
  departureTime: "23:10",
  arrivalTime: "00:20",
  ticketPrice: 60,
};
const reverse: Trip = {
  ...trip,
  id: "2",
  fromStationId: "b",
  toStationId: "a",
  date: "2025-01-02",
  ticketPrice: undefined,
};
const local = buildMapGraph([trip, reverse], stations, "station");
const view = {
  width: 840,
  height: 600,
  zoom: 1.15,
  project: ([x, y]: [number, number]) => [420 + (x - 104) * 14, 300 - (y - 36) * 14],
};

describe("地图视野", () => {
  it("近距离自动放大，短途缩放有上限，单点保持区域背景", () => {
    expect(frameGraph(local, view, "auto")).toEqual({ center: [120.5, 30.5], zoom: ZOOM_RANGE.max });
    const single = buildMapGraph([{ ...trip, toStationId: "a" }], stations, "station");
    expect(frameGraph(single, view, "auto")).toEqual({ center: [121, 31], zoom: 4 });
    expect(frameGraph(buildMapGraph([], stations, "city"), view, "fit")).toEqual(national);
  });
  it("长途保留全国背景，边缘地点按画布留白重新居中", () => {
    const wide = buildMapGraph([{ ...trip, toStationId: "c" }], stations, "station");
    expect(frameGraph(wide, view, "auto")).toEqual(national);
    const edge = buildMapGraph(
      [{ ...trip, toStationId: "c" }],
      stations.map((s) => (s.id === "c" ? { ...s, lat: 53 } : s)),
      "station",
    );
    expect(frameGraph(edge, view, "auto")?.center).toEqual([104, 42]);
  });
  it("选中视野内可读的长线不跳动，短线放大", () => {
    const wide = buildMapGraph([{ ...trip, toStationId: "c" }], stations, "station");
    expect(frameGraph(wide, view, "selection", { fromId: "a", toId: "c" })).toBeNull();
    expect(frameGraph(local, view, "selection", { fromId: "a", toId: "b" })!.zoom).toBeGreaterThan(8);
  });
  it("选中密集区域中的单个地点时拉开间距", () => {
    const camera = frameGraph(local, view, "selection", { fromId: "a" });
    expect(camera?.center).toEqual([121, 31]);
    expect(camera!.zoom).toBeGreaterThan(view.zoom);
  });
  it("区分正反弧线的命中区域，仅选中方向置顶高亮", () => {
    const zoomed = {
      ...view,
      project: ([x, y]: [number, number]) => [200 + (x - 120) * 400, 300 - (y - 30) * 200],
    };
    const series = buildMapSeries(
      [trip, reverse],
      stations,
      { granularity: "station", selection: { fromId: "a", toId: "b" }, labelViewport: zoomed },
      local,
    );
    const lines = (
      series[0] as {
        data: { fromId: string; lineStyle: { opacity: number; color: string; curveness: number } }[];
      }
    ).data;
    expect(lines[0].lineStyle.opacity).toBeLessThan(0.25);
    expect(lines[1]).toMatchObject({ fromId: "a", lineStyle: { opacity: 1, color: "#ffa560" } });
    const k = lines[1].lineStyle.curveness / 2;
    expect(nearbyRoutes(local, zoomed, 400 + 200 * k, 200 + 400 * k).map((l) => l.fromId)).toEqual(["a"]);
    expect(nearbyRoutes(local, zoomed, 400 - 200 * k, 200 - 400 * k).map((l) => l.fromId)).toEqual(["b"]);
    const points = (series[1] as { data: PointDatum[] }).data;
    expect(points.every((p) => p.label?.show)).toBe(true);
    expect(points[0].itemStyle?.color).not.toBe(points[1].itemStyle?.color);
  });
});

describe("筛选和详情", () => {
  it("频率按筛选后的单向站对计算，匹配到达城市和标签", () => {
    const rows = [trip, reverse, { ...trip, id: "3", date: "2025-01-01" }];
    const { cities } = filterOptions(rows, stations);
    const filters = {
      ...noFilters,
      frequency: "repeat",
      place: "city:杭州",
      category: "G",
      tag: "江南",
      journey: "元旦",
    };
    expect(filterMapTrips(rows, filters, cities).map((t) => t.id)).toEqual(["1", "3"]);
    expect(filterMapTrips(rows, { ...filters, year: "2025" }, cities)).toEqual([]);
    expect(filterMapTrips(rows, { ...filters, place: "station:a", frequency: "once" }, cities)).toEqual([
      reverse,
    ]);
  });
  it("跨年到达按到访日计，区分去回次数并保留票价覆盖数", () => {
    expect(describeSelection([trip, reverse], stations, "city", { fromId: "city:杭州" })).toMatchObject({
      first: "2025-01-01",
      last: "2025-01-02",
      priced: 1,
      total: 60,
      timed: 2,
      minutes: 140,
      links: [{ out: 1, incoming: 1, count: 2 }],
    });
  });
});
