import { useEffect, useState, type ReactNode } from "react";
import { ReplayDialog } from "./ReplayDialog";
import { save } from "@tauri-apps/plugin-dialog";
import { isTauri, writeBinaryFile } from "../../data/repository";
import { summarizeTrips } from "../../stats/summarize";
import { recap } from "../../stats/recap";
import type { Trip, Station } from "../../domain/types";
import type { MapGranularity } from "../../map/buildLayers";
import { Dialog } from "../Dialog";
import { copyImageBlob, downloadBlob, renderShareCard } from "./shareCard";
const labels = ["乘车次数", "到过城市", "到过车站", "乘车时长", "总花费"];
type Props = {
  trips: Trip[];
  stations: Station[];
  granularity: MapGranularity;
  filtered?: boolean;
  year?: string;
};
export function ShareCardDialog(props: Props) {
  const [mode, set] = useState<"image" | "video">();
  const close = () => set(undefined);
  const tabs = (
    <div className="share-modes" role="group" aria-label="分享方式">
      <button aria-pressed={mode === "image"} onClick={() => set("image")}>
        足迹图片
      </button>
      <button aria-pressed={mode === "video"} onClick={() => set("video")}>
        足迹视频
      </button>
    </div>
  );
  return (
    <>
      <button className="link push" onClick={() => set("image")}>
        分享足迹
      </button>
      {mode === "image" && <Poster {...props} close={close} tabs={tabs} />}
      {mode === "video" && <ReplayDialog {...props} close={close} tabs={tabs} />}
    </>
  );
}
function Poster({
  trips,
  stations,
  year,
  granularity,
  close,
  filtered,
  tabs,
}: Props & { close: () => void; tabs: ReactNode }) {
  const [period, choose] = useState(year ?? "");
  const [start, from] = useState("");
  const [end, to] = useState("");
  const [portrait, orient] = useState(!!year);
  const [city, privacy] = useState(granularity === "city");
  const [metrics, include] = useState(labels.slice(0, 4));
  const [image, setImage] = useState<{ url: string; blob: Blob }>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image.url);
    },
    [image],
  );
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setNotice(String(e));
    } finally {
      setBusy(false);
    }
  }
  const rows = trips.filter((t) =>
    period === "custom" ? (!start || t.date >= start) && (!end || t.date <= end) : t.date.startsWith(period),
  );
  async function generate() {
    const stats = summarizeTrips(rows, stations);
    const r = recap(rows, stations, trips, period);
    const dates = rows.map((t) => t.date).sort();
    const highlights = city
      ? ["首程日期　" + dates[0], "最近出行　" + dates[dates.length - 1]]
      : ["第一程　" + r.first, "最近一程　" + r.last];
    if (rows.length === 1) highlights.pop();
    if (period && period !== "custom")
      highlights.push("最忙月份　" + r.busiest, ...(filtered ? [] : [r.change]));
    highlights.push("跨夜行程　" + r.nights + " 程");
    const blob = await renderShareCard(rows, stations, stats, city ? "city" : "station", {
      metrics,
      portrait,
      period: period === "custom" ? [start || dates[0], end || dates[dates.length - 1]].join(" — ") : period,
      highlights,
    });
    setImage({ blob, url: URL.createObjectURL(blob) });
  }
  async function saveImage() {
    if (!image) return;
    const filename = "火车记-足迹.png";
    if (isTauri()) {
      const path = await save({ defaultPath: filename, filters: [{ name: "PNG", extensions: ["png"] }] });
      if (!path) return;
      await writeBinaryFile(path, new Uint8Array(await image.blob.arrayBuffer()));
    } else downloadBlob(image.blob, filename);
    setNotice("已保存图片");
  }
  return (
    <Dialog
      title="分享足迹"
      close={() => {
        if (!busy) close();
      }}
    >
      {image ? (
        <>
          <div className="toolbar">
            <button className="btn" disabled={busy} onClick={() => void run(saveImage)}>
              保存图片
            </button>
            <button
              className="btn secondary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await copyImageBlob(image.blob);
                  setNotice("已复制");
                })
              }
            >
              复制图片
            </button>
            <button
              className="link"
              disabled={busy}
              onClick={() => {
                setNotice("");
                setImage(undefined);
              }}
            >
              调整内容
            </button>
          </div>
          <img className="poster" alt="足迹图预览" src={image.url} />
        </>
      ) : (
        <>
          <fieldset disabled={busy} className="stack">
            {tabs}
            <div className="toolbar">
              <select aria-label="分享范围" value={period} onChange={(e) => choose(e.target.value)}>
                <option value="">{filtered ? "当前筛选结果" : "全部年份"}</option>
                {[...new Set(trips.map((t) => t.date.slice(0, 4)))]
                  .sort()
                  .reverse()
                  .map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                <option value="custom">自定义日期</option>
              </select>
              <select
                aria-label="分享布局"
                value={portrait ? "v" : "h"}
                onChange={(e) => orient(e.target.value === "v")}
              >
                <option value="h">横版地图</option>
                <option value="v">竖版回顾</option>
              </select>
            </div>
            {period === "custom" && (
              <div className="toolbar">
                <input type="date" aria-label="开始" value={start} onChange={(e) => from(e.target.value)} />至
                <input type="date" aria-label="结束" value={end} onChange={(e) => to(e.target.value)} />
              </div>
            )}
            <div className="toolbar">
              {labels.map((l) => (
                <label key={l}>
                  <input
                    type="checkbox"
                    checked={metrics.includes(l)}
                    onChange={(e) =>
                      include(e.target.checked ? [...metrics, l] : metrics.filter((x) => x !== l))
                    }
                  />
                  {l}
                </label>
              ))}
            </div>
            <label>
              <input type="checkbox" checked={city} onChange={(e) => privacy(e.target.checked)} />
              仅显示城市，隐藏具体车站
            </label>
            <small>
              {filtered ? "仅限地图筛选范围 · " : ""}
              {rows.length} 程{portrait ? " · 竖版包含首程和最近出行日期" : ""}
            </small>
            <button
              className="btn"
              disabled={!rows.length || busy || !metrics.length}
              onClick={() => void run(generate)}
            >
              {busy ? "正在生成…" : "生成预览"}
            </button>
          </fieldset>
        </>
      )}
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}
    </Dialog>
  );
}
