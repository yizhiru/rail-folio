export type LabelRect = { x: number; y: number; width: number; height: number };
export type LabelPosition = "right" | "left" | "top" | "bottom";
export type LabelViewport = {
  width: number;
  height: number;
  zoom: number;
  project: (coordinates: [number, number]) => number[];
  obstacles?: LabelRect[];
  share?: boolean;
  labelScale?: number;
};
type LabelPoint = {
  id: string;
  name: string;
  x: number;
  y: number;
  visits: number;
  radius: number;
  priority?: boolean;
};

function overlaps(a: LabelRect, b: LabelRect, gap = 0) {
  return (
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y
  );
}

// 节点、标签只和落入相邻网格的矩形做精确碰撞检测。
class Boxes {
  private cells = new Map<number, LabelRect[]>();
  private each(rect: LabelRect, gap: number, visit: (key: number) => boolean) {
    for (let x = Math.floor((rect.x - gap) / 48); x <= Math.floor((rect.x + rect.width + gap) / 48); x++)
      for (let y = Math.floor((rect.y - gap) / 48); y <= Math.floor((rect.y + rect.height + gap) / 48); y++)
        if (visit(x * 65536 + y)) return true;
    return false;
  }
  add(rect: LabelRect) {
    this.each(rect, 0, (key) => {
      let bucket = this.cells.get(key);
      if (!bucket) this.cells.set(key, (bucket = []));
      bucket.push(rect);
      return false;
    });
  }
  hits(rect: LabelRect, gap = 0) {
    return this.each(rect, gap, (key) => this.cells.get(key)?.some((r) => overlaps(rect, r, gap)) ?? false);
  }
}

export const shareLabelScale = (count: number) => (count <= 10 ? 2.75 : 2.1);
export function layoutMapLabels(
  points: LabelPoint[],
  viewport: Omit<LabelViewport, "project">,
): Map<string, LabelPosition> {
  const { width, height, obstacles = [], share } = viewport;
  const unit = viewport.labelScale ?? (share ? shareLabelScale(points.length) : 1);
  const zoom = Math.max(1, viewport.zoom / 1.15);
  const ranked = points
    .filter((p) => p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height)
    .sort(
      (a, b) =>
        Number(!!b.priority) - Number(!!a.priority) ||
        b.visits - a.visits ||
        a.name.localeCompare(b.name, "zh-CN") ||
        a.id.localeCompare(b.id),
    );
  const budget = Math.max(
    2,
    Math.floor(((width * height) / (36000 * unit * unit)) * Math.min(2.2, Math.sqrt(zoom))),
  );
  const gap = unit * Math.max(8, 20 / Math.sqrt(zoom));
  const blocked = new Boxes(),
    placed = new Boxes(),
    nodes = new Boxes(),
    centers = new Boxes();
  for (const obstacle of obstacles) blocked.add(obstacle);
  const labels = new Map<string, LabelPosition>();
  for (const p of ranked) {
    const r = p.radius + 2 * unit;
    nodes.add({ x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r });
  }
  for (const point of ranked) {
    const { x, y, priority } = point;
    if (labels.size >= budget && !priority) break;
    const spacing = unit * Math.max(22, (point.visits >= 3 ? 55 : 72) / Math.sqrt(zoom));
    if (!priority && centers.hits({ x, y, width: 1, height: 1 }, spacing)) continue;
    const font = priority ? 14 : 11 * unit;
    const w =
      Array.from(point.name).reduce((sum, ch) => sum + font * (ch.charCodeAt(0) < 128 ? 0.65 : 1), 0) +
      (priority ? 43 : 6 * unit);
    const h = priority ? 28 : 18 * unit;
    const distance = point.radius + (priority ? 9 : 6 * unit);
    const choices: [LabelPosition, LabelRect][] = [
      ["right", { x: x + distance, y: y - h / 2, width: w, height: h }],
      ["left", { x: x - distance - w, y: y - h / 2, width: w, height: h }],
      ["top", { x: x - w / 2, y: y - distance - h, width: w, height: h }],
      ["bottom", { x: x - w / 2, y: y + distance, width: w, height: h }],
    ];
    const available = choices.filter(
      ([, box]) =>
        box.x >= 6 * unit &&
        box.y >= 6 * unit &&
        box.x + w <= width - 6 * unit &&
        box.y + h <= height - 6 * unit &&
        !blocked.hits(box, 4 * unit) &&
        !placed.hits(box, priority ? 3 : gap),
    );
    const choice = available.find(([, box]) => !nodes.hits(box)) ?? (priority ? available[0] : undefined);
    if (!choice) continue;
    labels.set(point.id, choice[0]);
    placed.add(choice[1]);
    centers.add({ x, y, width: 1, height: 1 });
  }
  return labels;
}
