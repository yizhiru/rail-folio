import { localMinute } from "../domain/status";
import { Channel, invoke } from "@tauri-apps/api/core";
import { ArchiveParseError, emptyArchive, parseArchiveText } from "./archiveSchema";
import { ARCHIVE_VERSION } from "../domain/types";
import type { Archive, OcrDownloadProgress, OcrItem, OcrModelStatus } from "../domain/types";

const STORAGE_KEY = "rail-folio-archive";

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export type LoadResult = {
  archive: Archive;
  /** 原档案损坏时：备份原文件，界面进入只读模式。 */
  notice?: string;
  recovered?: { backupPath: string; reason: string };
};

async function backupCorruptArchive(raw: string | null): Promise<string> {
  if (isTauri()) {
    return invoke<string>("backup_archive", { corrupt: true });
  }
  const key = `${STORAGE_KEY}.corrupt-${Date.now()}`;
  if (raw != null) localStorage.setItem(key, raw);

  return key;
}

/**
 * 读取本地档案。IO 错误直接抛出（调用方应据此禁止写入）；
 * 内容损坏则先备份原文件，由界面提供只读恢复。
 */
export async function loadArchive(): Promise<LoadResult> {
  const raw = isTauri() ? await invoke<string>("load_archive") : localStorage.getItem(STORAGE_KEY);
  try {
    const archive = parseArchiveText(raw);
    if (raw?.trim()) {
      const parsed = JSON.parse(raw);
      const needsBackup =
        (parsed.version ?? 1) < ARCHIVE_VERSION ||
        parsed.trips.some(
          (trip: { fingerprint?: string }, index: number) =>
            trip.fingerprint !== archive.trips[index]?.fingerprint,
        );
      if (needsBackup) {
        const backupPath = isTauri()
          ? await invoke<string>("backup_archive", { corrupt: false })
          : `${STORAGE_KEY}.before-migration-${Date.now()}`;
        if (!isTauri()) localStorage.setItem(backupPath, raw);
        return { archive, notice: `档案已升级或修正指纹，原始内容已备份到 ${backupPath}` };
      }
    }
    return { archive };
  } catch (err) {
    if (!(err instanceof ArchiveParseError)) throw err;
    const backupPath = await backupCorruptArchive(raw);
    return { archive: emptyArchive(), recovered: { backupPath, reason: err.message } };
  }
}

export async function saveArchive(archive: Archive, restore = false): Promise<void> {
  const day = localMinute().slice(0, 10);
  const raw = JSON.stringify(archive, null, 2);
  if (isTauri()) {
    await invoke("save_archive", { json: raw, day, restore });
    return;
  }
  const previous = localStorage.getItem(STORAGE_KEY);
  const name = restore ? "restore-" + Date.now() + ".json" : "daily-" + day + ".json";
  if (previous && !localStorage.getItem(HISTORY + name)) {
    const names = [name, ...browserHistory()];
    localStorage.setItem(HISTORY + name, previous);
    localStorage.setItem(HISTORY, JSON.stringify(names.slice(0, 14)));
    names.slice(14).forEach((old) => localStorage.removeItem(HISTORY + old));
  }
  localStorage.setItem(STORAGE_KEY, raw);
}

/** 逐张识别，每张完成后回调一次；识别在 Rust 侧并行进行，回调顺序不保证。 */
export async function ocrImages(paths: string[], onItem: (item: OcrItem) => void): Promise<void> {
  if (!isTauri()) {
    for (const path of paths) {
      onItem({ path, text: "", error: "OCR 需要在桌面应用中运行（npm run tauri dev）" });
    }
    return;
  }
  const channel = new Channel<OcrItem>();
  channel.onmessage = onItem;
  await invoke("ocr_images", { paths, onItem: channel });
}

export async function ocrModelStatus(): Promise<OcrModelStatus> {
  return invoke<OcrModelStatus>("ocr_model_status");
}

/** 下载缺失的 OCR 模型（用户主动触发）；进度通过回调推送。 */
export async function downloadOcrModels(
  onProgress: (progress: OcrDownloadProgress) => void,
): Promise<OcrModelStatus> {
  const channel = new Channel<OcrDownloadProgress>();
  channel.onmessage = onProgress;
  return invoke<OcrModelStatus>("ocr_download_models", { onProgress: channel });
}

/** 导入用户自己下载好的 .onnx 模型文件（或包含它们的文件夹）。 */
export async function importOcrModels(paths: string[]): Promise<OcrModelStatus> {
  return invoke<OcrModelStatus>("ocr_import_models", { paths });
}

export async function openOcrModelDir(): Promise<void> {
  await invoke("ocr_open_model_dir");
}

export async function listImages(dir: string): Promise<string[]> {
  if (!isTauri()) return [];
  return invoke<string[]>("list_images", { dir });
}

/** 打开 12306 登录窗口并读取订单原始票面 JSON；需用户在窗口内自行登录。 */
export async function sync12306Orders(onStatus: (text: string) => void): Promise<unknown[]> {
  if (!isTauri()) {
    throw new Error("从 12306 同步需要桌面应用（npm run tauri dev）");
  }
  const channel = new Channel<string>();
  channel.onmessage = onStatus;
  const tickets = await invoke<unknown>("sync_12306_orders", { onStatus: channel });
  return Array.isArray(tickets) ? tickets : [];
}

export async function writeTextFile(path: string, contents: string): Promise<void> {
  if (isTauri()) {
    await invoke("write_text_file", { path, contents });
    return;
  }
  const isCsv = path.toLowerCase().endsWith(".csv");
  const blob = new Blob([contents], { type: isCsv ? "text/csv;charset=utf-8" : "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = path.split("/").pop() ?? "rail-folio.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export async function writeBinaryFile(path: string, data: Uint8Array): Promise<void> {
  // 用 NUL 分隔 UTF-8 路径与二进制内容，避免把视频逐字节展开成 JSON 数组。
  if (!path || path.includes("\0")) throw new Error("无效导出路径");
  const name = new TextEncoder().encode(path);
  const body = new Uint8Array(name.length + 1 + data.length);
  body.set(name);
  body.set(data, name.length + 1);
  await invoke("write_binary_file", body);
}

export async function readTextFile(path: string): Promise<string> {
  if (isTauri()) {
    return invoke<string>("read_text_file", { path });
  }
  throw new Error("浏览器模式请使用文件选择器导入");
}

export { isTauri };

const HISTORY = STORAGE_KEY + ".history.";
function browserHistory(): string[] {
  return JSON.parse(localStorage.getItem(HISTORY) ?? "[]");
}
export async function archiveInfo(): Promise<[string, string[]]> {
  return isTauri() ? invoke("archive_info") : ["当前浏览器本地存储", browserHistory()];
}
export async function readHistory(name: string): Promise<string> {
  if (isTauri()) return invoke("read_history", { name });
  const raw = localStorage.getItem(HISTORY + name);
  if (!raw) throw new Error("找不到备份");
  return raw;
}
