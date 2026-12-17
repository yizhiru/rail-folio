import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Station, Trip } from "../../domain/types";
import { lineScale, zoomScale, type MapGraph, type MapGranularity, type TripLine } from "../../map/buildLayers";
import { echarts, type EChartsType } from "../charts/echarts";
import {
  ensureChinaMap,
  buildMapSeries,
  mapFrame,
  mapMarks,
  nearbyRoutes,
  type PointDatum,
} from "./tripMapChart";
import { DEFAULT_ZOOM, ZOOM_RANGE, frameGraph, national, projection, type Selection } from "./mapView";

type Config = {
  trips: Trip[];
  stations: Station[];
  graph: MapGraph;
  granularity: MapGranularity;
  selection: Selection | null;
  select: (s: Selection | null) => void;
  cluster: (ids: string[]) => void;
  nearby: (lines: TripLine[]) => void;
};
type ViewMode = "auto" | "national" | "fit" | "manual";

function mount(chart: EChartsType, element: HTMLElement, setStrokeScale: (value: number) => void) {
  let config: Config;
  let mode: ViewMode = "auto";
  let zoom = DEFAULT_ZOOM,
    scale = 0;
  let timer = 0,
    frame = 0;
  chart.setOption({ ...mapFrame(), animation: false });
  const unit = () =>
    chart.convertToPixel({ geoIndex: 0 }, [110, 30])[0] - chart.convertToPixel({ geoIndex: 0 }, [100, 30])[0];
  let base = unit() / zoom;
  function readZoom() {
    return unit() / base;
  }
  function view() {
    const bounds = element.getBoundingClientRect();
    const obstacles = Array.from(
      element.parentElement!.querySelectorAll(
        ".footprint-toolbar,.footprint-controls,.footprint-legend,.footprint-note",
      ),
    ).map((node) => {
      const r = node.getBoundingClientRect();
      return { x: r.left - bounds.left, y: r.top - bounds.top, width: r.width, height: r.height };
    });
    return projection(chart, zoom, obstacles);
  }
  function update(all = false) {
    window.clearTimeout(timer);
    const { graph, trips, stations, selection, granularity } = config;
    const next = zoomScale(zoom, DEFAULT_ZOOM);
    const options = { granularity, selection, scale: next, labelViewport: view() };
    const series =
      all || next !== scale ? buildMapSeries(trips, stations, options, graph) : mapMarks(graph, options);
    chart.setOption({ series });
    if (next !== scale) setStrokeScale(lineScale(next));
    scale = next;
  }
  function frameView(reveal = false) {
    const { graph, selection } = config;
    const camera = mode === "national" ? national : mode === "manual" ? null : frameGraph(graph, view(), mode);
    if (camera) {
      chart.setOption({ geo: camera });
      zoom = camera.zoom;
    }
    if (reveal && selection) {
      const target = frameGraph(graph, view(), "selection", selection);
      if (target) {
        chart.setOption({ geo: target });
        zoom = target.zoom;
      }
    }
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = element;
    if (!w || !h || (chart.getWidth() === w && chart.getHeight() === h)) return false;
    chart.resize({ width: w, height: h, silent: true });
    base = unit() / zoom;
    return true;
  }
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (config && resize()) {
        frameView(!!config.selection && mode !== "manual");
        update();
      }
    });
  });
  observer.observe(element);
  chart.on("georoam", () => {
    mode = "manual";
    zoom = readZoom();
    // 地图引擎先平移现有图形，停下后再调整标签与聚合标记。
    window.clearTimeout(timer);
    timer = window.setTimeout(() => update(), 95);
  });
  function toggle(next: Selection | null) {
    const prev = config.selection;
    config.select(prev && next && prev.fromId === next.fromId && prev.toId === next.toId ? null : next);
  }
  chart.on("mouseover", { seriesIndex: 1 }, (p) => {
    const point = p.data as PointDatum;
    if (config.selection || point.members || !point.lineIndices.length) return;
    chart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: point.lineIndices });
  });
  chart.on("mouseout", { seriesIndex: 1 }, () => {
    chart.dispatchAction({ type: "downplay", seriesIndex: 0 });
  });
  chart.on("click", { seriesIndex: 1 }, (p) => {
    const point = p.data as PointDatum;
    if (point.members) config.cluster(point.members);
    else toggle({ fromId: point.id });
  });
  function pickLine(x: number, y: number, hit?: TripLine) {
    const choices = nearbyRoutes(config.graph, projection(chart, zoom), x, y);
    const line = hit ?? choices[0];
    if (!line) {
      if (config.selection) toggle(null);
      return;
    }
    toggle({ fromId: line.fromId, toId: line.toId });
    config.nearby(
      choices.some((candidate) => candidate.fromId === line.fromId && candidate.toId === line.toId)
        ? choices
        : [line, ...choices],
    );
  }
  chart.on("click", { seriesIndex: 0 }, (p) =>
    pickLine(p.event!.offsetX, p.event!.offsetY, p.data as TripLine),
  );
  chart.getZr().on("click", (event) => {
    if (!event.target) pickLine(event.offsetX, event.offsetY);
  });
  return {
    draw(next: Config) {
      const changed = next.graph !== config?.graph;
      const reveal = next.selection !== config?.selection;
      config = next;
      if (changed) mode = "auto";
      const resized = resize();
      if (changed || resized || reveal) frameView(!!next.selection);
      update(true);
    },
    preset(next: "fit" | "national") {
      mode = next;
      if (config.selection) config.select(null);
      frameView();
      update();
    },
    bump(factor: number) {
      mode = "manual";
      zoom = Math.max(ZOOM_RANGE.min, Math.min(ZOOM_RANGE.max, zoom * factor));
      chart.setOption({ geo: { zoom } });
      update();
    },
    dispose() {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      chart.dispose();
    },
  };
}

export function useMapCanvas(config: Config) {
  const ref = useRef<HTMLDivElement>(null);
  const [control, setControl] = useState<ReturnType<typeof mount>>();
  const [strokeScale, setStrokeScale] = useState(1);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const el = ref.current!;
    let disposed = false,
      scene: ReturnType<typeof mount> | undefined;
    setError("");
    void ensureChinaMap()
      .then(() => {
        if (disposed) return;
        scene = mount(echarts.init(el, undefined, { renderer: "canvas" }), el, setStrokeScale);
        setControl(scene);
      })
      .catch((err) => {
        if (!disposed) setError(String(err));
      });
    return () => {
      disposed = true;
      scene?.dispose();
    };
  }, [retry]);
  useLayoutEffect(() => {
    control?.draw(config);
  }, [control, config.graph, config.selection]);
  return { ref, control, strokeScale, error, retry: () => setRetry((n) => n + 1) };
}
