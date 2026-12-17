import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import type { Station, Trip } from "../../domain/types";
import { isTauri, writeBinaryFile } from "../../data/repository";
import { Dialog } from "../Dialog";
import { replayPlan, replayRange, replayRows, type ReplayPlan } from "./replayPlan";
import { createReplayCanvas } from "./replayCanvas";
import { downloadBlob } from "./shareCard";

type Props = {
  trips: Trip[];
  stations: Station[];
  filtered?: boolean;
  year?: string;
  close: () => void;
  tabs: ReactNode;
};

function Preview({ plan, portrait }: { plan: ReplayPlan; portrait: boolean }) {
  const holder = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<Awaited<ReturnType<typeof createReplayCanvas>>>();
  const [playing, play] = useState(false);
  const [time, seek] = useState(0);
  const [error, setError] = useState("");
  const current = useRef(0);
  current.current = time;
  useEffect(() => {
    let live = true;
    const el = holder.current!;
    play(false);
    seek(0);
    setScene(undefined);
    setError("");
    void createReplayCanvas(plan, portrait)
      .then((next) => {
        if (!live) return;
        next.paint(0);
        el.replaceChildren(next.canvas);
        setScene(next);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
      el.replaceChildren();
    };
  }, [plan, portrait]);
  useEffect(() => {
    if (!scene || !playing) return;
    const start = performance.now() - current.current * 1000;
    let id = 0;
    function tick(now: number) {
      const next = Math.max(0, Math.min(plan.seconds, (now - start) / 1000));
      scene!.paint(next);
      seek(next);
      if (next >= plan.seconds) play(false);
      else id = requestAnimationFrame(tick);
    }
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [scene, playing, plan]);
  return (
    <div className="replay-preview">
      <div className="replay-frame" ref={holder} role="img" aria-label="足迹回放预览" />
      {error && <small role="alert">{error}</small>}
      <div className="replay-player">
        <button
          className="link"
          disabled={!scene}
          onClick={() => {
            if (time >= plan.seconds) seek(0);
            play(!playing);
          }}
        >
          {playing ? "暂停" : "播放"}
        </button>
        <input
          aria-label="回放进度"
          type="range"
          min={0}
          max={plan.seconds}
          step={0.04}
          value={time}
          disabled={!scene}
          onChange={(e) => {
            play(false);
            seek(e.target.valueAsNumber);
            scene?.paint(e.target.valueAsNumber);
          }}
        />
        <small>
          {Math.floor(time)} / {plan.seconds} 秒
        </small>
      </div>
    </div>
  );
}

export function ReplayDialog({ trips, stations, filtered, year, close, tabs }: Props) {
  const [period, choose] = useState(year ?? "all");
  const [start, from] = useState("");
  const [end, to] = useState("");
  const [portrait, orient] = useState(true);
  const [dates, setDates] = useState(false);
  const [city, setCity] = useState(true);
  const [duration, setDuration] = useState(0);
  const [notice, notify] = useState("");
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<{ percent: number; format: string }>();
  const [video, setVideo] = useState<{ url: string; blob: Blob; ext: string }>();
  const job = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      job.current?.abort();
    },
    [],
  );
  useEffect(
    () => () => {
      if (video) URL.revokeObjectURL(video.url);
    },
    [video],
  );
  const years = useMemo(() => [...new Set(trips.map((t) => t.date.slice(0, 4)))].sort().reverse(), [trips]);
  const range = replayRange(period, start, end);
  const error =
    period === "custom" && (!start || !end)
      ? "请选择起止日期"
      : range.start > range.end
        ? "结束日期早于开始日期"
        : "";
  const rows = useMemo(() => (error ? [] : replayRows(trips, range)), [trips, error, range.start, range.end]);
  const plan = useMemo(
    () =>
      rows.length
        ? replayPlan(rows, stations, { dates, granularity: city ? "city" : "station", duration })
        : undefined,
    [rows, stations, dates, city, duration],
  );
  const drawable = plan && plan.graph.unplotted < rows.length;
  async function generate() {
    if (!plan || job.current || !drawable) return;
    const task = new AbortController();
    job.current = task;
    setProgress({ percent: 0, format: "" });
    notify("");
    try {
      const { renderReplay } = await import("./replayVideo");
      const blob = await renderReplay(plan, portrait, task.signal, (percent, format) => {
        if (!task.signal.aborted) setProgress({ percent, format });
      });
      if (!task.signal.aborted)
        setVideo({ url: URL.createObjectURL(blob), blob, ext: blob.type === "video/mp4" ? "mp4" : "webm" });
    } catch (e) {
      if (!task.signal.aborted) notify("视频生成失败 · " + String(e));
    } finally {
      job.current = null;
      setProgress(undefined);
    }
  }
  async function saveVideo() {
    if (!video || saving) return;
    setSaving(true);
    notify("");
    try {
      const filename = "火车记-足迹回放." + video.ext;
      if (isTauri()) {
        const path = await save({
          defaultPath: filename,
          filters: [{ name: video.ext.toUpperCase(), extensions: [video.ext] }],
        });
        if (!path) return;
        await writeBinaryFile(path, new Uint8Array(await video.blob.arrayBuffer()));
        notify("视频已保存");
      } else {
        downloadBlob(video.blob, filename);
        notify("已开始下载");
      }
    } catch (e) {
      notify("视频保存失败 · " + String(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      title="分享足迹"
      close={() => {
        if (!saving) {
          job.current?.abort();
          close();
        }
      }}
    >
      {video ? (
        <>
          <video
            className="poster replay-output"
            aria-label="生成的足迹视频"
            controls
            playsInline
            src={video.url}
          />
          <div className="toolbar">
            <button disabled={saving} className="btn" onClick={() => void saveVideo()}>
              保存视频
            </button>
            <button
              className="link"
              disabled={saving}
              onClick={() => {
                setVideo(undefined);
                notify("");
              }}
            >
              调整内容
            </button>
            <small className="push">
              {video.ext.toUpperCase()} · {(video.blob.size / 1048576).toFixed(1)} MB
            </small>
          </div>
          {video.ext === "webm" && (
            <small>当前环境不支持 MP4 编码，已生成 WebM。请确认分享平台接受此格式。</small>
          )}
        </>
      ) : (
        <>
          <fieldset disabled={!!progress} className="stack">
            {tabs}
            <div className="replay-grid">
              {plan && drawable && !progress ? (
                <Preview plan={plan} portrait={portrait} />
              ) : (
                <div className="replay-empty">
                  {progress ? (
                    <div className="stack" role="status">
                      正在生成{progress.format && " " + progress.format} · {progress.percent}%
                      <progress max={100} value={progress.percent} />
                    </div>
                  ) : (
                    error ||
                    (!plan ? "这段时间没有已出行记录" : "行程缺少坐标，无法绘制足迹。请尝试其他时间段。")
                  )}
                </div>
              )}
              <div className="stack replay-settings">
                <label>
                  出发时间
                  <select value={period} onChange={(e) => choose(e.target.value)}>
                    <option value="all">{filtered ? "当前筛选结果" : "全部行程"}</option>
                    <option value="month">最近 30 天</option>
                    <option value="recent">最近一年</option>
                    {years.map((y) => (
                      <option key={y} value={y}>
                        {y} 年
                      </option>
                    ))}
                    <option value="custom">自定义日期</option>
                  </select>
                </label>
                {period === "custom" ? (
                  <div className="replay-dates">
                    <label>
                      开始日期
                      <input type="date" value={start} onChange={(e) => from(e.target.value)} />
                    </label>
                    <label>
                      结束日期
                      <input type="date" value={end} onChange={(e) => to(e.target.value)} />
                    </label>
                  </div>
                ) : (
                  range.start && (
                    <small className="muted">
                      {range.start} 至 {range.end}
                    </small>
                  )
                )}
                <div className="replay-dates">
                  <label>
                    画面比例
                    <select value={portrait ? "v" : "h"} onChange={(e) => orient(e.target.value === "v")}>
                      <option value="v">竖屏 9∶16</option>
                      <option value="h">横屏 16∶9</option>
                    </select>
                  </label>
                  <label>
                    视频时长
                    <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                      <option value="0">自动</option>
                      {[15, 30, 60].map((sec) => (
                        <option key={sec} value={sec}>
                          {sec} 秒
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="replay-choice">
                  <input type="checkbox" checked={city} onChange={(e) => setCity(e.target.checked)} />
                  仅显示城市，隐藏具体车站
                </label>
                <label className="replay-choice">
                  <input type="checkbox" checked={dates} onChange={(e) => setDates(e.target.checked)} />
                  显示具体出发日期
                </label>
                <small className="muted">
                  {filtered ? "仅限地图筛选范围 · " : ""}
                  {rows.length} 程{plan ? " · " + plan.seconds + " 秒 · 1080p" : ""}
                  {plan && plan.steps.length < rows.length && (
                    <>
                      <br />
                      按时间顺序分 {plan.steps.length} 组回放
                    </>
                  )}
                  {plan && !!plan.graph.unplotted && (
                    <>
                      <br />
                      {plan.graph.unplotted} 程缺少坐标，仅计入统计
                    </>
                  )}
                </small>
                <small className="muted">本机生成无声视频，优先导出 MP4。弧线表示起终点。</small>
              </div>
            </div>
          </fieldset>
          {progress ? (
            <button className="btn secondary" onClick={() => job.current?.abort()}>
              取消生成
            </button>
          ) : (
            <button className="btn" disabled={!drawable} onClick={() => void generate()}>
              生成视频
            </button>
          )}
        </>
      )}
      {notice && (
        <div role="status" className="notice">
          {notice}
        </div>
      )}
    </Dialog>
  );
}
