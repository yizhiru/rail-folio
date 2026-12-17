import { useEffect, useMemo, useState } from "react";
import type { Station, Trip } from "../../domain/types";
import { analyzeYear, listYears, type YearView } from "../../stats/analyze";
import { EChart } from "../charts/EChart";
import type { EChartsOption } from "../charts/echarts";
import { DurationValue } from "../DurationValue";
import { TripMap } from "../map/TripMap";
import { useExplorer } from "../map/useExplorer";
import { ShareCardDialog } from "../overview/ShareCardDialog";
import type { TripScope } from "../trips/TripsPage";
import { recap } from "../../stats/recap";
type Props = {
  trips: Trip[];
  stations: Station[];
  browse: (scope: TripScope) => void;
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function yearCharts(view: YearView) {
  const axis = { axisLine: { lineStyle: { color: "#2a3544" } } };
  const split = { splitLine: { lineStyle: { color: "#2a3544" } } };

  const monthOption: EChartsOption = {
    backgroundColor: "transparent",
    tooltip: { trigger: "axis" },
    grid: { left: 28, right: 10, top: 20, bottom: 24 },
    xAxis: {
      type: "category",
      data: view.byMonth.map((item) => item.label),
      axisLabel: { color: "#ece7dc", fontSize: 11, interval: 0 },
      ...axis,
    },
    yAxis: { type: "value", minInterval: 1, ...split },
    series: [
      {
        type: "bar",
        data: view.byMonth.map((item) => item.count),
        itemStyle: { color: "#6ea8c9", borderRadius: [6, 6, 0, 0] },
      },
    ],
  };

  const cityOption: EChartsOption = {
    backgroundColor: "transparent",
    tooltip: {
      trigger: "axis",
      formatter: (raw) => {
        const items = Array.isArray(raw) ? raw : [raw];
        const point = items[0] as { name?: string; value?: number; dataIndex?: number };
        const city = view.topCities[point.dataIndex ?? 0];
        const stationsLabel = city?.stations.join("、") ?? "";
        return `${escapeHtml(String(point.name ?? ""))}<br/>往来 ${point.value} 次<br/>车站：${escapeHtml(stationsLabel)}`;
      },
    },
    grid: { left: 44, right: 16, top: 12, bottom: 20 },
    xAxis: { type: "value", minInterval: 1, ...split, ...axis },
    yAxis: {
      type: "category",
      inverse: true,
      data: view.topCities.map((item) => item.city),
      ...axis,
      axisLabel: { color: "#ece7dc" },
    },
    series: [
      {
        type: "bar",
        data: view.topCities.map((item) => item.count),
        itemStyle: { color: "#d27a3a", borderRadius: [0, 6, 6, 0] },
      },
    ],
  };

  return { monthOption, cityOption };
}

export function AnalyzePage({ trips, stations, browse }: Props) {
  const years = useMemo(() => listYears(trips, stations), [trips, stations]);
  const [year, setYear] = useState(years[0] ?? "");
  const explorer = useExplorer(stations, trips, year);
  const yearTrips = explorer.trips;
  const scope = explorer.active ? yearTrips : trips;
  const yearView = useMemo(
    () => (year ? analyzeYear(scope, stations, year, trips) : undefined),
    [scope, stations, year, trips],
  );
  const charts = useMemo(() => (yearView ? yearCharts(yearView) : undefined), [yearView]);

  useEffect(() => {
    if (years.length === 0) {
      setYear("");
      return;
    }
    if (!years.includes(year)) setYear(years[0]);
  }, [years, year]);

  const summary = useMemo(() => recap(yearTrips, stations, trips, year), [yearTrips, stations, trips, year]);
  const slice = yearView?.slice;

  return (
    <section className="page">
      <div className="toolbar">
        <select
          value={year}
          onChange={(event) => {
            explorer.reset();
            setYear(event.target.value);
          }}
          aria-label="年份"
        >
          {years.map((item) => (
            <option key={item} value={item}>
              {item}年
            </option>
          ))}
        </select>
        <span className="muted">
          {explorer.active ? "筛选结果 · " + yearTrips.length + " 程" : summary.change}
        </span>
      </div>

      {slice ? (
        <div className="cards cards-6">
          <article className="card">
            <div className="label">乘车次数</div>
            <div className="value">{slice.tripCount}</div>
          </article>
          <article className="card">
            <div className="label">到过城市</div>
            <div className="value">{slice.cityCount}</div>
          </article>
          <article className="card">
            <div className="label">乘车时长</div>
            <DurationValue minutes={slice.timedTripCount > 0 ? slice.totalMinutes : null} />
            <div className="hint">
              已统计 {slice.timedTripCount} / {slice.tripCount} 程
            </div>
          </article>
          <article className="card">
            <div className="label">总花费</div>
            <div className="value value-compact">{slice.ticketPriceLabel}</div>
            {slice.pricedTripCount > 0 && slice.pricedTripCount < slice.tripCount ? (
              <div className="hint">
                已统计 {slice.pricedTripCount} / {slice.tripCount} 程
              </div>
            ) : null}
          </article>
          <article className="card">
            <div className="label">新增城市</div>
            <div className="value">{yearView?.newCityCount ?? 0}</div>
          </article>
          <article className="card">
            <div className="label">新增车站</div>
            <div className="value">{yearView?.newStationCount ?? 0}</div>
          </article>
        </div>
      ) : null}

      {!!yearTrips.length && (
        <div className="recap">
          <div>
            <small>第一程</small>
            {summary.first}
          </div>
          {yearTrips.length > 1 && (
            <div>
              <small>最近一程</small>
              {summary.last}
            </div>
          )}
          <div>
            <small>最忙月份</small>
            {summary.busiest}
          </div>
          <div>
            <small>跨夜行程</small>
            {summary.nights} 程
          </div>
          {yearTrips.length > 1 && (
            <div>
              <small>常坐线路</small>
              {summary.route}
            </div>
          )}
        </div>
      )}
      {explorer.map.filter.source.length ? (
        <div className="card map-wrap">
          <TripMap
            trips={yearTrips}
            stations={stations}
            {...explorer.map}
            browse={browse}
            actions={
              !!yearTrips.length && (
                <ShareCardDialog
                  key={year}
                  filtered={explorer.active}
                  trips={scope}
                  stations={stations}
                  granularity={explorer.map.granularity}
                  year={year}
                />
              )
            }
          />
        </div>
      ) : null}

      {!explorer.map.filter.source.length && (
        <span className="muted">本年没有出发行程，新增足迹来自上一年出发的跨年行程。</span>
      )}
      {charts && yearTrips.length > 0 ? (
        <div className="grid-stats">
          <article className="card">
            <div className="label">月度出行</div>
            {yearView && yearView.slice.tripCount === 0 ? (
              <div className="muted">这一年还没有行程</div>
            ) : (
              <EChart option={charts.monthOption} className="chart-wrap" />
            )}
          </article>
          <article className="card">
            <div className="label">常去城市</div>
            {yearView && yearView.topCities.length === 0 ? (
              <div className="muted">这一年还没有行程</div>
            ) : (
              <EChart option={charts.cityOption} onPick={explorer.city} className="chart-wrap" />
            )}
          </article>
        </div>
      ) : null}
    </section>
  );
}
