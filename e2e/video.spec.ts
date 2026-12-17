import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

// 从成品读取像素，避免标识只出现在预览的 DOM 覆盖层。允许视频编码产生色差。
async function expectBrand(media: Locator, x: number, centerY: number, size: number) {
  const [icon, name] = await media.evaluate(
    (element: HTMLVideoElement | HTMLImageElement, { x, centerY, size }) => {
      const canvas = document.createElement("canvas");
      canvas.width = size * 3;
      canvas.height = size;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(element, -x, size / 2 - centerY);
      const counts = [0, 0];
      const data = ctx.getImageData(0, 0, canvas.width, size).data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 180) {
          counts[(i / 4) % canvas.width < size ? 0 : 1]++;
        }
      }
      return counts;
    },
    { x, centerY, size },
  );
  expect(icon).toBeGreaterThan(size * size * 0.08);
  expect(name).toBeGreaterThan(size * size * 0.04);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await button(page, "查看示例").click();
  await button(page, "分享足迹").click();
  await button(page, "足迹视频").click();
});

test("横竖版分享图均包含双色图标与应用名", async ({ page }) => {
  await button(page, "足迹图片").click();
  for (const layout of ["h", "v"]) {
    await page.getByLabel("分享布局").selectOption(layout);
    if (layout === "v") await page.getByLabel("分享范围").selectOption("2024");
    await button(page, "生成预览").click();
    const image = page.getByAltText("足迹图预览");
    await expect(image).toBeVisible({ timeout: 15000 });
    await expectBrand(image, 72, 88, 112);
    const download = page.waitForEvent("download");
    await button(page, "保存图片").click();
    await (await download).saveAs("test-results/footprints-" + layout + ".png");
    await button(page, "调整内容").click();
  }
});

test("按出发时间回放、调整区间、取消视频生成", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("canvas")).toBeVisible();
  await expect(dialog.getByLabel("仅显示城市，隐藏具体车站")).toBeChecked();
  await expect(dialog.getByLabel("显示具体出发日期")).not.toBeChecked();
  await button(page, "播放").click();
  await expect.poll(() => page.getByLabel("回放进度").inputValue()).not.toBe("0");
  await button(page, "暂停").click();
  const period = dialog.getByLabel("出发时间");
  await period.selectOption("recent");
  await expect(period).toHaveValue("recent");
  await period.selectOption("custom");
  await dialog.getByLabel("开始日期").fill("2024-02-10");
  await dialog.getByLabel("结束日期").fill("2024-01-01");
  await expect(button(page, "生成视频")).toBeDisabled();
  await dialog.getByLabel("结束日期").fill("2024-05-01");
  await expect(dialog).toContainText("2 程");
  await dialog.getByLabel("画面比例").selectOption("h");
  await dialog.getByLabel("视频时长").selectOption("30");
  await expect(dialog.locator("canvas")).toHaveAttribute("width", "1920");
  await button(page, "生成视频").click();
  await button(page, "取消生成").click();
  await expect(button(page, "生成视频")).toBeEnabled();
  await button(page, "足迹图片").click();
  await expect(button(page, "生成预览")).toBeEnabled();
});

test("生成可播放的本地视频并保存", async ({ page }) => {
  test.setTimeout(100000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("canvas")).toBeVisible();
  await page.screenshot({ path: "test-results/replay-options.png" });
  await button(page, "生成视频").click();
  await expect(dialog.locator("video, .notice")).toBeVisible({ timeout: 80000 });
  const video = dialog.locator("video");
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);
  const info = await video.evaluate((v: HTMLVideoElement) => ({
    w: v.videoWidth,
    h: v.videoHeight,
    d: v.duration,
  }));
  expect(info.w).toBe(1080);
  expect(info.h).toBe(1920);
  expect(info.d).toBeCloseTo(13, 0);
  await video.evaluate(
    (v: HTMLVideoElement) =>
      new Promise<void>((resolve) => {
        v.onseeked = () => resolve();
        v.currentTime = 7.8;
      }),
  );
  await expectBrand(video, 82, 137, 80);
  await page.screenshot({ path: "test-results/replay-ready.png" });
  const download = page.waitForEvent("download");
  await button(page, "保存视频").click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.(mp4|webm)$/);
  const ext = file.suggestedFilename().split(".").pop();
  const path = "test-results/footprints." + ext;
  await file.saveAs(path);
  const data = readFileSync(path);
  expect(data.length).toBeGreaterThan(10000);
  if (ext === "mp4") expect(data.toString("ascii", 4, 8)).toBe("ftyp");
  else expect(data.readUInt32BE(0)).toBe(0x1a45dfa3);
  expect(errors).toEqual([]);
});

test("缺少 WebCodecs 时用系统录制横屏视频", async ({ page }) => {
  await page.evaluate(() => Object.defineProperty(window, "VideoEncoder", { value: undefined }));
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("出发时间").selectOption("2025");
  await dialog.getByLabel("画面比例").selectOption("h");
  await dialog.getByLabel("仅显示城市，隐藏具体车站").uncheck();
  await dialog.getByLabel("显示具体出发日期").check();
  await expect(dialog).toContainText("1 程 · 6 秒");
  await button(page, "生成视频").click();
  const video = dialog.locator("video");
  await expect(video).toBeVisible({ timeout: 20000 });
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight]))
    .toEqual([1920, 1080]);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);
  await expectBrand(video, 84, 107, 72);
  await button(page, "调整内容").click();
  await expect(dialog.getByLabel("出发时间")).toHaveValue("2025");
});
