import { useEffect, useMemo, useState, useRef } from "react";
import { arrivalDayOffset, tripDurationMin } from "../../domain/duration";
import { formatTicketPrice } from "../../domain/price";
import { STATUS, statusOf } from "../../domain/status";
import { cityOfStation } from "../../domain/city";
import {
  TRAIN_CATEGORY_LABEL,
  type Archive,
  type Trip,
  type TripInput,
  type TripStatus,
} from "../../domain/types";
import { compareTripsRecentFirst } from "../../domain/sortTrips";
import { buildTrip } from "../../data/archiveOps";
import type { ArchiveState } from "../useArchive";
import { formValuesToTripInput, TripForm, tripToFormValues } from "./TripForm";
import { Dialog } from "../Dialog";
import { exportArchive } from "../exportArchive";
import { searchKey } from "../stationSearch";

const SOURCE_LABEL = {
  ocr: "OCR",
  "12306-screenshot": "12306 截图",
  "12306": "12306",
  manual: "手录",
  "json-import": "文件",
  demo: "示例",
};
export type TripScope = { label: string; ids?: Set<string>; status?: TripStatus };
type Props = {
  data: Archive;
  state: ArchiveState;
  demo: boolean;
  clock: string;
  scope?: TripScope;
  clearScope: () => void;
  add: () => void;
};
const blank = {
  journey: "",
  tag: "",
  query: "",
  year: "",
  category: "",
  status: "",
  missing: "",
  from: "",
  to: "",
  start: "",
  end: "",
};
function loadFilters() {
  try {
    return { ...blank, ...JSON.parse(sessionStorage.getItem("tripFilters") ?? "{}") } as typeof blank;
  } catch {
    return blank;
  }
}
type Month = { month: string; count: number; completed: number; price: number; priced: number };
const rowHeight = 54;

export function TripsPage({ state, data, demo, clock, scope, clearScope, add }: Props) {
  const { trips } = data;
  const [filters, set] = useState(() => (scope || demo ? blank : loadFilters()));
  const [selected, select] = useState(new Set<string>());
  const [detail, open] = useState<Trip>();
  const [editing, edit] = useState(false);
  const [conflict, setConflict] = useState<{ input: TripInput; other: Trip }>();
  const [deleting, remove] = useState<string[]>([]);
  const [message, notify] = useState("");
  const [top, scroll] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const [height, resize] = useState(800);
  const { stations } = state;
  const lookup = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);
  const station = (id: string) => lookup.get(id)?.name ?? id;
  const city = (id: string) => cityOfStation(lookup.get(id) ?? { name: id });
  const { years, cities, journeys, tags } = useMemo(
    () => ({
      journeys: [...new Set(trips.map((t) => t.journey).filter(Boolean))],
      tags: [...new Set(trips.flatMap((t) => t.tags?.split(/[\s,，]+/) ?? []).filter(Boolean))],
      years: [...new Set(trips.map((t) => t.date.slice(0, 4)))].sort().reverse(),
      cities: [...new Set(trips.flatMap((t) => [city(t.fromStationId), city(t.toStationId)]))].sort((a, b) =>
        a.localeCompare(b, "zh-CN"),
      ),
    }),
    [trips, lookup],
  );
  const filtered = useMemo(() => {
    const needle = filters.query.trim().toLowerCase();
    const stationKey = (id: string) => (lookup.has(id) ? searchKey(lookup.get(id)!) : id);
    return trips
      .filter((t) => {
        const status = statusOf(t, clock);
        if ((scope?.ids && !scope.ids.has(t.id)) || (scope?.status && scope.status !== status)) return false;
        if (
          (filters.status && filters.status !== status) ||
          (filters.category && filters.category !== t.category) ||
          !t.date.startsWith(filters.year)
        )
          return false;
        if (
          (filters.journey && filters.journey !== t.journey) ||
          (filters.tag && !t.tags?.split(/[\s,，]+/).includes(filters.tag))
        )
          return false;
        if ((filters.start && t.date < filters.start) || (filters.end && t.date > filters.end)) return false;
        if (
          (filters.missing === "price" && t.ticketPrice != null) ||
          (filters.missing === "time" && tripDurationMin(t))
        )
          return false;
        if (
          (filters.from && city(t.fromStationId) !== filters.from) ||
          (filters.to && city(t.toStationId) !== filters.to)
        )
          return false;
        return (
          !needle ||
          [t.trainNo, stationKey(t.fromStationId), stationKey(t.toStationId), t.notes, t.tags, t.journey]
            .join(" ")
            .toLowerCase()
            .includes(needle)
        );
      })
      .sort(compareTripsRecentFirst);
  }, [trips, clock, filters, scope, lookup]);
  const rows = useMemo(() => {
    const rows: (Trip | Month)[] = [];
    let group: Month | undefined;
    for (const t of filtered) {
      const month = t.date.slice(0, 7);
      if (group?.month !== month) {
        group = { month, count: 0, completed: 0, price: 0, priced: 0 };
        rows.push(group);
      }
      group.count++;
      if ((demo || t.source !== "demo") && statusOf(t, clock) === "completed") {
        group.completed++;
        if (t.ticketPrice != null) {
          group.price += t.ticketPrice;
          group.priced++;
        }
      }
      rows.push(t);
    }
    return rows;
  }, [filtered, demo, clock]);
  useEffect(() => {
    if (!scope && !demo)
      try {
        sessionStorage.setItem("tripFilters", JSON.stringify(filters));
      } catch {
        /* optional */
      }
    select(new Set());
    if (list.current) list.current.scrollTop = 0;
    scroll(0);
  }, [filters, scope, demo]);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const observer = new ResizeObserver(() => resize(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  function reset() {
    set(blank);
    clearScope();
  }
  const field = (key: keyof typeof filters) => ({
    value: filters[key],
    onChange: (e: { target: { value: string } }) => set({ ...filters, [key]: e.target.value }),
  });
  const picked = useMemo(() => filtered.filter((t) => selected.has(t.id)), [filtered, selected]);
  const start = Math.max(0, Math.min(rows.length - 1, Math.floor(top / rowHeight)) - 5);
  const visible = rows.slice(start, start + Math.ceil(height / rowHeight) + 11);
  const all = picked.length === filtered.length && picked.length > 0;
  async function exportRows() {
    try {
      notify((await exportArchive({ ...data, trips: picked.length ? picked : filtered })) ?? "");
    } catch (err) {
      notify(String(err));
    }
  }
  async function deleteRows(ids: string[]) {
    if (await state.deleteRows(ids)) {
      open(undefined);
      select(new Set());
      remove([]);
    }
  }
  function close() {
    open(undefined);
    edit(false);
    setConflict(undefined);
  }
  return (
    <section className="page trip-page">
      <div className="toolbar">
        <input placeholder="搜索车次、车站、拼音或备注" aria-label="搜索行程" {...field("query")} />
        <select aria-label="年份" {...field("year")}>
          <option value="">全部年份</option>
          {years.map((y) => (
            <option key={y}>{y}</option>
          ))}
        </select>
        <select aria-label="状态" {...field("status")}>
          <option value="">全部状态</option>
          {Object.entries(STATUS).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
        <button className="link" onClick={reset}>
          重置
        </button>
        <button
          className="btn secondary push"
          disabled={demo || !filtered.length}
          onClick={() => void exportRows()}
        >
          {picked.length ? "导出选中" : "导出 CSV"}
        </button>
      </div>
      <details
        open={
          !!(
            filters.journey ||
            filters.tag ||
            filters.category ||
            filters.start ||
            filters.end ||
            filters.from ||
            filters.to ||
            filters.missing
          )
        }
      >
        <summary>更多筛选</summary>
        <div className="toolbar filters">
          <label>
            从 <input type="date" {...field("start")} />
          </label>
          <label>
            至 <input type="date" {...field("end")} />
          </label>
          {(["from", "to"] as const).map((k) => (
            <select key={k} aria-label={k === "from" ? "出发城市" : "到达城市"} {...field(k)}>
              <option value="">{k === "from" ? "出发城市" : "到达城市"}</option>
              {cities.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          ))}
          {journeys.length > 0 && (
            <select aria-label="旅行" {...field("journey")}>
              <option value="">全部旅行</option>
              {journeys.map((j) => (
                <option key={j}>{j}</option>
              ))}
            </select>
          )}
          {tags.length > 0 && (
            <select aria-label="标签" {...field("tag")}>
              <option value="">全部标签</option>
              {tags.map((j) => (
                <option key={j}>{j}</option>
              ))}
            </select>
          )}
          <select aria-label="车型" {...field("category")}>
            <option value="">全部车型</option>
            {Object.entries(TRAIN_CATEGORY_LABEL).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <select aria-label="待补信息" {...field("missing")}>
            <option value="">全部信息</option>
            <option value="time">缺时刻</option>
            <option value="price">缺票价</option>
          </select>
        </div>
      </details>
      <div className="toolbar">
        <label>
          <input
            type="checkbox"
            checked={all}
            disabled={!filtered.length}
            onChange={() => select(new Set(all ? [] : filtered.map((t) => t.id)))}
          />{" "}
          全选
        </label>
        <span className="muted">
          {filtered.length} 条{picked.length > 0 && " · 已选 " + picked.length}
        </span>
        {scope && (
          <button className="link" onClick={reset}>
            {scope.label} · 清除
          </button>
        )}
        {!!picked.length && !demo && (
          <button className="btn danger" onClick={() => remove(picked.map((t) => t.id))}>
            删除选中
          </button>
        )}
        {message && <span role="status">{message}</span>}
      </div>
      <div className="trip-list" ref={list} onScroll={(e) => scroll(e.currentTarget.scrollTop)}>
        {!rows.length && (
          <div className="empty">
            {trips.length ? "没有匹配的行程" : "还没有行程"}　
            <button className="link" onClick={trips.length ? reset : add}>
              {trips.length ? "清除筛选" : "添加第一程"}
            </button>
          </div>
        )}
        <div style={{ height: rows.length * rowHeight }}>
          <div style={{ transform: "translateY(" + start * rowHeight + "px)" }}>
            {visible.map((t) =>
              "month" in t ? (
                <div className="month" key={t.month}>
                  <span>{t.month.replace("-", " 年 ")} 月</span>
                  <span>{t.count} 程</span>
                  {t.completed > 0 && t.completed < t.count && <span>已出行 {t.completed} 程</span>}
                  {t.priced > 0 && (
                    <span>
                      {formatTicketPrice(t.price)}
                      {t.priced < t.completed && "（已填 " + t.priced + " 程）"}
                    </span>
                  )}
                </div>
              ) : (
                <div className="journey" key={t.id}>
                  <input
                    type="checkbox"
                    aria-label={"选择 " + t.date + " " + t.trainNo}
                    checked={selected.has(t.id)}
                    onChange={() => {
                      const ids = new Set(selected);
                      if (ids.has(t.id)) ids.delete(t.id);
                      else ids.add(t.id);
                      select(ids);
                    }}
                  />
                  <button onClick={() => open(t)}>
                    <time>{t.date.slice(5)}</time>
                    <strong>{t.trainNo}</strong>
                    <span>
                      {station(t.fromStationId)} → {station(t.toStationId)}
                    </span>
                    <span>
                      {t.departureTime ?? "—"} → {t.arrivalTime ?? "—"}
                      {arrivalDayOffset(t) > 0 && <sup className="day-offset">+{arrivalDayOffset(t)}</sup>}
                    </span>
                    <span>{t.seatClass ?? "—"}</span>
                    <span>{t.ticketPrice ? formatTicketPrice(t.ticketPrice) : "—"}</span>
                    <span className={statusOf(t, clock) === "planned" ? "warm" : "muted"}>
                      {!demo && t.source === "demo" ? "示例" : STATUS[statusOf(t, clock)]}
                    </span>
                  </button>
                </div>
              ),
            )}
          </div>
        </div>
      </div>
      {detail && (
        <Dialog title={editing ? "编辑行程" : "行程详情"} close={close}>
          {editing ? (
            <>
              <TripForm
                mode="edit"
                initial={tripToFormValues(detail, station)}
                onCancel={close}
                onSubmit={async (values) => {
                  const input = formValuesToTripInput(values, state.addCustomStation, {
                    id: detail.id,
                    source: detail.source === "demo" ? "manual" : detail.source,
                  });
                  const key = buildTrip(input).fingerprint;
                  const other = trips.find(
                    (t) => t.source !== "demo" && t.id !== detail.id && t.fingerprint === key,
                  );
                  if (other) {
                    setConflict({ input, other });
                    return "conflict";
                  }
                  const result = await state.upsertTrip(input);
                  if (result.persisted) close();
                  return result.persisted;
                }}
              />
              {conflict && (
                <Dialog title="已存在相同行程" close={() => setConflict(undefined)}>
                  <span>
                    {conflict.other.date}　{conflict.other.trainNo}　{station(conflict.other.fromStationId)} →{" "}
                    {station(conflict.other.toStationId)}
                  </span>
                  <p>保留已有行程，仅用本次编辑补充空字段。原始记录会移入回收站。</p>
                  <div className="toolbar">
                    <button
                      className="btn"
                      onClick={async () => {
                        if (await state.mergeConflict(conflict.input, conflict.other.id)) close();
                      }}
                    >
                      确认合并
                    </button>
                    <button className="btn secondary" onClick={() => setConflict(undefined)}>
                      取消合并
                    </button>
                  </div>
                </Dialog>
              )}
            </>
          ) : (
            <>
              <h2>
                {station(detail.fromStationId)} → {station(detail.toStationId)}
              </h2>
              <span>
                {detail.date}　{detail.trainNo}　{STATUS[statusOf(detail, clock)]}　
                {SOURCE_LABEL[detail.source]}
              </span>
              <span>
                {detail.departureTime ?? "—"} → {detail.arrivalTime ?? "—"}
                {arrivalDayOffset(detail) > 0 && " +" + arrivalDayOffset(detail) + "天"}　{detail.seatClass}　
                {detail.ticketPrice ? formatTicketPrice(detail.ticketPrice) : "票价未填"}　
                {detail.distanceKm && detail.distanceKm + " km"}
              </span>
              {(detail.journey || detail.tags) && (
                <span className="muted">
                  {detail.journey}　{detail.tags}
                </span>
              )}
              {detail.notes && <p>{detail.notes}</p>}
              {!demo && (
                <div className="toolbar">
                  <button className="btn" onClick={() => edit(true)}>
                    编辑
                  </button>
                  <button className="btn danger push" onClick={() => void deleteRows([detail.id])}>
                    删除
                  </button>
                </div>
              )}
            </>
          )}
          {state.error && <span role="alert">{state.error}</span>}
        </Dialog>
      )}
      {!!deleting.length && (
        <Dialog title="批量删除" close={() => remove([])}>
          <p>将选中的 {deleting.length} 条行程移入回收站？</p>
          <div className="toolbar">
            <button className="btn danger" onClick={() => void deleteRows(deleting)}>
              确认删除
            </button>
            <button className="link" onClick={() => remove([])}>
              取消
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
