import { useMemo, useState, useRef, useLayoutEffect, type ReactNode } from "react";
import type { Station, Trip } from "../../domain/types";
import type { TripScope } from "../trips/TripsPage";
import { buildMapGraph, type TripLine, type MapGranularity } from "../../map/buildLayers";
import { buildMapLegend } from "./tripMapChart";
import type { Selection } from "./mapView";
import { useMapCanvas } from "./useMapCanvas";
import { FilterButton, type FilterState } from "./MapFilters";
import { MapDetail } from "./MapDetail";
import { Dialog } from "../Dialog";

type Props = {
  selection: Selection | null;
  select: (value: Selection | null) => void;
  browse: (scope: TripScope) => void;
  trips: Trip[];
  stations: Station[];
  granularity: MapGranularity;
  onGranularityChange: (granularity: MapGranularity) => void;
  actions?: ReactNode;
  filter: FilterState;
};
const GRANULARITY_OPTIONS = [
  { value: "city", label: "城市" },
  { value: "station", label: "车站" },
] as const;
export function TripMap({
  selection,
  select,
  trips,
  stations,
  browse,
  granularity,
  onGranularityChange,
  actions,
  filter,
}: Props) {
  const [full, setFull] = useState(false);
  const [members, cluster] = useState<string[]>([]);
  const [neighbors, setNeighbors] = useState<{ graph: ReturnType<typeof buildMapGraph>; lines: TripLine[] }>();
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const graph = useMemo(() => buildMapGraph(trips, stations, granularity), [trips, stations, granularity]);
  const legend = useMemo(
    () => buildMapLegend(trips, stations, granularity, graph),
    [trips, stations, granularity, graph],
  );
  const hasCoords = useMemo(
    () => [...graph.nodes.values()].some((n) => n.lng != null && n.lat != null),
    [graph],
  );
  function choose(next: Selection | null) {
    setNeighbors(undefined);
    select(next);
  }
  const { ref, control, strokeScale, error, retry } = useMapCanvas({
    trips,
    stations,
    graph,
    granularity,
    selection,
    select: choose,
    cluster,
    nearby: (lines) => setNeighbors({ graph, lines }),
  });
  useLayoutEffect(() => {
    if (!full) return;
    const siblings: Element[] = [];
    for (let n: HTMLElement | null = panel.current; n && n !== document.body; n = n.parentElement) {
      for (const sibling of Array.from(n.parentElement?.children ?? [])) {
        if (sibling !== n && !sibling.hasAttribute("inert")) {
          siblings.push(sibling);
          sibling.setAttribute("inert", "");
        }
      }
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        setFull(false);
      }
    }
    document.addEventListener("keydown", key);
    toggle.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", key);
      siblings.forEach((el) => el.removeAttribute("inert"));
      toggle.current?.focus({ preventScroll: true });
    };
  }, [full]);
  return (
    <div
      className={"explorer" + (full ? " map-full" : "")}
      ref={panel}
      aria-label="足迹地图"
      role={full ? "dialog" : "region"}
      aria-modal={full || undefined}
    >
      <div className="footprint-map">
        <div ref={ref} className="footprint-canvas" />
        {!control && (
          <div className="footprint-loading muted">
            {error ? (
              <>
                <span>地图加载失败</span>
                <button className="btn secondary" onClick={retry}>
                  重试
                </button>
              </>
            ) : (
              "正在加载地图…"
            )}
          </div>
        )}
        {control && !trips.length && (
          <div className="footprint-loading muted footprint-empty">
            <span>没有符合条件的已出行记录</span>
          </div>
        )}
        {legend.unplotted > 0 ? (
          <div className="footprint-note">有 {legend.unplotted} 条行程的车站缺少坐标，未画在地图上</div>
        ) : null}
        {legend.samples.length > 0 ? (
          <ul className="footprint-legend" aria-label="线路次数图例">
            {legend.samples.map((item) => (
              <li key={item.count}>
                <svg width="34" height="8" aria-hidden="true">
                  <line
                    x1="3"
                    y1="4"
                    x2="31"
                    y2="4"
                    stroke={item.color}
                    strokeOpacity={item.opacity}
                    strokeWidth={item.width * strokeScale}
                    strokeLinecap="round"
                  />
                </svg>
                <span>{item.label}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="footprint-toolbar">
          <div className="seg" role="group" aria-label="地图粒度">
            {GRANULARITY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={granularity === option.value ? "active" : undefined}
                aria-pressed={granularity === option.value}
                onClick={() => {
                  choose(null);
                  onGranularityChange(option.value);
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
          <FilterButton state={filter} count={trips.length} />
          {actions}
          <button
            ref={toggle}
            className="map-chip full-trigger"
            type="button"
            title={full ? "退出全屏 (Esc)" : "全屏地图"}
            aria-label={full ? "退出全屏" : "全屏地图"}
            onClick={() => setFull(!full)}
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d={full ? "M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5" : "M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"} />
            </svg>
          </button>
        </div>
        <div className="footprint-controls" role="group" aria-label="地图缩放">
          <button
            className="map-chip map-zoom"
            type="button"
            aria-label="放大地图"
            title="放大"
            disabled={!control}
            onClick={() => control?.bump(1.25)}
          >
            ＋
          </button>
          <button
            className="map-chip map-zoom"
            type="button"
            aria-label="缩小地图"
            title="缩小"
            disabled={!control}
            onClick={() => control?.bump(1 / 1.25)}
          >
            −
          </button>
          <button
            className="map-chip"
            type="button"
            title="恢复全国视野"
            disabled={!control}
            onClick={() => control?.preset("national")}
          >
            复位
          </button>
          <button className="map-chip" disabled={!control || !hasCoords} onClick={() => control?.preset("fit")}>
            聚焦足迹
          </button>
        </div>
      </div>

      {selection && (
        <MapDetail
          key={selection.fromId + "|" + selection.toId}
          {...{ graph, trips, stations, selection, granularity, browse }}
          select={(next) => (next ? select(next) : choose(null))}
          nearby={neighbors?.graph === graph ? neighbors.lines : []}
        />
      )}
      {members.length > 0 && (
        <Dialog title="选择地点" close={() => cluster([])}>
          <div className="cluster-list">
            {members.map((id) => (
              <button
                key={id}
                className="link"
                onClick={() => {
                  cluster([]);
                  choose({ fromId: id });
                }}
              >
                {graph.nodes.get(id)?.name}
              </button>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  );
}
