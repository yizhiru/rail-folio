/** 在导出分辨率下预绘一次，回放每帧只需贴图。 */
export async function createShareBrand(size: number) {
  const icon = new Image();
  icon.src = new URL("../../assets/app-icon.svg", import.meta.url).href;
  await icon.decode();

  const brand = document.createElement("canvas");
  const ctx = brand.getContext("2d");
  if (!ctx) throw new Error("无法创建分享标识");
  const name = "火车记";
  const font = `600 ${Math.round(size * 0.47)}px "PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif`;
  ctx.font = font;
  brand.width = size + Math.ceil(ctx.measureText(name).width) + 4;
  brand.height = size;
  // 去掉应用图标四周的系统留白，让可见边界与正文左侧对齐。
  const padding = Math.round((size * 100) / 1024);
  ctx.drawImage(icon, -padding, 0, size, size);
  ctx.font = font;
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#fff4e1";
  ctx.fillText(name, size, size / 2);
  return brand;
}
