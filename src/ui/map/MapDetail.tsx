import { useMemo } from "react";
import type { Trip, Station } from "../../domain/types";
import { compareTripsRecentFirst } from "../../domain/sortTrips";
import { arrivalDayOffset, formatDuration, tripDurationMin } from "../../domain/duration";
import { formatTicketPrice } from "../../domain/price";
import { addCalendarDays } from "../../domain/dateLabel";
import { cityOfStation } from "../../domain/city";
import type { MapGraph, MapGranularity, TripLine } from "../../map/buildLayers";
import type { TripScope } from "../trips/TripsPage";
import type { Selection } from "./mapView";

export function describeSelection(
  trips: Trip[],
  stations: Station[],
  granularity: MapGranularity,
  selection: Selection,
) {
  const lookup = new Map(stations.map((s) => [s.id, s]));
  function node(id: string) {
    const station = lookup.get(id);
    return granularity === "city" && station ? "city:" + cityOfStation(station) : id;
  }
  const related: Trip[] = [];
  const neighbors = new Map<string, { out: number; incoming: number }>();
  const trains = new Map<string, number>();
  let first = "",
    last = "",
    total = 0,
    priced = 0,
    minutes = 0,
    timed = 0;
  function visit(date: string) {
    if (!first || date < first) first = date;
    if (!last || date > last) last = date;
  }
  for (const t of trips) {
    const from = node(t.fromStationId),
      to = node(t.toStationId);
    const departure = from === selection.fromId,
      arrival = to === selection.fromId;
    if (selection.toId ? !departure || to !== selection.toId : !departure && !arrival) continue;
    related.push(t);
    if (departure) visit(t.date);
    if (arrival && !selection.toId) visit(addCalendarDays(t.date, arrivalDayOffset(t)));
    if (from !== to && !selection.toId) {
      const other = departure ? to : from;
      const pair = neighbors.get(other) ?? { out: 0, incoming: 0 };
      if (departure) pair.out++;
      else pair.incoming++;
      neighbors.set(other, pair);
    }
    trains.set(t.trainNo, (trains.get(t.trainNo) ?? 0) + 1);
    const duration = tripDurationMin(t);
    if (duration) {
      minutes += duration.minutes;
      timed++;
    }
    if (t.ticketPrice != null) {
      total += t.ticketPrice;
      priced++;
    }
  }
  const links = [...neighbors]
    .map(([id, n]) => ({ id, ...n, count: n.out + n.incoming }))
    .sort((a, b) => b.count - a.count);
  return {
    lookup,
    related: related.sort(compareTripsRecentFirst),
    links,
    first,
    last,
    total,
    priced,
    timed,
    minutes,
    trains: [...trains].sort((a, b) => b[1] - a[1]).slice(0, 3),
  };
}

type Props = {
  trips: Trip[];
  stations: Station[];
  graph: MapGraph;
  granularity: MapGranularity;
  selection: Selection;
  nearby: TripLine[];
  select: (s: Selection | null) => void;
  browse: (scope: TripScope) => void;
};
export function MapDetail({ trips, stations, graph, granularity, selection, nearby, select, browse }: Props) {
  const info = useMemo(
    () => describeSelection(trips, stations, granularity, selection),
    [trips, stations, granularity, selection],
  );
  const { lookup, related, links, first, last, priced, total, minutes, timed, trains } = info;
  const origin = graph.nodes.get(selection.fromId);
  const end = selection.toId ? graph.nodes.get(selection.toId) : undefined;
  if (!origin || !related.length) return null;
  const title = origin.name + (end ? " → " + end.name : "");
  const reverse = end && graph.lines.find((l) => l.fromId === end.id && l.toId === origin.id);
  const others = nearby.some((l) => l.fromId === origin.id && l.toId === end?.id)
    ? nearby.filter((l) => l.fromId !== origin.id || l.toId !== end?.id)
    : [];
  const coverage = (count: number) => (count === related.length ? "" : " · " + count + " 程");
  return (
    <aside className="map-detail stack" aria-label="足迹详情">
      <div className="detail-heading">
        <strong>{title}</strong>
        <button className="link" aria-label="关闭详情" onClick={() => select(null)}>
          关闭
        </button>
      </div>
      <div className="detail-stats">
        <strong>{related.length} 程</strong>
        {!end && (
          <small>
            出发 {origin.departures} · 到达 {origin.arrivals}
          </small>
        )}
        {reverse && (
          <button className="link" onClick={() => select({ fromId: reverse.fromId, toId: reverse.toId })}>
            返程 {reverse.count} 程 ↔
          </button>
        )}
      </div>
      <div className="detail-data">
        <span>{first === last ? (end ? "出发日期" : "到访日期") : end ? "首次出发" : "首次到访"}</span>
        <time>{first}</time>
        {last !== first && (
          <>
            <span>{end ? "最近出发" : "最近到访"}</span>
            <time>{last}</time>
          </>
        )}
        {timed > 0 && (
          <>
            <span>累计时长</span>
            <span>
              {formatDuration(minutes)}
              {coverage(timed)}
            </span>
          </>
        )}
        {priced > 0 && (
          <>
            <span>累计花费</span>
            <span>
              {formatTicketPrice(total)}
              {coverage(priced)}
            </span>
          </>
        )}
      </div>
      <button
        className="btn secondary"
        onClick={() => browse({ label: title, ids: new Set(related.map((t) => t.id)) })}
      >
        查看全部行程
      </button>
      {end && others.length > 0 && (
        <details>
          <summary>附近线路 · {others.length}</summary>
          {others.map((l) => (
            <button
              key={l.fromId + "|" + l.toId}
              className="link detail-line"
              onClick={() => select({ fromId: l.fromId, toId: l.toId })}
            >
              {l.fromName} → {l.toName}
            </button>
          ))}
        </details>
      )}
      {links.length > 0 && (
        <section>
          <strong>{granularity === "city" ? "往来城市" : "往来车站"}</strong>
          {links.slice(0, 5).map((l) => (
            <div className="detail-line" key={l.id}>
              {graph.nodes.get(l.id)?.name}
              <small>
                {l.out > 0 && (
                  <button className="link" onClick={() => select({ fromId: origin.id, toId: l.id })}>
                    去 {l.out}
                  </button>
                )}
                {l.out > 0 && l.incoming > 0 && " · "}
                {l.incoming > 0 && (
                  <button className="link" onClick={() => select({ fromId: l.id, toId: origin.id })}>
                    回 {l.incoming}
                  </button>
                )}
              </small>
            </div>
          ))}
        </section>
      )}
      {!end && granularity === "city" && (
        <section>
          <strong>涉及车站 · {origin.stations.length}</strong>
          {origin.stations.map((s) => (
            <div className="detail-line" key={s.name}>
              {s.name}
              <small>{s.count} 次</small>
            </div>
          ))}
        </section>
      )}
      {end && trains.length > 0 && (
        <section>
          <strong>乘坐车次</strong>
          {trains.map(([name, count]) => (
            <div className="detail-line" key={name}>
              {name}
              <small>{count} 次</small>
            </div>
          ))}
        </section>
      )}
      <section>
        <strong>最近行程</strong>
        {related.slice(0, 3).map((t) => (
          <button
            key={t.id}
            className="link detail-trip"
            onClick={() => browse({ label: t.date + " · " + t.trainNo, ids: new Set([t.id]) })}
          >
            {t.date}　{t.trainNo}
            <br />
            <small>
              {lookup.get(t.fromStationId)?.name ?? t.fromStationId} →{" "}
              {lookup.get(t.toStationId)?.name ?? t.toStationId}
            </small>
          </button>
        ))}
      </section>
    </aside>
  );
}
