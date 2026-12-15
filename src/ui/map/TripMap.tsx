import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { addCalendarDays } from "../../domain/dateLabel";
import { arrivalDayOffset } from "../../domain/duration";
import { cityOfStation } from "../../domain/city";
import { compareTripsRecentFirst } from "../../domain/sortTrips";
import type { TripScope } from "../trips/TripsPage";
import type { Station, Trip } from "../../domain/types";
import { buildMapGraph, zoomScale, type MapGranularity } from "../../map/buildLayers";
import {
  buildMapLegend,
  buildMapSeries,
  DEFAULT_ZOOM,
  ensureChinaMap,
  geoOption,
  mapFrame,
  ZOOM_RANGE,
} from "./tripMapChart";
import { echarts, type EChartsType } from "../charts/echarts";

export type Selection = { fromId: string; toId?: string };
type Props = {
  selection: Selection | null;
  select: (value: Selection | null) => void;
  browse: (scope: TripScope) => void;
  trips: Trip[];
  stations: Station[];
  granularity: MapGranularity;
  onGranularityChange: (granularity: MapGranularity) => void;
  /** 放在右上角、粒度开关右边的额外操作（如导出图片）。 */
  actions?: ReactNode;
};

const GRANULARITY_OPTIONS: Array<{ value: MapGranularity; label: string }> = [
  { value: "city", label: "城市" },
  { value: "station", label: "车站" },
];

type FocusPoint = { id: string; dataIndex: number; lineIndices: number[] };

function focusPoint(chart: EChartsType, point: FocusPoint | null) {
  chart.dispatchAction({ type: "downplay", seriesIndex: [0, 1] });
  if (!point) return;
  chart.dispatchAction({ type: "highlight", seriesIndex: 1, dataIndex: point.dataIndex });
  if (point.lineIndices.length) {
    chart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: point.lineIndices });
  }
}

export function TripMap({
  trips,
  stations,
  granularity,
  onGranularityChange,
  actions,
  selection,
  select,
  browse,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<EChartsType | null>(null);
  const selectedLine = useRef<number | null>(null);
  const selectRef = useRef(select);
  selectRef.current = select;
  const selectedPointRef = useRef<FocusPoint | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [mapLoaded, setMapLoaded] = useState(false);
  // 地名布局按帧合并更新；点线大小仍按 0.1 一档随缩放变化。
  const [viewRevision, setViewRevision] = useState(0);
  const layoutFrameRef = useRef<number | null>(null);
  const [scale, setScale] = useState(1);
  const graph = useMemo(() => buildMapGraph(trips, stations, granularity), [trips, stations, granularity]);
  const legend = useMemo(
    () => buildMapLegend(trips, stations, granularity, graph),
    [trips, stations, granularity, graph],
  );

  function updateZoom(zoom: number) {
    setScale(zoomScale(zoom, DEFAULT_ZOOM));
    refreshLayout();
  }

  function refreshLayout() {
    if (layoutFrameRef.current != null) return;
    layoutFrameRef.current = requestAnimationFrame(() => {
      layoutFrameRef.current = null;
      setViewRevision((revision) => revision + 1);
    });
  }

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setMapError(null);
    setMapLoaded(false);
    let disposed = false;
    let chart: EChartsType | undefined;
    let observer: ResizeObserver | undefined;
    void ensureChinaMap()
      .then(() => {
        if (disposed) return;
        chart = echarts.init(el, undefined, { renderer: "canvas" });
        chart.setOption({ ...mapFrame(false), animation: false });

        const current = chart;
        current.on("georoam", () => {
          const option = current.getOption() as { geo?: Array<{ zoom?: number }> };
          updateZoom(option.geo?.[0]?.zoom ?? DEFAULT_ZOOM);
        });
        // 第 0 个系列是线路，第 1 个是可交互节点；光晕不参与交互。
        current.on("mouseover", { seriesIndex: 1 }, (params) => {
          const data = params.data as { id: string; lineIndices: number[] };
          focusPoint(current, { ...data, dataIndex: params.dataIndex });
        });
        current.on("mouseout", { seriesIndex: 1 }, () => {
          focusPoint(current, selectedPointRef.current);
          if (selectedLine.current != null)
            current.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: selectedLine.current });
        });
        current.on("click", { seriesIndex: 0 }, (params) => {
          const { fromId, toId } = params.data as Selection;
          selectRef.current({ fromId, toId });
        });
        current.on("click", { seriesIndex: 1 }, (params) => {
          const data = params.data as { id: string; lineIndices: number[] };
          selectedPointRef.current =
            selectedPointRef.current?.id === data.id ? null : { ...data, dataIndex: params.dataIndex };
          selectRef.current(selectedPointRef.current ? { fromId: data.id } : null);
          focusPoint(current, selectedPointRef.current);
        });
        current.getZr().on("click", (event) => {
          if (event.target) return;
          selectedPointRef.current = null;
          selectRef.current(null);
          focusPoint(current, null);
        });

        chartRef.current = chart;
        observer = new ResizeObserver(() => {
          chart?.resize();
          refreshLayout();
        });
        observer.observe(el);
        setMapLoaded(true);
      })
      .catch((err) => {
        if (!disposed) setMapError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      disposed = true;
      observer?.disconnect();
      if (layoutFrameRef.current != null) cancelAnimationFrame(layoutFrameRef.current);
      layoutFrameRef.current = null;
      chart?.dispose();
      chartRef.current = null;
    };
  }, [attempt]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!mapLoaded || !chart) return;
    const canvasRect = ref.current!.getBoundingClientRect();
    const obstacles = Array.from(
      ref.current!.parentElement!.querySelectorAll(
        ".footprint-toolbar, .footprint-controls, .footprint-legend, .footprint-note",
      ),
    ).map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        x: rect.left - canvasRect.left,
        y: rect.top - canvasRect.top,
        width: rect.width,
        height: rect.height,
      };
    });
    const option = chart.getOption() as { geo?: Array<{ zoom?: number }> };
    const series = buildMapSeries(
      trips,
      stations,
      {
        granularity,
        scale,
        labelViewport: {
          width: chart.getWidth(),
          height: chart.getHeight(),
          zoom: option.geo?.[0]?.zoom ?? DEFAULT_ZOOM,
          obstacles,
          project: (coordinates) => chart.convertToPixel({ geoIndex: 0 }, coordinates),
        },
      },
      graph,
    );
    chart.setOption({ series }, { replaceMerge: ["series"] });
    const points = (series[1] as { data: Array<{ id: string; lineIndices: number[] }> }).data;
    const dataIndex = selection?.toId ? -1 : points.findIndex((point) => point.id === selection?.fromId);
    selectedPointRef.current = dataIndex < 0 ? null : { ...points[dataIndex], dataIndex };
    focusPoint(chart, selectedPointRef.current);
    const lines = (series[0] as { data: Selection[] }).data;
    const line = lines.findIndex((l) => l.fromId === selection?.fromId && l.toId === selection?.toId);
    selectedLine.current = line < 0 ? null : line;
    if (line >= 0) chart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: line });
  }, [selection, trips, stations, granularity, scale, graph, viewRevision, mapLoaded]);

  function bumpZoom(factor: number) {
    const chart = chartRef.current;
    if (!chart) return;
    const option = chart.getOption() as { geo?: Array<{ zoom?: number }> };
    const zoom = option.geo?.[0]?.zoom ?? DEFAULT_ZOOM;
    const next = Math.min(ZOOM_RANGE.max, Math.max(ZOOM_RANGE.min, zoom * factor));
    chart.setOption({ geo: { zoom: next } });
    updateZoom(next);
  }

  function resetView() {
    selectedPointRef.current = null;
    if (chartRef.current) focusPoint(chartRef.current, null);
    select(null);
    chartRef.current?.setOption({ geo: { ...geoOption(), center: null } });
    updateZoom(DEFAULT_ZOOM);
  }

  function fit() {
    const points = [...graph.nodes.values()].filter((n) => n.lng != null && n.lat != null);
    if (!points.length) return;
    const xs = points.map((n) => n.lng!),
      ys = points.map((n) => n.lat!);
    const a = Math.min(...xs),
      b = Math.max(...xs),
      c = Math.min(...ys),
      d = Math.max(...ys);
    const zoom = Math.max(1, Math.min(48 / (b - a), 27 / (d - c), ZOOM_RANGE.max));
    chartRef.current?.setOption({ geo: { center: [(a + b) / 2, (c + d) / 2], zoom } });
    updateZoom(zoom);
  }
  const stationsById = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);
  const related = useMemo(() => {
    if (!selection) return [];
    function node(id: string) {
      const s = stationsById.get(id);
      return granularity === "city" && s ? "city:" + cityOfStation(s) : id;
    }
    return trips
      .filter((t) => {
        const from = node(t.fromStationId),
          to = node(t.toStationId);
        return selection.toId
          ? from === selection.fromId && to === selection.toId
          : from === selection.fromId || to === selection.fromId;
      })
      .sort(compareTripsRecentFirst);
  }, [trips, selection, granularity, stationsById]);
  const visits = useMemo(() => {
    if (!selection) return [];
    return related
      .flatMap((t) => {
        if (selection.toId) return [t.date];
        return [t.fromStationId, t.toStationId].flatMap((id, i) => {
          const s = stationsById.get(id);
          const node = granularity === "city" && s ? "city:" + cityOfStation(s) : id;
          return node === selection.fromId
            ? [i === 0 ? t.date : addCalendarDays(t.date, arrivalDayOffset(t))]
            : [];
        });
      })
      .sort();
  }, [selection, related, granularity, stationsById]);
  const selected = selection && graph.nodes.get(selection.fromId);
  const target = selection?.toId ? graph.nodes.get(selection.toId) : null;
  const title = (selected?.name ?? "") + (target ? " → " + target.name : "");
  return (
    <div className="explorer">
      <div className="footprint-map">
        <div ref={ref} className="footprint-canvas" />
        {!mapLoaded ? (
          <div className="footprint-loading muted">
            {mapError ? (
              <>
                地图加载失败{" "}
                <button type="button" className="btn secondary" onClick={() => setAttempt((n) => n + 1)}>
                  重试
                </button>
              </>
            ) : (
              "正在加载地图…"
            )}
          </div>
        ) : null}
        {mapLoaded && trips.length === 0 ? (
          <div className="footprint-loading muted footprint-empty">导入行程后，这里会出现你的足迹</div>
        ) : null}
        {legend.unplotted > 0 ? (
          <div className="footprint-note">有 {legend.unplotted} 条行程的车站缺少坐标，未画在地图上</div>
        ) : null}
        {legend.tiers.length > 0 ? (
          <ul className="footprint-legend" aria-label="线路次数图例">
            {legend.tiers.map((item) => (
              <li key={item.tier}>
                <svg width="26" height="8" aria-hidden="true">
                  <line
                    x1="1"
                    y1="4"
                    x2="25"
                    y2="4"
                    stroke={item.color}
                    strokeOpacity={item.opacity}
                    strokeWidth={item.width + 0.6}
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
                  select(null);
                  onGranularityChange(option.value);
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
          {actions}
        </div>
        <div className="footprint-controls" role="group" aria-label="地图缩放">
          <button
            className="map-chip map-zoom"
            type="button"
            aria-label="放大地图"
            title="放大"
            disabled={!mapLoaded}
            onClick={() => bumpZoom(1.25)}
          >
            ＋
          </button>
          <button
            className="map-chip map-zoom"
            type="button"
            aria-label="缩小地图"
            title="缩小"
            disabled={!mapLoaded}
            onClick={() => bumpZoom(1 / 1.25)}
          >
            −
          </button>
          <button
            className="map-chip"
            type="button"
            title="恢复全国视野"
            disabled={!mapLoaded}
            onClick={resetView}
          >
            复位
          </button>
          <button
            className="map-chip"
            disabled={!mapLoaded || ![...graph.nodes.values()].some((n) => n.lng != null && n.lat != null)}
            onClick={fit}
          >
            聚焦足迹
          </button>
        </div>
      </div>
      {selected && related.length > 0 && (
        <aside className="map-detail stack" aria-label="足迹详情">
          <div className="toolbar">
            <strong>{title}</strong>
            <button className="link push" onClick={() => select(null)}>
              关闭
            </button>
          </div>
          <span>{related.length} 程</span>
          <small>
            首次{target ? "出发" : "到访"}　{visits[0]}
          </small>
          <small>
            最近{target ? "出发" : "到访"}　{visits[visits.length - 1]}
          </small>
          {!target &&
            selected.stations.map((s) => (
              <div className="toolbar" key={s.name}>
                {s.name}
                <span className="push muted">{s.count} 次</span>
              </div>
            ))}
          <strong>最近行程</strong>
          {related.slice(0, 3).map((t) => (
            <small key={t.id}>
              {t.date}　{t.trainNo}
              <br />
              {stationsById.get(t.fromStationId)?.name} → {stationsById.get(t.toStationId)?.name}
            </small>
          ))}
          <button
            className="btn secondary"
            onClick={() => browse({ label: title, ids: new Set(related.map((t) => t.id)) })}
          >
            查看全部行程
          </button>
        </aside>
      )}
    </div>
  );
}
