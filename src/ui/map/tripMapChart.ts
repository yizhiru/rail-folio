import { layoutMapLabels, shareLabelScale, type LabelPosition, type LabelViewport } from "./mapLabels";
import type { Station, Trip } from "../../domain/types";
import {
  buildMapGraph,
  lineScale,
  lineCurveness,
  lineLegendSamples,
  mapLineVisual,
  type MapGranularity,
  type MapGraph,
  type MapNode,
  type TripLine,
} from "../../map/buildLayers";
import { echarts, type GeoComponentOption, type SeriesOption } from "../charts/echarts";

import { NATIONAL_BOUNDS, DEFAULT_ZOOM, ZOOM_RANGE, type Selection } from "./mapView";
export const MAP_NAME = "china";
let mapReady: Promise<void> | undefined;

/** 地图边界 540 KB，只在真正画图时再加载一次。 */
export function ensureChinaMap(): Promise<void> {
  mapReady ??= import("../../assets/china.geo.json").then((mod) => {
    echarts.registerMap(MAP_NAME, mod.default as Parameters<typeof echarts.registerMap>[1]);
  });
  return mapReady.catch((error) => {
    mapReady = undefined;
    throw error;
  });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

type LineDatum = {
  coords: [number, number][];
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  count: number;
  firstDate: string;
  lastDate: string;
  fromStations: string[];
  toStations: string[];
  lineStyle: { color: string; width: number; opacity: number; curveness: number };
  emphasis?: { lineStyle: { width: number; opacity: number } };
};

export type PointDatum = {
  id: string;
  name: string;
  value: [number, number, number];
  departures: number;
  arrivals: number;
  /** 该点下到访过的车站，次数多的在前；车站粒度时只有它自己。 */
  stations: MapNode["stations"];
  /** 与该点相连的线在线系列里的下标，悬停时用来高亮。 */
  lineIndices: number[];
  members?: string[];
  symbol?: string;
  symbolSize?: number;
  itemStyle?: { color?: string; opacity: number; borderWidth?: number; borderColor?: string };
  label?: {
    show: boolean;
    position: LabelPosition | "inside";
    color: string;
    fontSize?: number;
    formatter?: string | (() => string);
    fontWeight?: number;
    padding?: number[];
    backgroundColor?: string;
    borderRadius?: number;
    distance?: number;
    textBorderWidth?: number;
  };
};

type DrawableLine = TripLine & { coords: [number, number][]; curveness: number };

/** 起讫节点都有坐标、能画出来的线。 */
function drawableLines(graph: MapGraph): DrawableLine[] {
  return graph.lines.flatMap((line) => {
    const from = graph.nodes.get(line.fromId);
    const to = graph.nodes.get(line.toId);
    if (from?.lng == null || from.lat == null || to?.lng == null || to.lat == null) {
      return [];
    }
    return [
      {
        ...line,
        coords: [
          [from.lng, from.lat],
          [to.lng, to.lat],
        ] as [number, number][],
        // 往返都沿「前进方向」同侧弯曲；若再按 id 取反号，会和坐标对调叠成一条弧。
        curveness: lineCurveness({ lng: from.lng, lat: from.lat }, { lng: to.lng, lat: to.lat }),
      },
    ];
  });
}

function dateRange(first: string, last: string): string {
  return first === last ? first : `首次 ${first} · 最近 ${last}`;
}

/** All text is escaped before entering these presentation wrappers. */
function tooltipRows(rows: string[]): string {
  return rows
    .map(
      (row, index) =>
        `<div style="${
          index === 0
            ? "color:#eeeae1;font-weight:600;font-size:13px;margin-bottom:6px"
            : "color:#a7b9c8;font-size:12px;margin-top:4px"
        }">${row}</div>`,
    )
    .join("");
}

function lineTooltip(data: LineDatum): string {
  const rows = [
    `${escapeHtml(data.fromName)} → ${escapeHtml(data.toName)}`,
    `${data.count} 次 · ${escapeHtml(dateRange(data.firstDate, data.lastDate))}`,
  ];
  // 城市粒度下，补一行实际走过的车站；与节点同名时不重复。
  const from = data.fromStations.join("、");
  const to = data.toStations.join("、");
  if (from !== data.fromName || to !== data.toName) {
    rows.push(`车站：${escapeHtml(from)} → ${escapeHtml(to)}`);
  }
  return tooltipRows(rows);
}

const TOOLTIP_STATION_LIMIT = 5;

function pointTooltip(data: PointDatum): string {
  const rows = [escapeHtml(data.name), `出发 ${data.departures} 次 · 到达 ${data.arrivals} 次`];
  const only = data.stations.length === 1 ? data.stations[0] : undefined;
  if (data.stations.length > 1 || (only && only.name !== data.name)) {
    const shown = data.stations
      .slice(0, TOOLTIP_STATION_LIMIT)
      .map((station) => `${station.name} ${station.count}`)
      .join("、");
    const more = data.stations.length > TOOLTIP_STATION_LIMIT ? ` 等 ${data.stations.length} 站` : "";
    rows.push(`车站：${escapeHtml(shown)}${more}`);
  }
  return tooltipRows(rows);
}

export type MapSeriesOptions = {
  granularity: MapGranularity;
  share?: boolean;
  scale?: number;
  labelViewport?: LabelViewport;
  selection?: Selection | null;
};

function prepare(graph: MapGraph) {
  const drawable = drawableLines(graph).sort((a, b) => a.count - b.count);
  const counts = drawable.map((l) => l.count);
  const density = Math.min(1, drawable.length / 70);
  const linesByStation = new Map<string, number[]>();
  const lines = drawable.map((line, index) => {
    for (const id of [line.fromId, line.toId]) {
      let list = linesByStation.get(id);
      if (!list) linesByStation.set(id, (list = []));
      list.push(index);
    }
    return {
      ...line,
      curveness: line.curveness * (1 - density * 0.32),
      visual: mapLineVisual(line.count),
    };
  });
  const points: PointDatum[] = [];
  for (const node of graph.nodes.values()) {
    if (node.lng == null || node.lat == null) continue;
    points.push({
      ...node,
      value: [node.lng, node.lat, node.departures + node.arrivals || 1],
      lineIndices: linesByStation.get(node.id) ?? [],
    });
  }
  points.sort((a, b) => b.value[2] - a.value[2] || a.name.localeCompare(b.name, "zh-CN"));
  const median = points[Math.floor(points.length / 2)]?.value[2] ?? 0;
  const hubs = points.filter((p) => p.value[2] >= 2 && p.value[2] > median).slice(0, 3);
  const samples = lineLegendSamples(counts);
  return { points, lines, hubs, density, legend: { samples, unplotted: graph.unplotted } };
}
type Prepared = ReturnType<typeof prepare>;
const cache = new WeakMap<MapGraph, Prepared>();
function prepared(graph: MapGraph) {
  let data = cache.get(graph);
  if (!data) cache.set(graph, (data = prepare(graph)));
  return data;
}

function lineData(data: Prepared, options: MapSeriesOptions) {
  const { selection, share, scale = 1 } = options;
  const strokeScale = share ? (data.lines.length <= 6 ? 3.8 : 2.6) : lineScale(scale);
  const lines: LineDatum[] = [],
    highlight: LineDatum[] = [];
  for (const { coords, curveness, visual, ...line } of data.lines) {
    const active =
      selection &&
      (selection.toId
        ? line.fromId === selection.fromId && line.toId === selection.toId
        : selection.fromId === line.fromId || selection.fromId === line.toId);
    const normal = visual.width * strokeScale;
    const width = active
      ? selection.toId
        ? Math.max(3.6, normal + 0.6)
        : Math.max(1.8, normal)
      : selection
        ? Math.min(1.35, normal)
        : normal;
    const opacity = active
      ? 1
      : selection?.fromId
        ? 0.18
        : share
          ? 0.12 + visual.opacity * 0.88
          : visual.opacity;
    const datum = {
      ...line,
      coords,
      lineStyle: { color: active ? "#ffa560" : visual.color, width, opacity, curveness },
      emphasis: { lineStyle: { width: width + 1.2, opacity: 1 } },
    };
    (active ? highlight : lines).push(datum);
  }
  return lines.concat(highlight);
}

// 同一像素范围内的地点仅合并标记，线路始终使用原始坐标。
function placePoints(data: Prepared, options: MapSeriesOptions, pointSize: (v: number[]) => number) {
  const { selection, labelViewport: view, share } = options;
  const points: PointDatum[] = [];
  const positions = [];
  const buckets = new Map<string, { x: number; y: number; point: PointDatum }[]>();
  const clusterRadius = data.points.length < 14 ? 10 : 17;
  for (const original of data.points) {
    const p = { ...original };
    const primary = p.id === selection?.fromId,
      secondary = p.id === selection?.toId;
    const active = primary || secondary;
    const [x, y] = view?.project([p.value[0], p.value[1]]) ?? [0, 0];
    if (
      view &&
      !active &&
      !share &&
      view.zoom < ZOOM_RANGE.max &&
      data.points.length > 3 &&
      x >= 0 &&
      x <= view.width &&
      y >= 0 &&
      y <= view.height
    ) {
      const a = Math.floor(x / clusterRadius),
        b = Math.floor(y / clusterRadius);
      let leader: PointDatum | undefined;
      for (let i = a - 1; i <= a + 1 && !leader; i++)
        for (let j = b - 1; j <= b + 1 && !leader; j++) {
          leader = buckets
            .get(i + ":" + j)
            ?.find((pt) => Math.hypot(pt.x - x, pt.y - y) < clusterRadius)?.point;
        }
      if (leader) {
        (leader.members ??= [leader.id]).push(p.id);
        continue;
      }
      const key = a + ":" + b;
      const bucket = buckets.get(key) ?? [];
      bucket.push({ x, y, point: p });
      buckets.set(key, bucket);
    }
    if (active) {
      p.symbol = "circle";
      p.symbolSize = 13;
      p.itemStyle = {
        color: primary ? "#ffa560" : "#152738",
        opacity: 1,
        borderColor: "#ffd5ad",
        borderWidth: 2.5,
      };
    } else if (selection) {
      p.symbolSize = 6;
      p.itemStyle = { opacity: 0.42 };
    }
    points.push(p);
    positions.push({
      id: p.id,
      name: p.name,
      x,
      y,
      visits: p.value[2],
      priority: active,
      radius: (p.symbolSize ?? pointSize(p.value)) / 2,
    });
  }
  for (const [i, p] of points.entries())
    if (p.members) {
      positions[i].radius = 11;
      p.symbol = "circle";
      p.symbolSize = 22;
      p.itemStyle = { color: "#213f50", borderColor: "#8bdcd1", borderWidth: 1.2, opacity: 1 };
    }
  const obstacles = [...(view?.obstacles ?? [])];
  // 沿选中的二次贝塞尔弧线采样，地名尽量避开它。
  const selected =
    selection?.toId && data.lines.find((l) => l.fromId === selection.fromId && l.toId === selection.toId);
  if (view && selected) {
    const [x, y] = view.project(selected.coords[0]),
      [u, v] = view.project(selected.coords[1]);
    const dx = u - x,
      dy = v - y,
      steps = Math.min(256, Math.ceil(Math.hypot(dx, dy) / 8));
    for (let i = 1; i < steps; i++) {
      const t = i / steps,
        k = 2 * t * (1 - t) * selected.curveness;
      obstacles.push({ x: x + dx * t + dy * k - 3, y: y + dy * t - dx * k - 3, width: 6, height: 6 });
    }
  }
  const labels = view
    ? layoutMapLabels(positions, { ...view, share, obstacles })
    : new Map<string, LabelPosition>();
  for (const p of points) {
    const active = p.id === selection?.fromId || p.id === selection?.toId;
    const prefix = selection?.toId ? (p.id === selection.fromId ? "起  " : "终  ") : "";
    p.label = p.members
      ? {
          show: true,
          position: "inside",
          color: "#d5fff6",
          fontSize: 11,
          formatter: String(p.members.length),
          textBorderWidth: 0,
        }
      : active
        ? {
            show: true,
            position: labels.get(p.id) ?? (p.id === selection?.fromId ? "right" : "left"),
            formatter: () => prefix + p.name,
            color: "#ffe4c8",
            fontSize: 14,
            fontWeight: 600,
            padding: [6, 9],
            backgroundColor: "#101a25",
            borderRadius: 5,
            distance: 9,
          }
        : {
            show: labels.has(p.id),
            position: labels.get(p.id) ?? "right",
            color: selection ? "#93a6b6" : "#c3cfce",
          };
  }
  // 最后绘制选中端点，防止被相邻的聚合标记盖住。
  if (!selection) return points;
  const onTop = (p: PointDatum) => p.id === selection.fromId || p.id === selection.toId;
  return [...points.filter((p) => !onTop(p)), ...points.filter(onTop)];
}

export function mapMarks(graph: MapGraph, options: MapSeriesOptions): SeriesOption[] {
  const data = prepared(graph);
  const { share, selection, scale = 1, granularity } = options;
  const symbol = granularity === "city" ? "circle" : "roundRect";
  const pointSize = (v: number[]) =>
    share
      ? Math.min(26, (data.points.length <= 10 ? 16 : 10) + Math.sqrt(v[2]) * 1.7)
      : Math.min(10, 5.5 + Math.sqrt(v[2]) * 0.7) * scale * (1 - 0.25 * data.density);
  const points = placePoints(data, options, pointSize);
  const singles = new Set(points.filter((p) => !p.members).map((p) => p.id));
  return [
    {
      id: "places",
      type: "scatter",
      coordinateSystem: "geo",
      zlevel: 3,
      data: points,
      silent: share,
      symbol,
      symbolSize: pointSize,
      itemStyle: { color: "#82c9c2", opacity: 0.95, borderColor: "#172b38", borderWidth: share ? 1 : 0.6 },
      emphasis: share
        ? undefined
        : {
            scale: 1.3,
            itemStyle: { color: "#fff1d6", borderColor: "#fff1d6", opacity: 1 },
            label: { show: true, color: "#fff1d6" },
          },
      label: {
        show: false,
        formatter: "{b}",
        position: "right",
        distance: share ? 12 : 6,
        color: "#c3cfce",
        fontSize: share ? Math.round(11 * shareLabelScale(data.points.length)) : 11,
        fontFamily: "PingFang SC, sans-serif",
        textBorderColor: "#13202c",
        textBorderWidth: share ? 4 : 3,
      },
      tooltip: share
        ? { show: false }
        : {
            formatter: (params) => {
              const point = (params as unknown as { data: PointDatum }).data;
              return point.members
                ? tooltipRows([
                    point.members.length + " 个地点 · 点击展开",
                    ...point.members.slice(0, 5).map((id) => escapeHtml(graph.nodes.get(id)!.name)),
                  ])
                : pointTooltip(point);
            },
          },
    },
    {
      id: "hubs",
      type: "scatter",
      coordinateSystem: "geo",
      zlevel: 2,
      z: 1,
      data: selection
        ? []
        : data.hubs.filter((p) => singles.has(p.id)).map((p) => ({ name: p.name, value: p.value })),
      silent: true,
      symbol,
      symbolSize: (v: number[]) => pointSize(v) * 2.6,
      itemStyle: {
        color: "rgba(130, 201, 194, 0.10)",
        shadowBlur: share ? 18 : 10,
        shadowColor: "rgba(130, 201, 194, 0.3)",
      },
      tooltip: { show: false },
      emphasis: { disabled: true },
    },
  ];
}
export function buildMapSeries(
  trips: Trip[],
  stations: Station[],
  options: MapSeriesOptions,
  graph = buildMapGraph(trips, stations, options.granularity),
): SeriesOption[] {
  return [
    {
      id: "routes",
      type: "lines",
      coordinateSystem: "geo",
      zlevel: 2,
      polyline: false,
      data: lineData(prepared(graph), options),
      silent: options.share,
      emphasis: options.share ? undefined : { lineStyle: { opacity: 1 } },
      tooltip: options.share
        ? { show: false }
        : { formatter: (params) => lineTooltip((params as unknown as { data: LineDatum }).data) },
    },
    ...mapMarks(graph, options),
  ];
}

export function buildMapLegend(
  trips: Trip[],
  stations: Station[],
  granularity: MapGranularity,
  graph = buildMapGraph(trips, stations, granularity),
) {
  return prepared(graph).legend;
}

export function geoOption(overrides: Partial<GeoComponentOption> = {}): GeoComponentOption {
  const option: GeoComponentOption = {
    map: MAP_NAME,
    roam: true,
    zoom: DEFAULT_ZOOM,
    scaleLimit: ZOOM_RANGE,
    boundingCoords: NATIONAL_BOUNDS,
    silent: true,
    itemStyle: {
      areaColor: "#1b2b3b",
      borderColor: "#354a5e",
      borderWidth: 0.5,
    },
    emphasis: {
      disabled: true,
    },
    ...overrides,
  };
  if (option.boundingCoords == null) {
    delete option.boundingCoords;
  }
  return option;
}

/** 页面内地图与分享图共用的底图、背景和提示框设置。 */
export function mapFrame(share = false, geoOverrides: Partial<GeoComponentOption> = {}) {
  return {
    backgroundColor: "#0b1018",
    animationDurationUpdate: 0,
    tooltip: share
      ? { show: false }
      : {
          trigger: "item" as const,
          backgroundColor: "rgba(18, 30, 43, 0.97)",
          borderColor: "#354a5e",
          borderWidth: 1,
          padding: [12, 14],
          confine: true,
          extraCssText:
            "border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.24);max-width:320px;white-space:normal;line-height:1.6;",
          textStyle: { color: "#c3cfce" },
        },
    geo: geoOption(geoOverrides),
  };
}

// 将点击点投影到弦上，按 ECharts 二次贝塞尔控制点的法向偏移计算距离。
// 仅在点击时查找，不在鼠标移动时扫描线路。
export function nearbyRoutes(graph: MapGraph, view: LabelViewport, x: number, y: number) {
  const nearby = [];
  for (const line of prepared(graph).lines) {
    const [ax, ay] = view.project(line.coords[0]),
      [bx, by] = view.project(line.coords[1]);
    const dx = bx - ax,
      dy = by - ay,
      length = Math.hypot(dx, dy);
    if (!length) continue;
    const t = ((x - ax) * dx + (y - ay) * dy) / (length * length);
    if (t < 0 || t > 1) continue;
    const dist = Math.abs(((x - ax) * dy - (y - ay) * dx) / length - 2 * t * (1 - t) * line.curveness * length);
    if (dist <= 6) nearby.push({ line, dist });
  }
  return nearby
    .sort((a, b) => a.dist - b.dist || b.line.count - a.line.count)
    .slice(0, 8)
    .map((m) => m.line);
}
