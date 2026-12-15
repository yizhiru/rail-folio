import { useEffect, useMemo, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { ArchiveState } from "./useArchive";
import type { Archive } from "../domain/types";
import { localMinute } from "../domain/status";
import { archiveInfo, isTauri, readHistory, readTextFile, writeTextFile } from "../data/repository";
import { parseImportText } from "../data/tripsCsv";
import { exportArchive } from "./exportArchive";
import { Dialog } from "./Dialog";
import { fillMissingTripFields } from "../domain/tripFill";
import { allStations } from "../assets/stations";

function differences(current: Archive, next: Archive) {
  const original = new Map(current.trips.filter((t) => t.source !== "demo").map((t) => [t.fingerprint, t]));
  const seen = new Map(original);
  let demos = 0;
  const added = new Set<string>(),
    filled = new Set<string>(),
    keys = new Set<string>();
  for (const trip of next.trips) {
    const key = trip.fingerprint;
    keys.add(key);
    if (trip.source === "demo") {
      demos++;
      continue;
    }
    const previous = seen.get(key);
    if (!previous) {
      seen.set(key, trip);
      added.add(key);
    } else {
      const merged = fillMissingTripFields(previous, trip);
      if (merged) {
        seen.set(key, merged);
        if (original.has(key)) filled.add(key);
      }
    }
  }
  return {
    added: added.size,
    filled: filled.size,
    demos,
    duplicates: next.trips.length - added.size - filled.size - demos,
    removed: current.trips.filter((t) => !keys.has(t.fingerprint)).length,
  };
}
function label(file: string) {
  return file.startsWith("daily-")
    ? file.slice(6, -5) + " · 每日备份"
    : new Date(Number(file.slice(8, -5))).toLocaleString() + " · 恢复前";
}

export default function ArchivePanel({
  state,
  settings = false,
  done,
}: {
  state: ArchiveState;
  settings?: boolean;
  done: () => void;
}) {
  const { archive, readOnly } = state;
  const input = useRef<HTMLInputElement>(null);
  const [info, setInfo] = useState<[string, string[]]>(["", []]);
  const [preview, setPreview] = useState<{ file: Archive; name: string; restore: boolean } | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void archiveInfo()
      .then(setInfo)
      .catch((e) => setNotice(String(e)));
  }, [archive]);
  const diff = useMemo(() => preview && differences(archive, preview.file), [preview, archive]);
  const stations = useMemo(
    () => new Map(preview ? allStations(preview.file).map((s) => [s.id, s.name]) : []),
    [preview],
  );
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setNotice("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setNotice(String(e));
    } finally {
      setBusy(false);
    }
  }
  function parse(raw: string, name: string) {
    if (!raw.trim()) throw new Error("文件为空");
    const restore = settings && raw.trimStart().startsWith("{");
    const file = parseImportText(raw);
    if (!file.trips.length && !restore) throw new Error("文件中没有可导入的行程");
    setPreview({ file, name, restore });
  }
  async function choose() {
    if (!isTauri()) {
      input.current?.click();
      return;
    }
    const path = await open({ multiple: false, filters: [{ name: "行程文件", extensions: ["json", "csv"] }] });
    if (path) parse(await readTextFile(path), path);
  }
  async function backup(data: Archive) {
    const filename = "火车记-" + localMinute().slice(0, 10) + ".json";
    const path = isTauri()
      ? await save({ defaultPath: filename, filters: [{ name: "完整档案", extensions: ["json"] }] })
      : filename;
    if (!path) return;
    await writeTextFile(path, JSON.stringify(data, null, 2));
    setNotice("已导出完整档案 · " + path);
  }
  const legacy = archive.trips.filter((t) => t.source === "demo");
  const [confirmLegacy, askLegacy] = useState(false);
  const trash = archive.trash ?? [];
  const names = useMemo(() => new Map(state.stations.map((s) => [s.id, s.name])), [state.stations]);
  const [count, setCount] = useState(30);
  return (
    <>
      <article className="card stack">
        <strong>{settings ? "本机档案" : "从文件添加行程"}</strong>
        {settings && (
          <>
            <span>
              {archive.trips.length} 条行程 · {archive.customStations.length} 个自定义车站
            </span>
            <small className="muted">{info[0]}</small>
          </>
        )}
        <div className="toolbar">
          {settings && !readOnly && (
            <>
              <button className="btn" disabled={busy} onClick={() => void run(() => backup(archive))}>
                完整备份 JSON
              </button>
              <button
                className="btn secondary"
                disabled={busy}
                onClick={() => void run(async () => setNotice((await exportArchive(archive)) ?? ""))}
              >
                导出 CSV
              </button>
            </>
          )}
          <button className="btn secondary" disabled={busy} onClick={() => void run(choose)}>
            {settings ? "查看或恢复文件" : "选择 CSV 或 JSON 文件"}
          </button>
          <input
            hidden
            type="file"
            accept=".csv,.json"
            ref={input}
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (f) void run(async () => parse(await f.text(), f.name));
            }}
          />
        </div>
        <small className="muted">
          {settings
            ? "JSON 包含全部行程、自定义车站和回收站。CSV 只包含当前行程。"
            : "合并时只补充空字段，保留已有内容。完整恢复请前往设置。"}
        </small>
        {notice && (
          <div role="status" className="notice">
            {notice}
          </div>
        )}
      </article>
      {settings && (
        <>
          <article className="card stack">
            {legacy.length > 0 && !readOnly && (
              <>
                <div className="toolbar">
                  <strong>旧版示例 · {legacy.length} 条</strong>
                  <span className="muted">不计入个人足迹</span>
                  <button className="link push" onClick={() => askLegacy(true)}>
                    清理旧版示例
                  </button>
                </div>
                {confirmLegacy && (
                  <Dialog title="清理旧版示例" close={() => askLegacy(false)}>
                    <p>将以下 {legacy.length} 条示例行程移入回收站？</p>
                    {legacy.map((t) => (
                      <span key={t.id}>
                        {t.date}　{t.trainNo}　{names.get(t.fromStationId)} → {names.get(t.toStationId)}
                      </span>
                    ))}
                    <div className="toolbar">
                      <button
                        className="btn danger"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await state.deleteRows(legacy.map((t) => t.id));
                            askLegacy(false);
                          })
                        }
                      >
                        确认清理
                      </button>
                      <button className="link" disabled={busy} onClick={() => askLegacy(false)}>
                        取消
                      </button>
                    </div>
                  </Dialog>
                )}
              </>
            )}
            <strong>历史备份</strong>
            <span className="muted">每天首次修改前保留一份旧档案，恢复前另存一份。最多保存最近 14 份。</span>
            {info[1].length === 0 ? (
              <small>暂无历史备份</small>
            ) : (
              info[1].map((name) => (
                <div key={name} className="toolbar">
                  <span>{label(name)}</span>
                  <button
                    className="link push"
                    disabled={busy}
                    onClick={() => void run(async () => parse(await readHistory(name), label(name)))}
                  >
                    预览备份
                  </button>
                </div>
              ))
            )}
          </article>
          {!readOnly && (
            <article className="card stack">
              <strong>回收站 · {trash.length}</strong>
              {trash.slice(0, count).map((t) => (
                <div key={t.id} className="toolbar">
                  <span>
                    {t.date}　{t.trainNo}　{names.get(t.fromStationId) ?? t.fromStationId} →{" "}
                    {names.get(t.toStationId) ?? t.toStationId}
                  </span>
                  <button
                    className="link push"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await state.restoreRows([t.id]);
                      })
                    }
                  >
                    恢复
                  </button>
                </div>
              ))}
              {count < trash.length && (
                <button className="link" onClick={() => setCount(count + 30)}>
                  更多记录
                </button>
              )}
            </article>
          )}
        </>
      )}
      {preview && diff && (
        <Dialog
          title="档案预览"
          close={() => {
            if (!busy) setPreview(null);
          }}
        >
          <small className="muted">{preview.name}</small>
          <strong>
            {preview.file.trips.length} 条行程 · {preview.file.customStations.length} 个自定义车站 · 回收站{" "}
            {preview.file.trash?.length ?? 0} 条
          </strong>
          {preview.file.trips.slice(0, 5).map((t) => (
            <span key={t.id}>
              {t.date}　{t.trainNo}　{stations.get(t.fromStationId) ?? t.fromStationId} →{" "}
              {stations.get(t.toStationId) ?? t.toStationId}
            </span>
          ))}
          {!readOnly && (
            <>
              <span>
                合并将新增 {diff.added} 条，补充 {diff.filled} 条，跳过 {diff.duplicates} 条重复记录。
                {diff.demos > 0 && "另有 " + diff.demos + " 条旧版示例不参与合并。"}
              </span>
              <div>
                <button
                  className="btn"
                  disabled={busy || diff.added + diff.filled === 0}
                  onClick={() =>
                    void run(async () => {
                      if (await state.mergeFile(preview.file)) {
                        setPreview(null);
                        setNotice("合并完成");
                        done();
                      } else setPreview(null);
                    })
                  }
                >
                  合并行程
                </button>
              </div>
              {preview.restore && (
                <details>
                  <summary>恢复整个档案</summary>
                  <p>
                    恢复将替换当前 {archive.trips.length} 条记录和回收站，当前有 {diff.removed}{" "}
                    条行程未出现在备份里。操作前会自动备份。
                  </p>
                  <button
                    className="btn danger"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const ok = await state.replaceArchive(preview.file);
                        setPreview(null);
                        if (ok) done();
                      })
                    }
                  >
                    确认替换当前档案
                  </button>
                </details>
              )}
            </>
          )}
          {readOnly && (
            <button
              className="btn"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await backup(preview.file);
                  setPreview(null);
                })
              }
            >
              另存为 JSON
            </button>
          )}
        </Dialog>
      )}
    </>
  );
}
