import type { MapGraph } from "../../map/buildLayers";
import type { EChartsType } from "../charts/echarts";
import type { LabelViewport, LabelRect } from "./mapLabels";

export const NATIONAL_BOUNDS: [[number, number], [number, number]] = [
  [73.2, 18.05],
  [135.15, 53.6],
];
export const DEFAULT_ZOOM = 1.15;
export const ZOOM_RANGE = { min: 0.8, max: 32 };
export type Selection = { fromId: string; toId?: string };
export type Camera = { zoom: number; center: [number, number] | null };
export const national: Camera = { zoom: DEFAULT_ZOOM, center: null };

// 当前省界底图用线性经纬度投影。采样实际画布的基向量，避免逐点解析 ECharts 查询。
export function projection(
  chart: EChartsType,
  zoom: number,
  obstacles: LabelRect[] = [],
  share = false,
): LabelViewport {
  const [x, y] = chart.convertToPixel({ geoIndex: 0 }, [100, 30]);
  const [u, v] = chart.convertToPixel({ geoIndex: 0 }, [110, 40]);
  return {
    width: chart.getWidth(),
    height: chart.getHeight(),
    zoom,
    share,
    obstacles,
    project: ([lng, lat]) => [x + ((lng - 100) * (u - x)) / 10, y + ((lat - 30) * (v - y)) / 10],
  };
}

export function frameGraph(
  graph: MapGraph,
  view: LabelViewport,
  mode: "auto" | "fit" | "selection",
  selection?: Selection | null,
): Camera | null {
  const { width, height, project, share, zoom } = view;
  const geometries =
    mode === "selection" && selection
      ? [graph.nodes.get(selection.fromId), graph.nodes.get(selection.toId ?? "")]
      : graph.nodes.values();
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  for (const node of geometries) {
    if (node?.lng == null || node.lat == null) continue;
    const [x, y] = project([node.lng, node.lat]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  if (!Number.isFinite(left)) return mode === "selection" ? null : national;
  const w = right - left,
    h = bottom - top;
  const single = w + h < 0.001;
  const padX = Math.min(width * 0.2, share ? Math.min(210, width * 0.112) : 92),
    padY = Math.min(height * 0.24, share ? Math.min(190, height * 0.125) : 82);
  // 弧线最大偏移约为弦长的 15%，横向长线也要留出纵向空间。
  const fit =
    zoom *
    Math.min((width - 2 * padX) / Math.max(w, h * 0.32, 1), (height - 2 * padY) / Math.max(h, w * 0.32, 1));
  let target = Math.min(ZOOM_RANGE.max, Math.max(ZOOM_RANGE.min, fit));
  if (mode === "selection") {
    const inside = left >= padX && right <= width - padX && top >= padY && bottom <= height - padY;
    if (single) {
      // 在聚合地点中选中某一站时，适当拉开间距，避免数字标记遮住该站。
      let nearest = Infinity;
      for (const node of graph.nodes.values()) {
        if (node.id === selection?.fromId || node.lng == null || node.lat == null) continue;
        const [x, y] = project([node.lng, node.lat]);
        nearest = Math.min(nearest, Math.hypot(x - left, y - top));
      }
      if (inside && nearest >= 22) return null;
      target = nearest < 22 ? Math.min(ZOOM_RANGE.max, zoom * 5, (zoom * 30) / Math.max(1, nearest)) : zoom;
    } else {
      if (inside && Math.hypot(w, h) > Math.min(width, height) * 0.32) return null;
      target = Math.min(target, Math.max(zoom, (zoom * Math.min(width, height) * 0.52) / Math.hypot(w, h)));
    }
  } else {
    if (single) target = 4;
    if (mode === "auto" && fit < 1.65) {
      // 远距离行程保留全国轮廓，边缘仍应留出空间。
      const [[west, south], [east, north]] = NATIONAL_BOUNDS;
      const [cx, cy] = project([(west + east) / 2, (south + north) / 2]);
      const ratio = DEFAULT_ZOOM / zoom;
      if (
        Math.max(cx - left, right - cx) * ratio <= width / 2 - padX &&
        Math.max(cy - top, bottom - cy) * ratio <= height / 2 - padY
      )
        return national;
    }
  }
  const [x0, y0] = project([100, 30]),
    [x1, y1] = project([110, 40]);
  const center: [number, number] = [
    100 + (10 * ((left + right) / 2 - x0)) / (x1 - x0),
    30 + (10 * ((top + bottom) / 2 - y0)) / (y1 - y0),
  ];
  if (!center.every(Number.isFinite)) return national;
  return { center, zoom: target };
}
