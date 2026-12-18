import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
const stations: { id: string; name: string; city: string }[] = JSON.parse(
  readFileSync("src/assets/stations.json", "utf8"),
);
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const click = (page: Page, name: string) => button(page, name).click();
const names =
  "上海虹桥 苏州 无锡 常州 镇江 南京南 昆山南 杭州东 嘉兴南 湖州 宁波 绍兴北 合肥南 扬州东 南通 金华 义乌".split(
    " ",
  );
const points = names.map((name) => stations.find((s) => s.name === name)!);
function dense() {
  const trips: object[] = [];
  function add(a: number, b: number, n: number) {
    const f = points[a].id,
      t = points[b].id;
    for (let i = 0; i < n; i++) {
      const id = String(trips.length + 1),
        trainNo = "G" + id,
        date = "2025-10-" + String(i + 1).padStart(2, "0");
      trips.push({
        id,
        date,
        trainNo,
        fromStationId: f,
        toStationId: t,
        source: "manual",
        fingerprint: [date, trainNo, f, t].join("|"),
        ...(a === 0 && b === 7
          ? {
              journey: "江南",
              tags: "假期,旅行",
              ticketPrice: 80,
              departureTime: "08:00",
              arrivalTime: "09:00",
            }
          : {}),
      });
    }
  }
  for (let i = 1; i < points.length; i++) {
    add(0, i, i === 7 ? 20 : 1 + (i % 5));
    add(i, 0, i === 7 ? 16 : 1 + (i % 3));
    if (i !== 7) add(7, i, 2);
    if (i !== 5) add(5, i, 1);
  }
  return trips;
}
async function load(page: Page) {
  await page.addInitScript(
    (trips) =>
      localStorage.setItem("rail-folio-archive", JSON.stringify({ version: 5, customStations: [], trips })),
    dense(),
  );
  await page.goto("/");
  await expect(button(page, "聚焦足迹")).toBeEnabled();
}
test("密集区域自动取景、选中、换向与分享", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await load(page);
  const map = page.locator(".explorer");
  await expect(map.locator(".footprint-legend li")).toHaveText(["1 次", "2 次", "5 次", "20 次"]);
  const widths = await map.locator(".footprint-canvas").evaluate(async (el) => {
    const { echarts } = await import("/src/ui/charts/echarts.ts");
    const { series } = echarts.getInstanceByDom(el).getOption();
    return Object.fromEntries(
      series[0].data.map((line: { count: number; lineStyle: { width: number } }) => [
        line.count,
        line.lineStyle.width,
      ]),
    );
  });
  expect(widths[20]).toBeGreaterThan(widths[16]);
  expect(widths[2]).toBeGreaterThan(widths[1]);
  const sample = map.locator(".footprint-legend line").last();
  expect(Number(await sample.getAttribute("stroke-width"))).toBeCloseTo(widths[20]);
  await map.screenshot({ path: "test-results/dense.png" });

  await click(page, "上海虹桥 → 杭州东");
  const panel = page.getByLabel("足迹详情");
  await expect(panel).toContainText("20 程");
  await expect(panel).toContainText("1600 元");
  await map.screenshot({ path: "test-results/dense-route.png" });
  await click(page, "返程 16 程 ↔");
  await expect(panel).toContainText("杭州东 → 上海虹桥");
  await click(page, "关闭详情");
  await click(page, "复位");
  await map.screenshot({ path: "test-results/dense-national.png" });
  await click(page, "聚焦足迹");
  await click(page, "分享足迹");
  await click(page, "生成预览");
  const preview = page.getByAltText("足迹图预览");
  await expect(preview).toBeVisible({ timeout: 15000 });
  await preview.screenshot({ path: "test-results/dense-share.png" });
  expect(errors).toEqual([]);
});
test("全屏下筛选、统计与分享范围一致，退出恢复导航", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 });
  await load(page);
  await click(page, "全屏地图");
  await expect(page.locator(".explorer")).toHaveCSS("height", "640px");
  await click(page, "筛选足迹");
  const fields = page.locator(".map-fields");
  await fields.getByLabel("标签").selectOption("假期");
  await fields.getByRole("combobox", { name: "旅行", exact: true }).selectOption("江南");
  await fields.getByLabel("线路频率").selectOption("repeat");
  await fields.getByLabel("结束日期").fill("2025-10-08");
  await expect(page.getByText("8 / 155 程")).toBeVisible();
  await page.screenshot({ path: "test-results/map-filters.png" });
  await click(page, "应用筛选");
  await expect(button(page, "筛选足迹")).toContainText("8 程");
  await page.screenshot({ path: "test-results/map-full.png" });
  await click(page, "分享足迹");
  await expect(page.getByText(/仅限地图筛选范围 · 8 程/)).toBeVisible();
  await click(page, "足迹视频");
  const share = page.getByRole("dialog", { name: "分享足迹" });
  await expect(share).toContainText("仅限地图筛选范围 · 8 程");
  await share.getByLabel("画面比例").selectOption("h");
  await expect(share.locator("canvas")).toHaveAttribute("width", "1920");
  await page.screenshot({ path: "test-results/replay-filtered.png" });
  await page.keyboard.press("Escape");
  await expect(button(page, "退出全屏")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("navigation")).toBeVisible();
  await expect(page.locator(".cards .value").first()).toHaveText("8");
  await click(page, "清除地图筛选");
  await expect(page.locator(".cards .value").first()).toHaveText("155");
});
test("筛选无结果可恢复，年度回顾与总览互不污染", async ({ page }) => {
  await load(page);
  await click(page, "年度回顾");
  await click(page, "筛选足迹");
  await page.locator(".map-fields").getByLabel("车型").selectOption("Z");
  await click(page, "应用筛选");
  await expect(page.getByText("没有符合条件的已出行记录")).toBeVisible();
  await click(page, "清除地图筛选");
  await expect(page.locator(".cards .value").first()).toHaveText("155");
  await click(page, "总览");
  await expect(button(page, "筛选足迹")).toHaveAttribute("aria-pressed", "false");
});

async function mapTarget(page: Page, kind: "point" | "arc") {
  return page.locator(".footprint-canvas").evaluate(async (el, kind) => {
    const { echarts } = await import("/src/ui/charts/echarts.ts");
    const chart = echarts.getInstanceByDom(el);
    const { series } = chart.getOption();
    const pixel = (v: number[]) => chart.convertToPixel({ geoIndex: 0 }, v.slice(0, 2));
    if (kind === "arc") {
      const l = series[0].data.find(
        (d: { fromName: string; toName: string }) => d.fromName === "上海" && d.toName === "杭州",
      );
      const [x, y] = pixel(l.coords[0]),
        [u, v] = pixel(l.coords[1]);
      const t = 0.28,
        k = 2 * t * (1 - t) * l.lineStyle.curveness;
      return { x: x + (u - x) * t + (v - y) * k, y: y + (v - y) * t - (u - x) * k };
    }
    const point = series[1].data.find((d: { name: string }) => d.name === "上海");
    const [x, y] = pixel(point.value);
    return { x, y };
  }, kind);
}
test("画布可点选线路和城市并清除选择", async ({ page }) => {
  await load(page);
  const canvas = page.locator(".footprint-canvas");
  const info = page.getByLabel("足迹详情");
  await canvas.click({ position: await mapTarget(page, "arc") });
  await expect(info).toContainText("上海 → 杭州");
  await click(page, "放大地图");
  await expect(info).toContainText("20 程");
  await canvas.click({ position: { x: (await canvas.boundingBox())!.width - 30, y: 100 } });
  await expect(info).toBeHidden();
  await click(page, "聚焦足迹");
  await canvas.click({ position: await mapTarget(page, "point") });
  await expect(info).toContainText("往来城市");
  await expect(info).toContainText("上海虹桥");
  await info.getByRole("button", { name: "去 20", exact: true }).click();
  await expect(info).toContainText("上海 → 杭州");
});
test("全国视野保留每个地点，放大补充地名，点击直接查看详情", async ({ page }) => {
  await load(page);
  const canvas = page.locator(".footprint-canvas");
  const markers = () =>
    canvas.evaluate(async (el) => {
      const { echarts } = await import("/src/ui/charts/echarts.ts");
      const data = echarts.getInstanceByDom(el).getOption().series[1].data;
      return data.map((d: { id: string; label: { show: boolean; position: string } }) => ({
        id: d.id,
        visible: d.label.show,
        position: d.label.position,
      }));
    });
  const focused = await markers();
  await click(page, "复位");
  const national = await markers();
  await page.locator(".explorer").screenshot({ path: "test-results/dense-cities-national.png" });
  expect(national.map((p) => p.id)).toEqual(focused.map((p) => p.id));
  expect(national.every((p) => p.position !== "inside")).toBe(true);
  expect(national).toHaveLength(new Set(points.map((p) => p.city)).size);
  expect(focused.filter((p) => p.visible).length).toBeGreaterThan(national.filter((p) => p.visible).length);
  await canvas.click({ position: await mapTarget(page, "point") });
  await expect(page.getByLabel("足迹详情")).toContainText("上海虹桥");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await click(page, "复位");
  await click(page, "车站");
  await click(page, "复位");
  expect(await markers()).toHaveLength(points.length);
});
test("滚轮与拖动后保留视野和数据，复位与聚焦可以往返", async ({ page }) => {
  await load(page);
  const canvas = page.locator(".footprint-canvas");
  const { x, y, width, height } = (await canvas.boundingBox())!;
  const center = { x: x + width / 2, y: y + height / 2 };
  const state = () =>
    canvas.evaluate(async (el) => {
      const { echarts } = await import("/src/ui/charts/echarts.ts");
      const chart = echarts.getInstanceByDom(el);
      const { geo, series } = chart.getOption();
      return {
        zoom: geo[0].zoom,
        x: chart.convertToPixel({ geoIndex: 0 }, [120, 31])[0],
        lines: series[0].data.length,
      };
    });
  const start = await state();
  expect(start.zoom).toBeGreaterThan(2);
  await page.mouse.move(center.x, center.y);
  await page.mouse.wheel(0, 200);
  await expect.poll(async () => (await state()).zoom).toBeLessThan(start.zoom);
  const zoomed = await state();
  await page.mouse.down();
  await page.mouse.move(center.x + 90, center.y - 25, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await state()).x).toBeGreaterThan(zoomed.x + 70);
  await click(page, "全屏地图");
  await expect.poll(async () => (await state()).zoom).toBeCloseTo(zoomed.zoom);
  await click(page, "退出全屏");
  await click(page, "复位");
  await expect.poll(async () => (await state()).zoom).toBeCloseTo(1.15);
  await click(page, "聚焦足迹");
  await expect.poll(async () => (await state()).zoom).toBeCloseTo(start.zoom);
  expect((await state()).lines).toBe(start.lines);
});
