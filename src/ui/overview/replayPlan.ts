import { addCalendarDays } from "../../domain/dateLabel";
import { cityOfStation } from "../../domain/city";
import { localMinute } from "../../domain/status";
import type { Trip, Station } from "../../domain/types";
import { buildMapGraph, type MapGranularity } from "../../map/buildLayers";

export type ReplayOptions = { dates: boolean; duration: number; granularity: MapGranularity };

export function replayRange(period: string, start: string, end: string, today = localMinute().slice(0, 10)) {
  const year = Number(today.slice(0, 4));
  if (period === "recent") {
    const last = today.slice(5) === "02-29" ? "02-28" : today.slice(5);
    return { start: addCalendarDays(year - 1 + "-" + last, 1), end: today };
  }
  if (period === "month") return { start: addCalendarDays(today, -29), end: today };
  if (period === "custom") return { start, end };
  if (period === "all") return { start: "", end: "" };
  return { start: period + "-01-01", end: period + "-12-31" };
}

export function replayRows(trips: Trip[], range: { start: string; end: string }) {
  return trips
    .filter((t) => (!range.start || range.start <= t.date) && (!range.end || t.date <= range.end))
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.departureTime?.padStart(5, "0") ?? "24:00").localeCompare(
          b.departureTime?.padStart(5, "0") ?? "24:00",
        ),
    );
}

export function replaySeconds(n: number, duration: number) {
  return duration || Math.max(6, Math.min(45, Math.ceil(n * 1.6 + 3)));
}

// 长档案按时间顺序分批同时绘制，保留每一程和每个方向的累计次数。
export function replayPlan(rows: Trip[], stations: Station[], options: ReplayOptions) {
  if (!rows.length) throw new Error("这段时间没有已出行记录");
  const graph = buildMapGraph(rows, stations, options.granularity);
  const lookup = new Map(stations.map((s) => [s.id, s]));
  const days = new Set<string>(),
    cities = new Set<string>();
  const seconds = replaySeconds(rows.length, options.duration);
  const count = Math.min(rows.length, Math.floor((seconds - 2.5) / 0.85));
  const date = (s: string) => s.slice(0, options.dates ? 10 : 7).replace(/-/g, ".");
  function period(first: string, last: string) {
    return date(first) === date(last) ? date(first) : date(first) + " – " + date(last);
  }
  function visit(id: string) {
    const station = lookup.get(id);
    const city = station ? cityOfStation(station) : "";
    if (city) cities.add(city);
    const node = graph.nodes.get(options.granularity === "city" && station ? "city:" + city : id)!;
    return { node, name: station ? node.name : "未知地点" };
  }
  const steps = Array.from({ length: count }, (_, i) => {
    const start = Math.floor((i * rows.length) / count),
      end = Math.floor(((i + 1) * rows.length) / count);
    const legs = rows.slice(start, end).map((t) => {
      days.add(t.date);
      const from = visit(t.fromStationId),
        to = visit(t.toStationId);
      return {
        from: from.node,
        to: to.node,
        title: from.node === to.node ? from.name + " · 同城" : from.name + " → " + to.name,
      };
    });
    return {
      legs,
      title: legs.length === 1 ? legs[0].title : legs[0].title + " 等 " + legs.length + " 程",
      period: period(rows[start].date, rows[end - 1].date),
      trips: end,
      cities: cities.size,
      days: days.size,
    };
  });
  return { graph, seconds, steps, period: period(rows[0].date, rows[rows.length - 1].date) };
}
export type ReplayPlan = ReturnType<typeof replayPlan>;

export function replayFrame(plan: ReplayPlan, t: number) {
  const progress = Math.max(0, Math.min(1, (t - 0.5) / (plan.seconds - 2.5)));
  const index = Math.min(plan.steps.length - 1, Math.floor(progress * plan.steps.length));
  const phase = progress * plan.steps.length - index;
  const movement = Math.min(1, phase / 0.86);
  return { progress, index, phase, travel: movement * movement * (3 - 2 * movement), finished: progress === 1 };
}
