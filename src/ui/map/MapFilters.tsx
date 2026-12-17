import { useState, useMemo } from "react";
import { cityOfStation } from "../../domain/city";
import { TRAIN_CATEGORY_LABEL, type Trip, type Station } from "../../domain/types";
import { Dialog } from "../Dialog";
export const noFilters = {
  year: "",
  start: "",
  end: "",
  category: "",
  frequency: "",
  tag: "",
  journey: "",
  place: "",
};
export type MapFilters = typeof noFilters;
export type FilterState = {
  filters: MapFilters;
  options: ReturnType<typeof filterOptions>;
  apply: (next: MapFilters) => void;
  source: Trip[];
  year?: string;
};
const tags = (t: Trip) => t.tags?.split(/[\s,，]+/).filter(Boolean) ?? [];
const distinct = (values: string[]) => Array.from(new Set(values)).sort((a, b) => a.localeCompare(b, "zh-CN"));
export function filterOptions(source: Trip[], stations: Station[]) {
  const ids = new Set(source.flatMap((t) => [t.fromStationId, t.toStationId]));
  const places = stations.filter((s) => ids.has(s.id)).sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  const cities = new Map(places.map((s) => [s.id, cityOfStation(s)]));
  return {
    cities,
    places,
    cityNames: distinct([...cities.values()]),
    years: distinct(source.map((t) => t.date.slice(0, 4))).reverse(),
    journeys: distinct(source.flatMap((t) => (t.journey ? [t.journey] : []))),
    tags: distinct(source.flatMap(tags)),
  };
}
export function filterMapTrips(source: Trip[], f: MapFilters, cities: Map<string, string>) {
  if (!Object.values(f).some(Boolean)) return source;
  const rows = source.filter((t) => {
    if ((f.year && !t.date.startsWith(f.year)) || (f.start && t.date < f.start) || (f.end && t.date > f.end))
      return false;
    if (
      (f.category && t.category !== f.category) ||
      (f.journey && f.journey !== t.journey) ||
      (f.tag && !tags(t).includes(f.tag))
    )
      return false;
    return (
      !f.place ||
      [t.fromStationId, t.toStationId].some(
        (id) => f.place === "station:" + id || f.place === "city:" + cities.get(id),
      )
    );
  });
  if (!f.frequency) return rows;
  // 以相同起讫站的单向行程为准，切换地图显示粒度不应影响结果。
  const key = (t: Trip) => JSON.stringify([t.fromStationId, t.toStationId]);
  const seen = new Set<string>(),
    repeated = new Set<string>();
  for (const t of rows) {
    const k = key(t);
    if (seen.has(k)) repeated.add(k);
    seen.add(k);
  }
  return rows.filter((t) => repeated.has(key(t)) === (f.frequency === "repeat"));
}

export function FilterButton({ state, count }: { state: FilterState; count: number }) {
  const { filters, options, year, source, apply } = state;
  const [draft, edit] = useState<MapFilters>();
  const active = Object.values(filters).filter(Boolean).length;
  const matches = useMemo(
    () => (draft ? filterMapTrips(source, draft, options.cities).length : 0),
    [draft, source, options],
  );
  const field = (key: keyof MapFilters) => ({
    value: draft?.[key] ?? "",
    onChange: (e: { target: { value: string } }) => edit((old) => ({ ...old!, [key]: e.target.value })),
  });
  const invalid = !!(draft?.start && draft.end && draft.end < draft.start);
  return (
    <>
      <button
        className="map-chip filter-btn"
        aria-label="筛选足迹"
        aria-pressed={!!active}
        onClick={() => edit(filters)}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M3 6h18M6 12h12m-9 6h6" />
        </svg>
        {active ? "已筛选 · " + count + " 程" : "筛选"}
      </button>
      {active > 0 && (
        <button
          className="map-chip clear-filter"
          aria-label="清除地图筛选"
          title="清除地图筛选"
          onClick={() => apply(noFilters)}
        >
          ×
        </button>
      )}
      {draft && (
        <Dialog title={year ? year + " 年足迹筛选" : "筛选足迹"} close={() => edit(undefined)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (!invalid) {
                apply(draft);
                edit(undefined);
              }
            }}
          >
            <div className="form-grid map-fields">
              {!year && (
                <label>
                  出发年份
                  <select {...field("year")}>
                    <option value="">全部年份</option>
                    {options.years.map((y) => (
                      <option key={y}>{y}</option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                关联地点
                <select aria-label="关联地点" {...field("place")}>
                  <option value="">全部城市和车站</option>
                  <optgroup label="城市">
                    {options.cityNames.map((c) => (
                      <option key={c} value={"city:" + c}>
                        {c}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="车站">
                    {options.places.map((s) => (
                      <option key={s.id} value={"station:" + s.id}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
              <label>
                起始日期
                <input
                  type="date"
                  {...field("start")}
                  min={year && year + "-01-01"}
                  max={year && year + "-12-31"}
                />
              </label>
              <label>
                结束日期
                <input
                  type="date"
                  {...field("end")}
                  min={year && year + "-01-01"}
                  max={year && year + "-12-31"}
                />
              </label>
              <label>
                车型
                <select {...field("category")}>
                  <option value="">全部车型</option>
                  {Object.entries(TRAIN_CATEGORY_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                线路频率
                <select {...field("frequency")}>
                  <option value="">全部线路</option>
                  <option value="repeat">常坐 · 至少 2 次</option>
                  <option value="once">仅乘坐 1 次</option>
                </select>
              </label>
              <label>
                旅行
                <select aria-label="旅行" disabled={!options.journeys.length} {...field("journey")}>
                  <option value="">全部旅行</option>
                  {options.journeys.map((j) => (
                    <option key={j}>{j}</option>
                  ))}
                </select>
              </label>
              <label>
                标签
                <select aria-label="标签" disabled={!options.tags.length} {...field("tag")}>
                  <option value="">全部标签</option>
                  {options.tags.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
            </div>
            <small className="muted">
              地点匹配出发站或到达站。频率按筛选范围内相同起讫站、相同方向计算。统计与分享图会同步更新。
            </small>
            <div className="toolbar">
              <button type="button" className="link" onClick={() => edit(noFilters)}>
                重置条件
              </button>
              <span role="status" className="push">
                {invalid ? "结束日期早于起始日期" : matches + " / " + source.length + " 程"}
              </span>
              <button className="btn" disabled={invalid}>
                应用筛选
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
