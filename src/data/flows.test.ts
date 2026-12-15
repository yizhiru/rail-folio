import { describe, it, expect } from "vitest";
import { emptyArchive, parseArchiveText } from "./archiveSchema";
import { upsertTrips, trashTrips, restoreTrips, mergeEdit } from "./archiveOps";
import { exportArchiveCsv, archiveFromCsv } from "./tripsCsv";
import { statusOf } from "../domain/status";
import { draftsFrom12306 } from "../ingest/from12306";
import { draftsFromSmartText, tripInputsFromDrafts } from "../ingest/fromSmartText";
import { bundledStations } from "../assets/stations";
import { ensureStation } from "../ingest/matchStation";
import { summarizeTrips } from "../stats/summarize";
import { recap } from "../stats/recap";
import { searchKey } from "../ui/stationSearch";
import type { TripInput } from "../domain/types";

const trip: TripInput = {
  date: "2024-02-01",
  trainNo: "G1",
  fromStationId: "AOH",
  toStationId: "VNP",
  source: "manual",
};
const station = (n: string) => ensureStation(n, bundledStations);
describe("本地档案", () => {
  it("区分今天跨过开车时刻、缺时刻与明确设置的状态", () => {
    const now = "2024-02-01T09:00";
    expect(statusOf(trip, now)).toBe("planned");
    expect(statusOf({ ...trip, departureTime: "9:00" }, now)).toBe("completed");
    expect(statusOf({ ...trip, departureTime: "10:00" }, now)).toBe("planned");
    expect(statusOf({ ...trip, status: "cancelled" }, now)).toBe("cancelled");
    expect(statusOf({ ...trip, status: "planned" }, "2025-05-01T10:00")).toBe("planned");
    expect(statusOf({ ...trip, status: "completed" }, "2023-05-01T10:00")).toBe("planned");
    expect(statusOf(trip, "2024-02-02T00:00")).toBe("completed");
  });
  it("未来订单、已取消行程不进入地图统计，时长分母仅含已出行记录", () => {
    const data = upsertTrips(emptyArchive(), [
      trip,
      { ...trip, trainNo: "G2", status: "cancelled", ticketPrice: 60 },
      { ...trip, date: "2026-12-25", ticketPrice: 50 },
      { ...trip, trainNo: "Z1", departureTime: "22:00", arrivalTime: "02:00", ticketPrice: 90 },
    ]).archive;
    const done = data.trips.filter((t) => statusOf(t, "2026-12-15T12:00") === "completed");
    expect(summarizeTrips(done, bundledStations)).toMatchObject({
      tripCount: 2,
      timedTripCount: 1,
      totalMinutes: 240,
      pricedTripCount: 1,
      totalTicketPrice: 90,
    });
    expect(recap(done, bundledStations, done, "2024")).toMatchObject({ nights: 1, busiest: "2月 · 2 程" });
  });
  it("批量移除后可从重新加载的档案恢复，拒绝恢复成重复记录", () => {
    const a = upsertTrips(emptyArchive(), [trip, { ...trip, trainNo: "K1" }]).archive;
    const ids = new Set(a.trips.map((t) => t.id));
    const b = parseArchiveText(JSON.stringify(trashTrips(a, ids)));
    expect(b.trips).toHaveLength(0);
    expect(restoreTrips(b, ids).trips).toEqual(a.trips);
    expect(() => restoreTrips(upsertTrips(b, [trip]).archive, ids)).toThrow(/相同/);
    expect(() => parseArchiveText(JSON.stringify({ ...a, trash: a.trips }))).toThrow(/回收站/);
  });
  it("编辑冲突不会直接保存，显式合并只补空并保留原记录", () => {
    const a = upsertTrips(emptyArchive(), [
      { ...trip, ticketPrice: 40 },
      { ...trip, trainNo: "G2", seatClass: "二等座" },
    ]).archive;
    const input = { ...a.trips[0], trainNo: "G1", ticketPrice: 20 };
    expect(() => upsertTrips(a, [input])).toThrow(/重复/);
    const b = mergeEdit(a, input, a.trips[1].id);
    expect(b.trips).toHaveLength(1);
    expect(b.trips[0]).toMatchObject({ ticketPrice: 40, seatClass: "二等座" });
    expect(b.trash?.[0].trainNo).toBe("G2");
  });
  it("新字段经过 CSV 可无损读回，旧 CSV 仍可用", () => {
    const a = upsertTrips(emptyArchive(), [
      { ...trip, status: "cancelled", tags: "周末,假期", journey: "春游" },
    ]).archive;
    expect(archiveFromCsv(exportArchiveCsv(a)).trips[0]).toMatchObject({
      status: "cancelled",
      tags: "周末,假期",
      journey: "春游",
    });
    expect(() => archiveFromCsv("日期,车次,出发站,到达站,票价\n2024-01-01,G1,杭州,上海,-１２")).toThrow();
    expect(() => archiveFromCsv('日期,车次,出发站,到达站\n2024-01-01,G1,杭州,"上海')).toThrow(/引号/);
  });
  it("同批文本的补充字段不依赖顺序", () => {
    const line = "2024-02-01 G1 上海虹桥 北京南";
    const a = line + " 二等座",
      b = line + " 票价553元";
    for (const ordered of [
      [a, b],
      [b, a],
    ]) {
      const drafts = draftsFromSmartText(ordered.join("\n"), bundledStations);
      expect(drafts).toHaveLength(1);
      expect(drafts[0].parsed).toMatchObject({ ticketPrice: 553, seatClass: "二等座" });
      const separate = ordered.flatMap((s) => draftsFromSmartText(s, bundledStations));
      const result = tripInputsFromDrafts(separate, station, []);
      expect(result.inputs).toHaveLength(1);
      expect(result.inputs[0]).toMatchObject({ seatClass: "二等座", ticketPrice: 553 });
      expect(result.importedIds).toHaveLength(2);
    }
  });
  it("12306 对同一车票合并补充字段，退改只提示确认匹配的旧订单", () => {
    const raw = {
      train_date: trip.date,
      train_code: "G1",
      from_station_name: "上海虹桥",
      to_station_name: "北京南",
      sequence_no: "E1",
    };
    const active = draftsFrom12306([raw, { ...raw, seat_type_name: "二等座" }], bundledStations, []).drafts;
    expect(active).toHaveLength(1);
    expect(active[0].parsed.seatClass).toBe("二等座");
    const old = upsertTrips(emptyArchive(), [
      { ...trip, source: "12306", notes: "12306 E1", ticketPrice: 80 },
    ]).archive;
    const refund = { ...raw, status_name: "已退票" };
    expect(draftsFrom12306([{ ...refund, sequence_no: "E2" }], bundledStations, old.trips).drafts).toHaveLength(
      0,
    );
    const { drafts } = draftsFrom12306([refund], bundledStations, old.trips);
    expect(drafts[0].selected).toBe(false);
    drafts[0].selected = true;
    const { inputs, cancellations } = tripInputsFromDrafts(drafts, station, old.trips);
    expect(cancellations).toBe(1);
    expect(upsertTrips(old, inputs).archive.trips[0]).toMatchObject({ status: "cancelled", ticketPrice: 80 });
  });
  it("旧版示例不能吞掉同一车次的真实记录", () => {
    const legacy = upsertTrips(emptyArchive(), [{ ...trip, source: "demo", ticketPrice: 10 }]).archive;
    const updated = upsertTrips(legacy, [{ ...trip, ticketPrice: 15 }]).archive;
    expect(updated.trips.map((t) => [t.source, t.ticketPrice])).toEqual([
      ["manual", 15],
      ["demo", 10],
    ]);
  });
  it("检索车站拼音、首字母和电报码", () => {
    const search = searchKey(station("北京南"));
    for (const word of ["beijingnan", "bjn", "vnp"]) expect(search).toContain(word);
  });
});
