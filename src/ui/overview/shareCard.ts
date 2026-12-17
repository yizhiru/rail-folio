import type { DurationSegment } from "../../domain/duration";
import type { Station, Trip } from "../../domain/types";
import type { MapGranularity } from "../../map/buildLayers";
import type { OverviewStats } from "../../stats/summarize";
import { echarts } from "../charts/echarts";
import { buildMapGraph } from "../../map/buildLayers";
import { buildMapSeries, ensureChinaMap, mapFrame } from "../map/tripMapChart";
import { frameGraph, projection, DEFAULT_ZOOM } from "../map/mapView";
import { shareFooterStats } from "./shareStats";
import { createShareBrand } from "./shareBrand";

/** 两种版式共用同一地图画布，按可绘制地点自动取景。 */
export const SHARE_WIDTH = 2160;
export const SHARE_HEIGHT = 1960;
const FOOTER_HEIGHT = 300;
const MAP_HEIGHT = SHARE_HEIGHT - FOOTER_HEIGHT;
const FONT = '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", sans-serif';
const NUM_FONT = '"Avenir Next", "Segoe UI", "Helvetica Neue", sans-serif';

function waitForChartFinished(chart: ReturnType<typeof echarts.init>): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("地图渲染超时")), 12000);
    chart.on("finished", () => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("地图导出失败"));
    image.src = src;
  });
}

async function renderMapImage(
  trips: Trip[],
  stations: Station[],
  granularity: MapGranularity,
  headerWidth: number,
): Promise<HTMLImageElement> {
  await ensureChinaMap();
  const host = document.createElement("div");
  host.style.cssText = `width:${SHARE_WIDTH}px;height:${MAP_HEIGHT}px;position:fixed;left:-99999px;top:0;`;
  document.body.appendChild(host);
  // 画布本身就是目标像素，不再叠一层 devicePixelRatio，避免发糊。
  const chart = echarts.init(host, undefined, { renderer: "canvas", devicePixelRatio: 1 });
  try {
    const graph = buildMapGraph(trips, stations, granularity);
    chart.setOption({ ...mapFrame(true, { roam: false }), animation: false });
    const view = projection(chart, DEFAULT_ZOOM, [], true);
    const camera = frameGraph(graph, view, "fit")!;
    chart.setOption({ geo: camera });
    const labelViewport = projection(
      chart,
      camera.zoom,
      [{ x: 0, y: 0, width: headerWidth, height: 160 }],
      true,
    );
    const finished = waitForChartFinished(chart);
    chart.setOption({
      series: buildMapSeries(trips, stations, { granularity, share: true, labelViewport }, graph),
    });
    await finished;
    return loadImage(
      chart.getDataURL({
        type: "png",
        pixelRatio: 1,
        backgroundColor: "#0b1018",
      }),
    );
  } finally {
    chart.dispose();
    host.remove();
  }
}

function fitValueFont(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, size: number): string {
  let current = size;
  while (current > 36) {
    ctx.font = `600 ${current}px ${FONT}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    current -= 2;
  }
  return `600 ${current}px ${FONT}`;
}

function durationGap(size: number, kind: "pair" | "unit"): number {
  return size * (kind === "pair" ? 0.22 : 0.12);
}

function measureDuration(ctx: CanvasRenderingContext2D, parts: DurationSegment[], size: number): number {
  const unitSize = Math.round(size * 0.42);
  let width = 0;
  parts.forEach((part, index) => {
    if (index > 0) width += durationGap(size, "pair");
    ctx.font = `600 ${size}px ${NUM_FONT}`;
    width += ctx.measureText(String(part.amount)).width;
    width += durationGap(size, "unit");
    ctx.font = `500 ${unitSize}px ${FONT}`;
    width += ctx.measureText(part.unit).width;
  });
  return width;
}

function fitDurationSize(ctx: CanvasRenderingContext2D, parts: DurationSegment[], maxWidth: number): number {
  let size = 72;
  while (size > 36 && measureDuration(ctx, parts, size) > maxWidth) size -= 2;
  return size;
}

function drawDuration(
  ctx: CanvasRenderingContext2D,
  parts: DurationSegment[],
  centerX: number,
  y: number,
  maxWidth: number,
): void {
  const size = fitDurationSize(ctx, parts, maxWidth);
  const unitSize = Math.round(size * 0.42);
  let x = centerX - measureDuration(ctx, parts, size) / 2;
  ctx.textAlign = "left";
  parts.forEach((part, index) => {
    if (index > 0) x += durationGap(size, "pair");
    ctx.fillStyle = "#ece7dc";
    ctx.font = `600 ${size}px ${NUM_FONT}`;
    const amount = String(part.amount);
    ctx.fillText(amount, x, y);
    x += ctx.measureText(amount).width + durationGap(size, "unit");
    ctx.fillStyle = "#6ea8c9";
    ctx.font = `500 ${unitSize}px ${FONT}`;
    ctx.fillText(part.unit, x, y);
    x += ctx.measureText(part.unit).width;
  });
}

export type PosterOptions = { portrait: boolean; metrics: string[]; period: string; highlights: string[] };
function paintFooter(ctx: CanvasRenderingContext2D, stats: OverviewStats, options?: PosterOptions): void {
  const w = SHARE_WIDTH;
  const footerTop = MAP_HEIGHT;

  ctx.fillStyle = "#0b1018";
  ctx.fillRect(0, footerTop, w, FOOTER_HEIGHT);

  ctx.strokeStyle = "rgba(210, 122, 58, 0.45)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(72, footerTop + 28);
  ctx.lineTo(w - 72, footerTop + 28);
  ctx.stroke();

  const items = [{ label: "乘车次数", value: String(stats.tripCount) }, ...shareFooterStats(stats)].filter(
    (item) => !options || options.metrics.includes(item.label),
  );
  if (!items.length) return;
  const col = (w - 144) / items.length;
  const valueY = footerTop + 148;
  const labelY = footerTop + 214;
  items.forEach((item, index) => {
    const x = 72 + col * index + col / 2;
    ctx.textAlign = "center";
    if (item.label === "乘车时长" && !stats.timedTripCount) {
      ctx.fillStyle = "#ece7dc";
      ctx.font = `600 60px ${FONT}`;
      ctx.fillText("—", x, valueY);
    } else if (item.duration) {
      drawDuration(ctx, item.duration, x, valueY, col - 28);
    } else {
      ctx.fillStyle = "#ece7dc";
      ctx.font = fitValueFont(ctx, item.value, col - 28, 72);
      ctx.fillText(item.value, x, valueY);
    }
    ctx.textAlign = "center";
    ctx.fillStyle = "#9aa6b5";
    ctx.font = `400 26px ${FONT}`;
    const count =
      item.label === "乘车时长"
        ? stats.timedTripCount
        : item.label === "总花费"
          ? stats.pricedTripCount
          : stats.tripCount;
    ctx.fillText(item.label + (count < stats.tripCount ? ` (${count}/${stats.tripCount})` : ""), x, labelY);
  });
}

export async function renderShareCard(
  trips: Trip[],
  stations: Station[],
  stats: OverviewStats,
  granularity: MapGranularity,
  options?: PosterOptions,
): Promise<Blob> {
  const brand = await createShareBrand(112);
  const periodX = 72 + brand.width + 40;
  const periodWidth = options?.period ? 460 : 0;
  const mapImage = await renderMapImage(trips, stations, granularity, periodX + periodWidth);
  const canvas = document.createElement("canvas");
  canvas.width = SHARE_WIDTH;
  canvas.height = options?.portrait ? 2880 : SHARE_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#0b1018";
  ctx.fillRect(0, 0, SHARE_WIDTH, canvas.height);
  ctx.drawImage(mapImage, 0, 0, SHARE_WIDTH, MAP_HEIGHT);
  ctx.drawImage(brand, 72, 32);
  if (options?.period) {
    ctx.save();
    ctx.fillStyle = "#abbfcf";
    ctx.font = `500 32px ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.fillText(options.period, periodX, 88, periodWidth);
    ctx.restore();
  }
  paintFooter(ctx, stats, options);
  if (options?.portrait) {
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `500 48px ${FONT}`;
    ctx.fillStyle = "#ece7dc";
    const gap = Math.min(180, (canvas.height - SHARE_HEIGHT) / (options.highlights.length + 1));
    const firstY = (canvas.height + SHARE_HEIGHT - (options.highlights.length - 1) * gap) / 2;
    options.highlights.forEach((line, i) => ctx.fillText(line, 100, firstY + i * gap, 1950));
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("图片生成失败"));
    }, "image/png");
  });
  return blob;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function copyImageBlob(blob: Blob): Promise<void> {
  if (!navigator.clipboard?.write) {
    throw new Error("当前环境不支持复制图片，请改用保存");
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}
