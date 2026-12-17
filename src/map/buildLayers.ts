import { cityOfStation } from "../domain/city";
import type { Station, Trip } from "../domain/types";

const MAP_LINE_COLOR = "#82c9c2";

export type TripLine = {
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  count: number;
  /** 这个方向上最早 / 最近一次的乘车日期（YYYY-MM-DD）。 */
  firstDate: string;
  lastDate: string;
  /** 这条线实际涉及的出发 / 到达车站名；城市粒度下可能不止一个。 */
  fromStations: string[];
  toStations: string[];
};

export type MapLineVisual = {
  color: string;
  width: number;
  opacity: number;
};

// 用固定对数曲线表示单向乘坐次数，筛选或切换年份时相同次数保持相同基础样式。
const SATURATION_COUNT = 40;
const LOG_LIMIT = Math.log(SATURATION_COUNT);

export function mapLineVisual(count: number): MapLineVisual {
  const strength = Math.log(Math.max(1, Math.min(count, SATURATION_COUNT))) / LOG_LIMIT;
  return {
    color: MAP_LINE_COLOR,
    width: 1.1 + 3.7 * strength,
    opacity: Math.min(0.96, 0.32 + 0.75 * strength),
  };
}

/** 图例只采样，不参与线宽计算。优先保留两端和常用刻度。 */
export function lineLegendSamples(counts: number[]) {
  const values = [...new Set(counts.filter((n) => n > 0).map((n) => Math.min(n, SATURATION_COUNT)))].sort(
    (a, b) => a - b,
  );
  let samples = values;
  if (values.length > 4) {
    const min = values[0],
      max = values[values.length - 1];
    const inner = values.slice(1, -1);
    const ticks = [2, 5, 20].filter((n) => inner.includes(n));
    // 缺少常用刻度时，从剩余次数中补充样线。
    for (const fraction of [1 / 3, 2 / 3]) {
      if (ticks.length >= 2) break;
      const target = Math.round((values.length - 1) * fraction);
      const candidate = values[target];
      if (!ticks.includes(candidate)) ticks.push(candidate);
    }
    samples = [min, ...ticks.slice(0, 2).sort((a, b) => a - b), max];
  }
  return samples.map((count) => ({
    count,
    label: count === SATURATION_COUNT && counts.some((n) => n > count) ? count + "+ 次" : count + " 次",
    ...mapLineVisual(count),
  }));
}

/** 缩放仅轻微调整线宽，图例和线路使用相同倍率。 */
export function lineScale(scale: number) {
  return 1 + (scale - 1) * 0.15;
}

/** 每个车站作为起点或终点出现的次数。 */
export function stationCounts(trips: Trip[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const trip of trips) {
    counts.set(trip.fromStationId, (counts.get(trip.fromStationId) ?? 0) + 1);
    counts.set(trip.toStationId, (counts.get(trip.toStationId) ?? 0) + 1);
  }
  return counts;
}

export type StationVisits = { departures: number; arrivals: number };

/** 每个车站作为出发站、到达站各出现的次数。 */
export function stationVisits(trips: Trip[]): Map<string, StationVisits> {
  const visits = new Map<string, StationVisits>();
  const entry = (id: string) => {
    let item = visits.get(id);
    if (!item) {
      item = { departures: 0, arrivals: 0 };
      visits.set(id, item);
    }
    return item;
  };
  for (const trip of trips) {
    entry(trip.fromStationId).departures += 1;
    entry(trip.toStationId).arrivals += 1;
  }
  return visits;
}

/** 地图的聚合粒度：按城市合并同城车站，或逐站显示。 */
export type MapGranularity = "city" | "station";

export const DEFAULT_MAP_GRANULARITY: MapGranularity = "city";

/** 读本机保存的粒度；无法识别时回到默认（城市）。 */
export function parseMapGranularity(raw: string | null | undefined): MapGranularity {
  return raw === "station" || raw === "city" ? raw : DEFAULT_MAP_GRANULARITY;
}

type PlottedStation = Station & { lng: number; lat: number };

function hasCoords(station: Station | undefined): station is PlottedStation {
  return station?.lng != null && station.lat != null;
}

export type MapNode = {
  id: string;
  name: string;
  lng?: number;
  lat?: number;
  departures: number;
  arrivals: number;
  /** 该节点下到访过的车站，次数多的在前；车站粒度时只有它自己。 */
  stations: Array<{ name: string; count: number }>;
};

export type MapGraph = {
  nodes: Map<string, MapNode>;
  /** 按「起点节点 → 终点节点」聚合的线，车型合并进次数。 */
  lines: TripLine[];
  /** 起点或终点所在节点没有坐标、画不到地图上的行程数。 */
  unplotted: number;
  /** 起讫落在同一节点上、因此没有线的行程数（城市粒度下的同城往返）。 */
  internal: number;
};

/**
 * 把行程聚合成地图上的点和线。
 * 城市粒度：城市取 `cityOfStation`，与总览统计同一口径；城市点的位置是其到访车站坐标按次数加权的平均。
 * 车站粒度：逐站，一站一个点。
 */
export function buildMapGraph(trips: Trip[], stations: Station[], granularity: MapGranularity): MapGraph {
  const stationMap = new Map(stations.map((station) => [station.id, station]));
  const visits = stationVisits(trips);
  const nodes = new Map<string, MapNode>();
  const nodeOfStation = new Map<string, string>();
  const sums = new Map<string, { lng: number; lat: number; weight: number }>();

  for (const [stationId, visit] of visits) {
    const station = stationMap.get(stationId);
    const byCity = granularity === "city" && station != null;
    const city = byCity ? cityOfStation(station) : "";
    const nodeId = byCity ? `city:${city}` : stationId;
    const name = byCity ? city : (station?.name ?? stationId);
    nodeOfStation.set(stationId, nodeId);

    let node = nodes.get(nodeId);
    if (!node) {
      node = { id: nodeId, name, departures: 0, arrivals: 0, stations: [] };
      nodes.set(nodeId, node);
    }
    const count = visit.departures + visit.arrivals;
    node.departures += visit.departures;
    node.arrivals += visit.arrivals;
    node.stations.push({ name: station?.name ?? stationId, count });

    if (hasCoords(station)) {
      if (granularity === "station") {
        node.lng = station.lng;
        node.lat = station.lat;
      } else {
        const sum = sums.get(nodeId) ?? { lng: 0, lat: 0, weight: 0 };
        sum.lng += station.lng * count;
        sum.lat += station.lat * count;
        sum.weight += count;
        sums.set(nodeId, sum);
      }
    }
  }
  for (const [nodeId, sum] of sums) {
    const node = nodes.get(nodeId);
    if (node && sum.weight > 0) {
      node.lng = sum.lng / sum.weight;
      node.lat = sum.lat / sum.weight;
    }
  }
  for (const node of nodes.values()) {
    node.stations.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh"));
  }

  const lines = new Map<string, TripLine>();
  let unplotted = 0;
  let internal = 0;
  for (const trip of trips) {
    const fromId = nodeOfStation.get(trip.fromStationId) ?? trip.fromStationId;
    const toId = nodeOfStation.get(trip.toStationId) ?? trip.toStationId;
    const from = nodes.get(fromId);
    const to = nodes.get(toId);
    if (from?.lng == null || to?.lng == null) unplotted += 1;
    if (fromId === toId) {
      internal += 1;
      continue;
    }
    const fromStation = stationMap.get(trip.fromStationId)?.name ?? trip.fromStationId;
    const toStation = stationMap.get(trip.toStationId)?.name ?? trip.toStationId;
    const key = `${fromId}|${toId}`;
    const existing = lines.get(key);
    if (existing) {
      existing.count += 1;
      if (trip.date < existing.firstDate) existing.firstDate = trip.date;
      if (trip.date > existing.lastDate) existing.lastDate = trip.date;
      if (!existing.fromStations.includes(fromStation)) existing.fromStations.push(fromStation);
      if (!existing.toStations.includes(toStation)) existing.toStations.push(toStation);
    } else {
      lines.set(key, {
        fromId,
        toId,
        fromName: from?.name ?? fromId,
        toName: to?.name ?? toId,
        count: 1,
        firstDate: trip.date,
        lastDate: trip.date,
        fromStations: [fromStation],
        toStations: [toStation],
      });
    }
  }
  return { nodes, lines: [...lines.values()], unplotted, internal };
}

/** 按「起点 → 终点」聚合的线段，车型合并进次数。 */
export function tripLines(trips: Trip[], stations: Station[], granularity: MapGranularity): TripLine[] {
  return buildMapGraph(trips, stations, granularity).lines;
}

/** 起点或终点缺坐标、因此画不到地图上的行程数。 */
export function countUnplottedTrips(trips: Trip[], stations: Station[], granularity: MapGranularity): number {
  return buildMapGraph(trips, stations, granularity).unplotted;
}

type Coord = { lng: number; lat: number };

/** 两点间的粗略距离（度），只用来决定弧度，不参与里程统计。 */
function degreeSpan(from: Coord, to: Coord): number {
  const midLat = ((from.lat + to.lat) / 2) * (Math.PI / 180);
  return Math.hypot((to.lng - from.lng) * Math.cos(midLat), to.lat - from.lat);
}

/**
 * 弧度随距离收小：短途弧稍鼓一点，往返两条才分得开；
 * 跨大半个中国的长线放平，避免一条弧盖住大片底图。
 * 往返仍同取正号，由方向自然分到两侧。
 */
export function lineCurveness(from: Coord, to: Coord): number {
  const span = degreeSpan(from, to);
  return Math.min(0.3, Math.max(0.14, 0.32 - span * 0.003));
}

/** 随缩放略微放大点和线，缩小时收一点；不做线性放大，免得放大后糊成一片。 */
export function zoomScale(zoom: number, baseZoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0 || baseZoom <= 0) return 1;
  const scale = Math.pow(zoom / baseZoom, 0.4);
  return Math.round(Math.min(1.7, Math.max(0.8, scale)) * 10) / 10;
}
