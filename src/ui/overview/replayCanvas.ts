import { lineCurveness, mapLineVisual, type MapNode } from "../../map/buildLayers";
import { echarts } from "../charts/echarts";
import { ensureChinaMap, mapFrame } from "../map/tripMapChart";
import { DEFAULT_ZOOM, frameGraph, projection } from "../map/mapView";
import { layoutMapLabels } from "../map/mapLabels";
import { replayFrame, type ReplayPlan } from "./replayPlan";
import { createShareBrand } from "./shareBrand";

const ink = "#f6f1e8",
  muted = "#abbfcf",
  orange = "#ffad70",
  aqua = "#88dbd2",
  night = "#0b131f";
const font = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif';
type Ctx = CanvasRenderingContext2D;
type Point = { x: number; y: number };
function surface(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("无法创建视频画布");
  return ctx;
}
function text(
  ctx: Ctx,
  value: string,
  x: number,
  y: number,
  size: number,
  color: string,
  maxWidth: number,
  weight = 500,
  align: CanvasTextAlign = "left",
) {
  ctx.fillStyle = color;
  ctx.font = weight + " " + size + "px " + font;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(value, x, y, maxWidth);
}
function dot(ctx: Ctx, p: Point, r: number, color: string) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

// 按二次贝塞尔曲线的当前进度画前半段，返回行进点。
function arc(ctx: Ctx, a: Point, b: Point, curve: number, t: number, color: string, width: number) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    k = 2 * t * (1 - t) * curve;
  const x = a.x + dx * t + dy * k,
    y = a.y + dy * t - dx * k;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.quadraticCurveTo(a.x + t * (dx / 2 + dy * curve), a.y + t * (dy / 2 - dx * curve), x, y);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.stroke();
  return { x, y };
}

async function basemap(plan: ReplayPlan, w: number, h: number) {
  await ensureChinaMap();
  const target = surface(w, h);
  const chart = echarts.init(document.createElement("canvas"), undefined, {
    renderer: "canvas",
    width: w,
    height: h,
    devicePixelRatio: 1,
  });
  try {
    chart.setOption({
      ...mapFrame(true, {
        roam: false,
        itemStyle: { areaColor: "#1a3043", borderColor: "#365065", borderWidth: 1.25 },
      }),
      animation: false,
    });
    const camera = frameGraph(plan.graph, projection(chart, DEFAULT_ZOOM, [], true), "fit")!;
    chart.setOption({ geo: camera });
    const view = projection(chart, camera.zoom, [], true);
    target.drawImage(chart.renderToCanvas({ pixelRatio: 1 }), 0, 0);
    return { map: target.canvas, view };
  } finally {
    chart.dispose();
  }
}

export async function createReplayCanvas(plan: ReplayPlan, portrait: boolean) {
  const w = portrait ? 1080 : 1920,
    h = portrait ? 1920 : 1080;
  const ctx = surface(w, h);
  const mw = portrait ? w : 1340,
    mh = portrait ? 1170 : h;
  const mx = w - mw,
    my = portrait ? 307 : 0;
  const [{ map, view }, brand] = await Promise.all([
    basemap(plan, mw, mh),
    createShareBrand(portrait ? 80 : 72),
  ]);
  const layer = surface(mw, mh);
  const coordinates = new Map<string, Point>();
  const points = [];
  for (const node of plan.graph.nodes.values()) {
    if (node.lng == null || node.lat == null) continue;
    const [x, y] = view.project([node.lng, node.lat]);
    coordinates.set(node.id, { x, y });
    points.push({ id: node.id, name: node.name, x, y, visits: node.departures + node.arrivals, radius: 10 });
  }
  const labelScale = points.length <= 16 ? 2.9 : 2.5;
  const positions = layoutMapLabels(points, { ...view, labelScale });
  const labels = points.filter((p) => positions.has(p.id));
  const labelSize = 11 * labelScale;
  function route({ from, to }: { from: MapNode; to: MapNode }) {
    const a = coordinates.get(from.id),
      b = coordinates.get(to.id);
    const curve =
      a && b ? lineCurveness({ lng: from.lng!, lat: from.lat! }, { lng: to.lng!, lat: to.lat! }) : 0;
    return { a, b, curve, key: JSON.stringify([from.id, to.id]), from: from.id, to: to.id };
  }
  const groups = plan.steps.map((s) => s.legs.map(route));
  const sparse = plan.graph.lines.length <= 12;
  const visited = new Set<string>();
  const routes = new Map<string, { path: ReturnType<typeof route>; count: number }>();
  let committed = -1;
  function history(n: number) {
    if (committed === n) return;
    if (n < committed) {
      visited.clear();
      routes.clear();
      committed = -1;
    }
    for (let i = Math.max(0, committed); i < n; i++) {
      for (const path of groups[i]) {
        visited.add(path.from);
        visited.add(path.to);
        const prev = routes.get(path.key);
        if (prev) prev.count++;
        else routes.set(path.key, { path, count: 1 });
      }
    }
    committed = n;
    layer.drawImage(map, 0, 0);
    for (const {
      path: { a, b, curve },
      count,
    } of [...routes.values()].sort((a, b) => a.count - b.count)) {
      if (!a || !b || a === b) continue;
      const visual = mapLineVisual(count);
      layer.globalAlpha = sparse ? 0.58 + 0.42 * visual.opacity : 0.28 + 0.72 * visual.opacity;
      arc(layer, a, b, curve, 1, aqua, visual.width * (sparse ? 3.8 : 2.6));
    }
    layer.globalAlpha = 1;
    for (const id of visited) {
      const p = coordinates.get(id);
      if (p) {
        dot(layer, p, 10, night);
        dot(layer, p, 7, aqua);
      }
    }
  }
  function paint(t: number) {
    const { index, travel, finished, progress, phase } = replayFrame(plan, t);
    const step = plan.steps[index];
    history(finished ? groups.length : index);
    ctx.fillStyle = night;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(mx, my);
    ctx.drawImage(layer.canvas, 0, 0);
    const active = new Set<string>();
    if (!finished) {
      for (const { from, to, a, b, curve } of groups[index]) {
        active.add(from);
        active.add(to);
        if (!a || !b) {
          if (a || b) dot(ctx, (a ?? b)!, 10, orange);
          continue;
        }
        const head = arc(ctx, a, b, curve, travel, orange, sparse ? 10 : 7);
        dot(ctx, a, 10, orange);
        dot(ctx, b, 11, orange);
        dot(ctx, b, 7, night);
        dot(ctx, head, 22 + Math.sin(phase * Math.PI) * 10, "rgba(255,157,88,.2)");
        dot(ctx, head, 11, orange);
        dot(ctx, head, 6, ink);
      }
    }
    for (const point of labels) {
      if (!visited.has(point.id) && !active.has(point.id)) continue;
      const side = positions.get(point.id)!;
      const dx = side === "right" ? 1 : side === "left" ? -1 : 0,
        dy = side === "top" ? -1 : side === "bottom" ? 1 : 0;
      const align = dx > 0 ? "left" : dx < 0 ? "right" : "center";
      const x = point.x + dx * 28,
        y = point.y + dy * 46;
      ctx.font = "500 " + labelSize + "px " + font;
      ctx.textAlign = align;
      ctx.textBaseline = "middle";
      ctx.strokeStyle = night;
      ctx.lineWidth = 7;
      ctx.lineJoin = "round";
      ctx.strokeText(point.name, x, y);
      text(ctx, point.name, x, y, labelSize, active.has(point.id) ? ink : "#c1dfdf", mw, 500, align);
    }
    ctx.restore();
    const fade = portrait
      ? ctx.createLinearGradient(0, my, 0, my + mh)
      : ctx.createLinearGradient(mx, 0, mx + mw, 0);
    fade.addColorStop(0, night);
    fade.addColorStop(0.15, "rgba(11,19,31,0)");
    fade.addColorStop(0.85, "rgba(11,19,31,0)");
    fade.addColorStop(1, night);
    ctx.fillStyle = fade;
    ctx.fillRect(mx, my, mw, mh);
    const x = portrait ? 82 : 84,
      width = portrait ? w - x * 2 : 523;
    const top = portrait ? 137 : 107;
    ctx.drawImage(brand, x, top - brand.height / 2);
    if (finished) {
      text(ctx, plan.period, x, portrait ? 278 : 380, portrait ? 60 : 48, ink, width, 600);
    } else {
      text(ctx, step.period, x, portrait ? 235 : 324, portrait ? 47 : 38, orange, width, 600);
      text(ctx, step.title, x, portrait ? 335 : 419, portrait ? 76 : 56, ink, width, 600);
    }
    const y = portrait ? 1493 : 662;
    ctx.fillStyle = "#304859";
    ctx.fillRect(x, y, width, 5);
    ctx.fillStyle = orange;
    ctx.fillRect(x, y, width * progress, 5);
    dot(ctx, { x: x + width * progress, y: y + 2.5 }, 9, orange);
    const metrics = [
      [step.trips, "乘车次数"],
      [step.cities, "到过城市"],
      [step.days, "出发天数"],
    ] as const;
    metrics.forEach(([value, label], i) => {
      const left = x + (width * i) / 3;
      text(
        ctx,
        String(value),
        left,
        y + (portrait ? 111 : 102),
        portrait ? 76 : 61,
        i === 0 ? aqua : ink,
        width / 3 - 16,
        600,
      );
      text(ctx, label, left, y + (portrait ? 187 : 169), portrait ? 32 : 28, muted, width / 3 - 8);
    });
  }
  return { canvas: ctx.canvas, paint };
}
