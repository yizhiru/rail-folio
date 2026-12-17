import { useMemo, useState, type ReactNode } from "react";
import { formatDateCn } from "../../domain/dateLabel";
import { formatTicketPrice } from "../../domain/price";
import type { Station, Trip } from "../../domain/types";
import { summarizeTrips, type OverviewStats } from "../../stats/summarize";
import { EChart } from "../charts/EChart";
import type { EChartsOption } from "../charts/echarts";
import type { TripScope } from "../trips/TripsPage";
import { DurationValue } from "../DurationValue";
import { TripMap } from "../map/TripMap";
import { useExplorer } from "../map/useExplorer";
import {
  buildYearCountOption,
  buildYearFootprintOption,
  buildYearSpendOption,
  hasYearSpend,
  spendSummary,
  yearWindow,
} from "./yearChart";
import { localMinute } from "../../domain/status";
import { compareTripsRecentFirst } from "../../domain/sortTrips";
import { ShareCardDialog } from "./ShareCardDialog";
type Props = {
  trips: Trip[];
  stations: Station[];
  browse: (scope: TripScope) => void;
};

type HighlightTrip = { date: string; trainNo: string; fromName: string; toName: string };

/** 最贵 / 最长一程：主数字一行；下面一行是「起点 → 终点」加灰色的「日期 · 车次」。 */
function HighlightCard({ label, value, trip }: { label: string; value: ReactNode; trip?: HighlightTrip }) {
  return (
    <article className="card">
      <div className="label">{label}</div>
      {value}
      {trip ? (
        <div className="highlight">
          <div className="route">
            {trip.fromName} → {trip.toName}
          </div>
          <div className="meta">
            {formatDateCn(trip.date)} · {trip.trainNo}
          </div>
        </div>
      ) : null}
    </article>
  );
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function buildOptions(stats: OverviewStats) {
  const cityOption: EChartsOption = {
    backgroundColor: "transparent",
    tooltip: {
      trigger: "axis",
      formatter: (raw) => {
        const items = Array.isArray(raw) ? raw : [raw];
        const point = items[0] as { name?: string; value?: number; dataIndex?: number };
        const city = stats.topCities[point.dataIndex ?? 0];
        const stationsLabel = city?.stations.join("、") ?? "";
        return `${escapeHtml(String(point.name ?? ""))}<br/>往来 ${point.value} 次<br/>车站：${escapeHtml(stationsLabel)}`;
      },
    },
    grid: { left: 44, right: 16, top: 12, bottom: 20 },
    xAxis: {
      type: "value",
      minInterval: 1,
      splitLine: { lineStyle: { color: "#2a3544" } },
      axisLine: { lineStyle: { color: "#2a3544" } },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: stats.topCities.map((item) => item.city),
      axisLine: { lineStyle: { color: "#2a3544" } },
      axisLabel: { color: "#ece7dc" },
    },
    series: [
      {
        type: "bar",
        data: stats.topCities.map((item) => item.count),
        itemStyle: { color: "#d27a3a", borderRadius: [0, 6, 6, 0] },
      },
    ],
  };

  return { cityOption };
}

export function OverviewPage({ trips: source, stations, browse }: Props) {
  const explorer = useExplorer(stations, source);
  const trips = explorer.trips;
  const stats = useMemo(() => summarizeTrips(trips, stations, source), [trips, stations, source]);

  const memories = useMemo(() => {
    if (!trips.length) return [];
    const sorted = [...trips].sort(compareTripsRecentFirst).reverse();
    const today = localMinute().slice(0, 10);
    const then = sorted.filter((t) => t.date < today && t.date.slice(5) === today.slice(5));
    const n = Math.floor(trips.length / 100) * 100;
    const firstTrain = sorted.find((t) => t.trainNo === sorted[sorted.length - 1].trainNo)!;
    return [
      { label: "第一程", rows: [sorted[0]] },
      ...(then.length ? [{ label: "那年今日", rows: then }] : []),
      ...(n ? [{ label: "第 " + n + " 程", rows: [sorted[n - 1]] }] : []),
      ...(firstTrain !== sorted[0] && firstTrain !== sorted[sorted.length - 1]
        ? [{ label: "首次乘坐 " + firstTrain.trainNo, rows: [firstTrain] }]
        : []),
    ];
  }, [trips]);
  const { cityOption } = useMemo(() => buildOptions(stats), [stats]);
  // 年度三张图共用一个年份窗口：最近 16 年，更早的往前翻。
  const [yearPage, setYearPage] = useState(0);
  const yearView = useMemo(() => yearWindow(stats.byYear, yearPage), [stats.byYear, yearPage]);
  const yearCountOption = useMemo(() => buildYearCountOption(yearView.years), [yearView.years]);
  const spendLabel = spendSummary(stats.totalTicketPrice, stats.pricedTripCount);
  const yearSpendOption = useMemo(() => buildYearSpendOption(yearView.years), [yearView.years]);
  const yearFootprintOption = useMemo(() => buildYearFootprintOption(yearView.years), [yearView.years]);
  return (
    <section className="page">
      <div className="cards">
        <article className="card">
          <div className="label">乘车次数</div>
          <div className="value">{stats.tripCount}</div>
        </article>
        <article className="card">
          <div className="label">到过车站</div>
          <div className="value">{stats.stationCount}</div>
          {stats.topStation && stats.topStation.count > 1 ? (
            <div className="hint">
              最常出现：{stats.topStation.name}（{stats.topStation.count} 次）
            </div>
          ) : null}
        </article>
        <article className="card">
          <div className="label">到过城市</div>
          <div className="value">{stats.cityCount}</div>
        </article>
        <article className="card">
          <div className="label">乘车时长</div>
          <DurationValue minutes={stats.timedTripCount ? stats.totalMinutes : null} />
          <div className="hint">
            已统计 {stats.timedTripCount} / {stats.tripCount} 程
          </div>
        </article>
        <article className="card">
          <div className="label">总花费</div>
          <div className="value value-compact">{stats.ticketPriceLabel}</div>
          {stats.pricedTripCount > 0 && stats.pricedTripCount < stats.tripCount ? (
            <div className="hint">
              已统计 {stats.pricedTripCount} / {stats.tripCount} 程
            </div>
          ) : null}
        </article>
      </div>

      <div className="card map-wrap">
        <TripMap
          trips={trips}
          stations={stations}
          {...explorer.map}
          browse={browse}
          actions={
            !!trips.length && (
              <ShareCardDialog
                filtered={explorer.active}
                trips={trips}
                stations={stations}
                granularity={explorer.map.granularity}
              />
            )
          }
        />
      </div>
      {!!trips.length && (
        <>
          <div className="toolbar memories">
            <strong>旅行记忆</strong>
            {memories.map((m) => (
              <button
                key={m.label}
                className="link"
                onClick={() => browse({ label: m.label, ids: new Set(m.rows.map((t) => t.id)) })}
              >
                {m.label}　{m.rows[0].date} · {m.rows[0].trainNo}
              </button>
            ))}
          </div>
          <div className="grid-years">
            <article className="card">
              <div className="card-head year-head">
                <div className="label">年度出行</div>
                {yearView.pageCount > 1 ? (
                  <div className="pager" role="group" aria-label="年份范围">
                    <button
                      type="button"
                      aria-label="更早的年份"
                      disabled={!yearView.hasOlder}
                      onClick={() => setYearPage(yearView.page + 1)}
                    >
                      ‹
                    </button>
                    <span>{yearView.label}</span>
                    <button
                      type="button"
                      aria-label="更近的年份"
                      disabled={!yearView.hasNewer}
                      onClick={() => setYearPage(yearView.page - 1)}
                    >
                      ›
                    </button>
                  </div>
                ) : null}
              </div>
              <EChart option={yearCountOption} className="chart-wrap" />
            </article>
            <article className="card">
              <div className="card-head year-head">
                <div className="label">年度花费</div>
                {spendLabel ? <div className="hint">{spendLabel}</div> : null}
              </div>
              {hasYearSpend(stats.byYear) ? (
                <EChart option={yearSpendOption} className="chart-wrap" />
              ) : (
                <div className="muted chart-empty">还没有填写票价的行程</div>
              )}
            </article>
            <article className="card">
              <div className="card-head year-head">
                <div className="label">年度新增足迹</div>
                <div className="new-places-legend">
                  <span>
                    <i className="new-places-city" aria-hidden="true" />
                    新增城市
                  </span>
                  <span>
                    <i className="new-places-station" aria-hidden="true" />
                    新增车站
                  </span>
                </div>
              </div>
              <EChart option={yearFootprintOption} className="chart-wrap" />
            </article>
          </div>

          <div className="grid-stats">
            <article className="card">
              <div className="label">常去城市</div>
              <EChart option={cityOption} onPick={explorer.city} className="chart-wrap" />
            </article>
            <article className="card stack">
              <div className="label">常坐线路</div>
              <div style={{ overflowX: "auto" }}>
                <table className="table table-routes">
                  <thead>
                    <tr>
                      <th>区间</th>
                      <th className="num">次数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.topRoutes.map((row) => (
                      <tr key={`${row.fromName}|${row.toName}`}>
                        <td>
                          <button className="link" onClick={() => explorer.route(row.fromName, row.toName)}>
                            {row.fromName} → {row.toName}
                          </button>
                        </td>
                        <td className="num">{row.tripCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          </div>
          <div className="cards cards-2">
            <HighlightCard
              label="最贵一程"
              value={
                <div className="value value-compact">
                  {stats.maxPriceTrip ? formatTicketPrice(stats.maxPriceTrip.ticketPrice) : "—"}
                </div>
              }
              trip={stats.maxPriceTrip}
            />
            <HighlightCard
              label="最长一程"
              value={<DurationValue minutes={stats.longestTrip ? stats.longestTrip.minutes : null} />}
              trip={stats.longestTrip}
            />
          </div>
        </>
      )}
    </section>
  );
}
