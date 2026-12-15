import type { Trip, Station } from "../domain/types";
import { arrivalDayOffset } from "../domain/duration";
import { compareTripsRecentFirst } from "../domain/sortTrips";
import { monthCounts } from "./analyze";
import { routeCounts } from "./summarize";

export function recap(trips: Trip[], stations: Station[], all: Trip[], year: string) {
  const sorted = [...trips].sort(compareTripsRecentFirst);
  const names = new Map(stations.map((s) => [s.id, s.name]));
  function label(t: Trip) {
    return (
      t.date.slice(5) +
      "　" +
      t.trainNo +
      "　" +
      (names.get(t.fromStationId) ?? t.fromStationId) +
      " → " +
      (names.get(t.toStationId) ?? t.toStationId)
    );
  }
  const months = monthCounts(trips);
  const max = Math.max(...months.map((m) => m.count));
  const busiest = months
    .filter((m) => m.count === max)
    .map((m) => m.label)
    .join("、");
  const route = routeCounts(trips, stations)[0];
  const previous = all.filter((t) => t.date.startsWith(String(Number(year) - 1))).length;
  const delta = trips.length - previous;
  const nights = trips.filter((t) => arrivalDayOffset(t) > 0).length;
  return {
    first: sorted.length ? label(sorted[sorted.length - 1]) : "—",
    last: sorted.length ? label(sorted[0]) : "—",
    change: !previous
      ? "上年无出行记录"
      : delta === 0
        ? "与上年持平"
        : "比上年" + (delta > 0 ? "多" : "少") + Math.abs(delta) + " 程",
    busiest: max ? busiest + " · " + max + " 程" : "—",
    nights,
    route: route ? route.fromName + " → " + route.toName + " · " + route.tripCount + " 程" : "—",
  };
}
