import { convertFileSrc } from "@tauri-apps/api/core";
import { useMemo, useState } from "react";
import { isTauri } from "../../data/repository";
import { ensureStation } from "../../ingest/matchStation";
import { tripInputsFromDrafts } from "../../ingest/fromSmartText";
import { statusOf, STATUS } from "../../domain/status";
import { isValidDate, isValidTime, isValidDayOffset } from "../../domain/tripValidation";
import type { TripDraft } from "../../domain/types";
import { Dialog } from "../Dialog";
import { ImageViewer } from "./ImageViewer";
import type { IngestState } from "./useIngest";

function invalid({ parsed: p }: TripDraft) {
  return (
    !p.date ||
    !isValidDate(p.date) ||
    !p.fromName?.trim() ||
    !p.toName?.trim() ||
    !p.trainNo?.trim() ||
    [p.arrivalTime, p.departureTime].some((t) => !!t && !isValidTime(t)) ||
    (p.arrivalDayOffset != null && !isValidDayOffset(p.arrivalDayOffset)) ||
    (p.arrivalDayOffset === 0 &&
      !!p.arrivalTime &&
      !!p.departureTime &&
      p.arrivalTime.padStart(5, "0") < p.departureTime.padStart(5, "0")) ||
    (p.ticketPrice != null && (p.ticketPrice <= 0 || p.ticketPrice > 100000))
  );
}
export function DraftReview({ ingest }: { ingest: IngestState }) {
  const { drafts, busy, stations, trips, updateDraft, setDrafts, commit, removeDraft, clearDrafts } = ingest;
  const [confirmClear, askClear] = useState(false);
  const [image, setImage] = useState("");
  // 切到待补全时冻结行号，避免用户输入第一个字后编辑框就消失。
  const [reviewIds, setReviewIds] = useState<Set<string>>();
  const [pageIndex, setPageIndex] = useState(0);
  const selected = drafts.filter((d) => d.selected);
  const issues = drafts.filter(invalid);
  const plan = useMemo(
    () => tripInputsFromDrafts(drafts, (n) => ensureStation(n, stations), trips),
    [drafts, stations, trips],
  );
  const visible = reviewIds ? drafts.filter((d) => reviewIds.has(d.id)) : drafts;
  const pageSize = 30;
  const pages = Math.ceil(visible.length / pageSize);
  const page = Math.max(0, Math.min(pageIndex, pages - 1));
  const pageRows = visible.slice(page * pageSize, (page + 1) * pageSize);
  const all = visible.every((d) => d.selected);
  return (
    <section className="card stack">
      <div className="toolbar">
        <strong>核对行程</strong>
        <span role="status">
          已选 {selected.length} / {drafts.length}　新增{" "}
          {plan.inputs.length - plan.supplements - plan.cancellations} · 补充 {plan.supplements} · 重复{" "}
          {plan.skippedDup}
          {plan.cancellations > 0 && " · 取消 " + plan.cancellations}
        </span>
        <button
          className="btn secondary"
          disabled={!reviewIds && !issues.length}
          aria-pressed={!!reviewIds}
          onClick={() => {
            setPageIndex(0);
            setReviewIds(reviewIds ? undefined : new Set(issues.map((d) => d.id)));
          }}
        >
          {reviewIds ? "显示全部" : "待补全 " + issues.length}
        </button>
      </div>
      <div className="toolbar">
        <button
          className="btn"
          disabled={busy || !selected.length || selected.some(invalid) || !!plan.skippedIncomplete}
          onClick={() => {
            setReviewIds(undefined);
            setPageIndex(0);
            void commit();
          }}
        >
          {!plan.inputs.length && selected.length && !selected.some(invalid)
            ? "移除重复项"
            : "确认导入（" + plan.inputs.length + "）"}
        </button>
        <button
          className="btn secondary"
          disabled={busy || !visible.length}
          onClick={() =>
            setDrafts((old) =>
              old.map((d) => (!reviewIds || reviewIds.has(d.id) ? { ...d, selected: !all } : d)),
            )
          }
        >
          {all ? "取消全选" : "全部选中"}
        </button>
        <button className="link" disabled={busy} onClick={() => askClear(true)}>
          清空草稿
        </button>
        {!selected.length ? "请选择要导入的记录" : selected.some(invalid) ? "请展开并修正选中的异常记录" : null}
      </div>
      {pages > 1 && (
        <div className="toolbar">
          <small>全选和导入涵盖所有页</small>
          <button className="link push" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>
            上一页
          </button>
          <span>
            {page + 1} / {pages}
          </span>
          <button className="link" disabled={page === pages - 1} onClick={() => setPageIndex(page + 1)}>
            下一页
          </button>
        </div>
      )}
      {plan.skippedIncomplete > 0 && !selected.some(invalid) && (
        <small role="alert">原订单已变化，请取消勾选旧的退改提示，重新同步核对。</small>
      )}
      {pageRows.map((d) => {
        const p = d.parsed;
        const patch = (v: Partial<typeof p>) => updateDraft(d.id, v);
        return (
          <div key={d.id} className="draft-row">
            <input
              type="checkbox"
              aria-label={"选择 " + (p.trainNo ?? "草稿")}
              disabled={busy}
              checked={d.selected}
              onChange={(e) => updateDraft(d.id, { selected: e.target.checked })}
            />
            <details>
              <summary>
                {p.date || "缺日期"}　<strong>{p.trainNo || "缺车次"}</strong>　{p.fromName || "缺出发站"} →{" "}
                {p.toName || "缺到达站"}　{p.ticketPrice != null ? p.ticketPrice + " 元" : ""}　
                <span className="muted">
                  {p.status === "cancelled"
                    ? "退改 · 标为已取消"
                    : invalid(d)
                      ? "待补全"
                      : d.duplicateOf
                        ? d.needsReview
                          ? "已有"
                          : "可补充"
                        : p.date
                          ? STATUS[statusOf({ date: p.date, departureTime: p.departureTime, status: p.status })]
                          : ""}
                </span>
              </summary>
              <fieldset className="form-grid" disabled={busy || p.status === "cancelled"}>
                <label>
                  日期
                  <input type="date" value={p.date ?? ""} onChange={(e) => patch({ date: e.target.value })} />
                </label>
                <label>
                  车次
                  <input value={p.trainNo ?? ""} onChange={(e) => patch({ trainNo: e.target.value })} />
                </label>
                {(["fromName", "toName", "departureTime", "arrivalTime", "seatClass"] as const).map(
                  (key, i) => (
                    <label key={key}>
                      {["出发站", "到达站", "出发时刻", "到达时刻", "席别"][i]}
                      <input
                        list={i < 2 ? "station-list" : undefined}
                        value={p[key] ?? ""}
                        onChange={(e) => patch({ [key]: e.target.value })}
                      />
                    </label>
                  ),
                )}
                <label>
                  跨日天数
                  <input
                    type="number"
                    min={0}
                    max={30}
                    placeholder="自动"
                    value={p.arrivalDayOffset ?? ""}
                    onChange={(e) =>
                      patch({ arrivalDayOffset: e.target.value === "" ? undefined : Number(e.target.value) })
                    }
                  />
                </label>
                <label>
                  票价（元）
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={p.ticketPrice ?? ""}
                    onChange={(e) =>
                      patch({ ticketPrice: e.target.value === "" ? undefined : Number(e.target.value) })
                    }
                  />
                </label>
                <label>
                  备注
                  <input value={p.notes ?? ""} onChange={(e) => patch({ notes: e.target.value })} />
                </label>
              </fieldset>
              <p className="muted">{d.rawText}</p>
            </details>
            {d.imagePath && isTauri() && (
              <button className="link" onClick={() => setImage(convertFileSrc(d.imagePath!))}>
                原图
              </button>
            )}
            <button className="link" disabled={busy} onClick={() => removeDraft(d.id)}>
              移除
            </button>
          </div>
        );
      })}
      {confirmClear && (
        <Dialog title="清空全部核对草稿？" close={() => askClear(false)}>
          <div className="toolbar">
            <button
              className="btn danger"
              onClick={() => {
                clearDrafts();
                askClear(false);
              }}
            >
              确认清空
            </button>
            <button className="link" onClick={() => askClear(false)}>
              取消
            </button>
          </div>
        </Dialog>
      )}
      {image && <ImageViewer src={image} onClose={() => setImage("")} />}
    </section>
  );
}
