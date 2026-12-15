import { useState } from "react";
import { Dialog } from "../Dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { isTauri } from "../../data/repository";
import type { TripSource } from "../../domain/types";
import { DraftReview } from "./DraftReview";
import type { IngestState } from "./useIngest";

export const METHODS = {
  sync: "12306 同步",
  image: "票面图片",
  text: "粘贴文本",
  manual: "手动录入",
  file: "导入文件",
} as const;
export type Method = keyof typeof METHODS;
type Props = { ingest: IngestState; method: Method | "settings" };
export function IngestPage({ ingest, method }: Props) {
  const [replace, askReplace] = useState(false);
  const hasTextDrafts = ingest.drafts.some((d) => d.parsed.source === "manual");
  const {
    source,
    setSource,
    drafts,
    busy,
    message,
    ocrModels,
    modelBusy,
    modelMessage,
    downloadModels,
    importModels,
    openModelDir,
    pickImages,
    pickFolder,
    passengerName,
    setPassengerName,
    syncFrom12306,
  } = ingest;
  return (
    <>
      {method === "image" && (
        <article className="card stack">
          <div className="label">图片导入</div>
          <div className="toolbar">
            <select value={source} onChange={(e) => setSource(e.target.value as TripSource)} disabled={busy}>
              <option value="ocr">火车票图片</option>
              <option value="12306-screenshot">12306 订单截图</option>
            </select>
            <button
              className="btn"
              type="button"
              onClick={() => void pickImages()}
              disabled={busy || !isTauri()}
            >
              {busy ? "识别中…" : "选择图片"}
            </button>
            <button
              className="btn secondary"
              type="button"
              onClick={() => void pickFolder()}
              disabled={busy || !isTauri()}
            >
              选择文件夹
            </button>
          </div>
          <div className="dropzone">将票面图片或文件夹拖到这里</div>
          {isTauri() && ocrModels && !ocrModels.ready && (
            <div className="toolbar">
              <button className="btn secondary" disabled={busy} onClick={() => void downloadModels()}>
                安装识别模型并继续
              </button>
              <span className="muted">首次下载约 22 MB，之后可离线识别</span>
            </div>
          )}
          {modelMessage && <div role="status">{modelMessage}</div>}
        </article>
      )}
      {method === "sync" && (
        <article className="card stack">
          <div className="label">12306 同步</div>
          <div className="toolbar">
            <input
              placeholder="乘车人姓名"
              aria-label="乘车人姓名"
              value={passengerName}
              onChange={(e) => setPassengerName(e.target.value)}
              disabled={busy}
            />
            <button
              className="btn"
              type="button"
              onClick={() => void syncFrom12306()}
              disabled={!isTauri() || busy || !passengerName.trim()}
            >
              {busy ? "同步中…" : "从 12306 同步"}
            </button>
          </div>
          <span className="muted">只导入指定乘车人的车票。请在独立窗口登录，应用不会保存账号密码。</span>
        </article>
      )}
      {method === "text" && (
        <article className="card stack">
          <label>
            行程文本
            <textarea
              className="smart-import-input"
              style={drafts.length ? { minHeight: 68, height: 68 } : undefined}
              disabled={busy}
              value={ingest.text}
              onChange={(e) => ingest.setText(e.target.value)}
              placeholder={"每行一程，例如\n2024-05-01 G1 上海虹桥 北京南 08:00 12:30 二等座"}
            />
          </label>
          <div>
            <button
              className="btn"
              disabled={busy || !ingest.text.trim() || (ingest.text === ingest.parsedText && hasTextDrafts)}
              onClick={() => (hasTextDrafts ? askReplace(true) : ingest.parseText())}
            >
              解析预览
            </button>
          </div>
          {replace && (
            <Dialog title="重新解析文本？" close={() => askReplace(false)}>
              <p>重新解析会替换现有的文本草稿和对它们的修改，图片和订单草稿会保留。</p>
              <div className="toolbar">
                <button
                  className="btn"
                  onClick={() => {
                    ingest.parseText();
                    askReplace(false);
                  }}
                >
                  重新解析
                </button>
                <button className="link" onClick={() => askReplace(false)}>
                  取消
                </button>
              </div>
            </Dialog>
          )}
        </article>
      )}
      {(method === "image" || method === "sync") && !isTauri() && (
        <p className="muted">图片识别和订单同步需要桌面版。网页预览可粘贴文本、导入文件或手动录入。</p>
      )}
      {method === "settings" && isTauri() && ocrModels ? (
        <article className="card stack">
          <div className="label">OCR 模型</div>
          <p className="muted">
            {ocrModels.ready
              ? "已安装。图片识别完全在本机离线完成。"
              : "识别图片前需要先安装 OCR 模型（约 22 MB，只需一次）。模型不随安装包分发，可以在这里下载，也可以自己下载后导入。"}
          </p>
          <ul className="muted">
            {ocrModels.files.map((file) => (
              <li key={file.role}>
                {file.label}：{file.file}　{file.present ? "已安装" : "未安装"}
                {file.present ? null : (
                  <>
                    {"　"}
                    <button type="button" className="btn secondary" onClick={() => void openUrl(file.url)}>
                      手动下载
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="toolbar">
            <button className="btn" type="button" onClick={() => void downloadModels()} disabled={busy}>
              {modelBusy ? "处理中…" : ocrModels.ready ? "重新下载" : "下载模型"}
            </button>
            <button className="btn secondary" type="button" onClick={() => void importModels()} disabled={busy}>
              导入模型文件
            </button>
            <button className="btn secondary" type="button" onClick={() => void openModelDir()}>
              打开模型目录
            </button>
          </div>
          {modelMessage ? <p className="muted">{modelMessage}</p> : null}
        </article>
      ) : null}
      {method !== "settings" && message && (
        <div role="status" className="notice">
          {message}
        </div>
      )}
      {method !== "settings" && drafts.length > 0 && <DraftReview ingest={ingest} />}
    </>
  );
}
