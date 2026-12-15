import { expect, test, type Page } from "@playwright/test";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const click = (page: Page, name: string) => button(page, name).click();
const line = "2024-05-01 G1 上海虹桥 北京南 08:00 12:30";
async function textDraft(page: Page) {
  await click(page, "添加行程");
  await click(page, "粘贴文本");
  await page
    .getByLabel("行程文本")
    .fill([line, line + " 二等座", "2099-03-01 D78 杭州东 厦门北 07:00 10:00"].join("\n"));
  await click(page, "解析预览");
}
test.beforeEach(async ({ page }) => {
  await page.goto("/");
});
test("示例不写入，地图联动、回顾和分享", async ({ page }) => {
  await click(page, "查看示例");
  await expect(page.getByText("已统计 4 / 6 程")).toBeVisible();
  await expect(button(page, "聚焦足迹")).toBeEnabled();
  await expect(page.locator(".footprint-canvas canvas").last()).toBeVisible();
  await page.screenshot({ path: "test-results/overview.png" });
  await click(page, "聚焦足迹");
  await click(page, "复位");
  await click(page, "北京南 → 天津");
  await page.screenshot({ path: "test-results/route.png" });
  await click(page, "查看全部行程");
  await expect(page.getByText("1 条", { exact: true })).toBeVisible();
  await click(page, "年度回顾");
  await expect(page.getByText("第一程")).toBeVisible();
  await page.screenshot({ path: "test-results/year.png" });
  await click(page, "分享足迹");
  await expect(page.getByRole("checkbox", { name: "总花费" })).not.toBeChecked();
  await click(page, "生成预览");
  await expect(page.getByAltText("足迹图预览")).toBeVisible({ timeout: 15000 });
  await page.screenshot({ path: "test-results/poster.png" });
  await click(page, "关闭");
  await click(page, "退出示例");
  await page.reload();
  await expect(button(page, "查看示例")).toBeVisible();
});
test("草稿跨页、同批合并、统计范围、搜索、删除撤销和回收站", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 });
  await textDraft(page);
  await click(page, "总览");
  await click(page, "添加行程");
  await expect(button(page, "确认导入（2）")).toBeVisible();
  await page.screenshot({ path: "test-results/drafts.png" });
  await click(page, "确认导入（2）");
  await expect(button(page, "待出行 1 程")).toBeVisible();
  await click(page, "行程");
  await page.getByLabel("搜索行程").fill("g1");
  await expect(page.getByText("二等座")).toBeVisible();
  await page.getByLabel("搜索行程").fill("beijingnan");
  await expect(page.getByText("二等座")).toBeVisible();
  await click(page, "重置");
  await page.screenshot({ path: "test-results/trips.png" });
  await page.getByText("二等座").click();
  await click(page, "删除");
  await click(page, "撤销删除");
  await expect(page.getByText("二等座")).toBeVisible();
  await page.getByLabel("全选").check();
  await click(page, "删除选中");
  await click(page, "确认删除");
  await expect(page.getByText("已移入回收站 2 条")).toBeVisible();
  await page.reload();
  await click(page, "设置");
  await expect(page.getByText("回收站 · 2")).toBeVisible();
  await button(page, "恢复").first().click();
  await expect(page.getByText("回收站 · 1")).toBeVisible();
});
test("CSV 校验、JSON 备份恢复、历史备份", async ({ page }) => {
  await click(page, "添加行程");
  await click(page, "导入文件");
  const upload = (content: string) =>
    page
      .locator("input[type=file]")
      .setInputFiles({ name: "trips.csv", mimeType: "text/csv", buffer: Buffer.from(content) });
  await upload("日期,车次\n2024-01-01,G1");
  await expect(page.getByText(/表头缺少/)).toBeVisible();
  await upload("日期,车次,出发站,到达站\n2024-01-01,G1,杭州东,南京南");
  await click(page, "合并行程");
  await click(page, "设置");
  const download = page.waitForEvent("download");
  await click(page, "完整备份 JSON");
  const json = await (await download).path();
  await click(page, "行程");
  await page.getByText("杭州东 → 南京南").click();
  await click(page, "删除");
  await click(page, "设置");
  await page.locator("input[type=file]").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: await (await import("node:fs/promises")).readFile(json),
  });
  await page.getByText("恢复整个档案").click();
  await click(page, "确认替换当前档案");
  await expect(page.getByText("乘车次数")).toBeVisible();
  await click(page, "设置");
  await expect(page.getByText(/恢复前$/)).toBeVisible();
});
test("新版本档案只读", async ({ page }) => {
  await page.evaluate(() =>
    localStorage.setItem("rail-folio-archive", JSON.stringify({ version: 999, trips: [] })),
  );
  await page.reload();
  await expect(page.getByText(/只读模式/)).toBeVisible();
  await expect(button(page, "添加行程")).toBeDisabled();
});
for (const width of [960, 1280])
  test("窗口布局 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 960 ? 640 : 840 });
    await expect(button(page, "查看示例")).toBeVisible();
    await page.screenshot({ path: "test-results/welcome-" + width + ".png" });
    await click(page, "手动添加");
    await expect(button(page, "保存行程")).toBeVisible();
    await page.screenshot({ path: "test-results/manual-" + width + ".png" });
    for (const name of ["行程", "总览", "设置"]) {
      await click(page, name);
      await expect(page.locator("main")).not.toContainText("正在加载");
      expect(await page.locator("main").evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    }
  });
test("编辑重复记录可取消或合并，待出行和取消不计入足迹", async ({ page }) => {
  await textDraft(page);
  await click(page, "确认导入（2）");
  await click(page, "行程");
  await page.getByText("D78", { exact: true }).click();
  await click(page, "编辑");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("日期", { exact: true }).fill("2024-05-01");
  await dialog.getByLabel("车次", { exact: true }).fill("G1");
  await dialog.getByLabel("出发站", { exact: true }).fill("上海虹桥");
  await dialog.getByLabel("到达站", { exact: true }).fill("北京南");
  await dialog.getByLabel("票价（元，选填）").fill("50");
  await click(page, "保存修改");
  await click(page, "取消合并");
  await click(page, "保存修改");
  await click(page, "确认合并");
  await expect(page.getByText("1 条", { exact: true })).toBeVisible();
  await page.getByText("二等座").click();
  await click(page, "编辑");
  await page.getByLabel("出行状态").selectOption("cancelled");
  await click(page, "保存修改");
  await click(page, "总览");
  await expect(page.getByText("还没有已出行的记录")).toBeVisible();
});

test("生成匿名 OCR 测试票面", async ({ page }) => {
  await page.setContent(
    '<main style="font:42px/2 sans-serif;padding:48px;background:white;color:black;width:840px">上海虹桥站　 G123　 南京南站<br>2024年02月10日 09:00开<br>二等座　票价 144.50元</main>',
  );
  await page.locator("main").screenshot({ path: "test-results/ticket.png" });
});

test("大量记录仅挂载可见行，切页保留筛选", async ({ page }) => {
  await page.evaluate(() => {
    const trips = Array.from({ length: 3000 }, (_, i) => ({
      id: String(i),
      date: "2024-01-22",
      trainNo: "G" + i,
      fromStationId: "AOH",
      toStationId: "NKH",
      fingerprint: "2024-01-22|G" + i + "|AOH|NKH",
    }));
    localStorage.setItem("rail-folio-archive", JSON.stringify({ version: 5, trips, customStations: [] }));
  });
  await page.reload();
  await click(page, "行程");
  await expect(page.getByText("3000 条", { exact: true })).toBeVisible();
  expect(await page.locator(".journey").count()).toBeLessThan(40);
  await page.getByLabel("搜索行程").fill("G2999");
  await click(page, "设置");
  await click(page, "行程");
  await expect(page.getByText("1 条", { exact: true })).toBeVisible();
  await expect(page.getByText("G2999")).toBeVisible();
});
test("原始文本和已解析草稿都能跨页保留", async ({ page }) => {
  await textDraft(page);
  await click(page, "设置");
  await click(page, "添加行程");
  await expect(page.getByLabel("行程文本")).toHaveValue(new RegExp("G1"));
  await expect(button(page, "确认导入（2）")).toBeVisible();
});
test("损坏档案不会覆盖原始数据", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("rail-folio-archive", "{bad"));
  await page.reload();
  await expect(page.getByText(/只读模式/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("rail-folio-archive"))).toBe("{bad");
});

test("旧版示例不参与统计，清理可撤销", async ({ page }) => {
  await page.evaluate(() => {
    const trips = [
      {
        id: "demo",
        date: "2024-01-22",
        trainNo: "G123",
        fromStationId: "AOH",
        toStationId: "NKH",
        source: "demo",
      },
    ];
    localStorage.setItem("rail-folio-archive", JSON.stringify({ version: 4, trips, customStations: [] }));
  });
  await page.reload();
  await expect(page.getByText("开始记录你的铁路足迹")).toBeVisible();
  await click(page, "管理示例");
  await click(page, "清理旧版示例");
  await click(page, "确认清理");
  await expect(page.getByText("回收站 · 1")).toBeVisible();
  await click(page, "撤销删除");
  await expect(page.getByText("回收站 · 0")).toBeVisible();
});
test("重新解析文本需确认，防止草稿被无意替换", async ({ page }) => {
  await textDraft(page);
  await page.getByLabel("行程文本").fill(line);
  await click(page, "解析预览");
  await click(page, "取消");
  await expect(button(page, "确认导入（2）")).toBeVisible();
  await click(page, "解析预览");
  await click(page, "重新解析");
  await expect(button(page, "确认导入（1）")).toBeVisible();
});

test("批量文本分页核对，跨页导入", async ({ page }) => {
  await click(page, "添加行程");
  await click(page, "粘贴文本");
  await page
    .getByLabel("行程文本")
    .fill(Array.from({ length: 65 }, (_, i) => line.replace("G1", "G" + (i + 1))).join("\n"));
  await click(page, "解析预览");
  await expect(page.locator(".draft-row")).toHaveCount(30);
  await click(page, "下一页");
  await click(page, "下一页");
  await expect(page.locator(".draft-row")).toHaveCount(5);
  await click(page, "确认导入（65）");
  await click(page, "行程");
  await expect(page.getByText("65 条", { exact: true })).toBeVisible();
});

test("手动录入旅行标签与编辑、筛选", async ({ page }) => {
  await click(page, "手动添加");
  for (const [name, value] of [
    ["日期", "2024-02-01"],
    ["车次", "G1"],
    ["出发站", "上海虹桥"],
    ["到达站", "北京南"],
  ]) {
    await page.getByLabel(name, { exact: true }).fill(value);
  }
  await page.getByText("旅行分组与标签").click();
  await page.getByLabel("旅行名称").fill("华北之行");
  await page.getByLabel("自定义标签").fill("周末，假期");
  await click(page, "保存行程");
  await expect(page.getByText("乘车次数")).toBeVisible();
  await click(page, "行程");
  await page.getByText("更多筛选").click();
  await page.getByLabel("旅行", { exact: true }).selectOption("华北之行");
  await page.getByLabel("标签", { exact: true }).selectOption("假期");
  await page.getByText("上海虹桥 → 北京南").click();
  await expect(page.getByRole("dialog")).toContainText("周末，假期");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
