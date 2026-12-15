import { allStations } from "../assets/stations";
import { categoryFromTrainNo, createTripId, tripFingerprint } from "../domain/fingerprint";
import { fillMissingTripFields, tripInputFillSource } from "../domain/tripFill";
import type { Archive, Station, Trip, TripInput } from "../domain/types";
import { ensureStation } from "../ingest/matchStation";

export type UpsertResult = {
  archive: Archive;
  saved: Trip[];
  /** 与已有行程指纹相同但 id 不同的记录，按 saved 的顺序对应，可能为 undefined。 */
  duplicates: Array<Trip | undefined>;
};

export function buildTrip(input: TripInput): Trip {
  const { id, ...rest } = input;
  return {
    ...rest,
    id: id ?? createTripId(),
    category: categoryFromTrainNo(input.trainNo),
    fingerprint: tripFingerprint(input.date, input.trainNo, input.fromStationId, input.toStationId),
  };
}

/** 新增或按 id 更新一批行程；无 id 且指纹已存在时，只补空字段。新记录放在最前面。纯函数，不做持久化。 */
export function upsertTrips(archive: Archive, inputs: TripInput[]): UpsertResult {
  const records = new Map(archive.trips.map((t) => [t.id, t]));
  const keys = new Map(archive.trips.filter((t) => t.source !== "demo").map((t) => [t.fingerprint, t.id]));
  const added: string[] = [];
  const saved: Trip[] = [];
  const duplicates: Array<Trip | undefined> = [];
  for (const input of inputs) {
    const trip = buildTrip(input);
    const old = input.id ? records.get(input.id) : undefined;
    const otherId = keys.get(trip.fingerprint);
    const existing = otherId ? records.get(otherId) : undefined;
    if (old) {
      if (existing && existing.id !== old.id) throw new Error("行程重复，请先确认合并");
      if (keys.get(old.fingerprint) === old.id) keys.delete(old.fingerprint);
    } else if (existing) {
      const filled = fillMissingTripFields(existing, tripInputFillSource(input));
      if (filled) records.set(existing.id, filled);
      saved.push(filled ?? existing);
      duplicates.push(filled ? undefined : existing);
      continue;
    } else added.push(trip.id);
    records.set(trip.id, trip);
    keys.set(trip.fingerprint, trip.id);
    saved.push(trip);
    duplicates.push(undefined);
  }
  const trips = [
    ...added.reverse().map((id) => records.get(id)!),
    ...archive.trips.map((t) => records.get(t.id)!),
  ];
  return { archive: { ...archive, trips }, saved, duplicates };
}

export function trashTrips(archive: Archive, ids: Set<string>): Archive {
  const deleted = archive.trips.filter((t) => ids.has(t.id));
  return {
    ...archive,
    trips: archive.trips.filter((t) => !ids.has(t.id)),
    trash: [...deleted, ...(archive.trash ?? [])],
  };
}

export function restoreTrips(archive: Archive, ids: Set<string>): Archive {
  const trash = archive.trash ?? [];
  const recovering = trash.filter((t) => ids.has(t.id));
  const keys = new Set(archive.trips.filter((t) => t.source !== "demo").map((t) => t.fingerprint));
  for (const trip of recovering) {
    if (trip.source === "demo") continue;
    if (keys.has(trip.fingerprint)) throw new Error("已有相同行程，请先处理重复记录");
    keys.add(trip.fingerprint);
  }
  return { ...archive, trips: [...recovering, ...archive.trips], trash: trash.filter((t) => !ids.has(t.id)) };
}

// 保留目标行程，原记录移入回收站，便于追溯合并前的字段。
export function mergeEdit(archive: Archive, input: TripInput, target: string): Archive {
  if (
    !input.id ||
    target === input.id ||
    !archive.trips.some((t) => t.id === input.id) ||
    !archive.trips.some((t) => t.id === target && t.fingerprint === buildTrip(input).fingerprint)
  )
    throw new Error("行程已变化，请重新核对");
  const { id, ...fields } = input;
  return upsertTrips(trashTrips(archive, new Set([id])), [fields]).archive;
}

export function removeTrip(archive: Archive, id: string): Archive {
  return trashTrips(archive, new Set([id]));
}

/** 找到或创建车站；只有真正新增自定义站时才返回新的 archive 对象。 */
export function ensureArchiveStation(archive: Archive, name: string): { archive: Archive; station: Station } {
  const merged = allStations(archive);
  const station = ensureStation(name, merged);
  if (merged.some((item) => item.id === station.id)) {
    return { archive, station };
  }
  return {
    archive: { ...archive, customStations: [...archive.customStations, station] },
    station,
  };
}

/** 按指纹合并两批行程，已有记录优先，空字段用后到的补上；结果按日期倒序。 */
export function mergeTrips(current: Trip[], incoming: Trip[]): Trip[] {
  const map = new Map(current.map((trip) => [trip.fingerprint, trip]));
  for (const trip of incoming) {
    const existing = map.get(trip.fingerprint);
    if (!existing) {
      map.set(trip.fingerprint, trip);
      continue;
    }
    const filled = fillMissingTripFields(existing, trip);
    if (filled) map.set(trip.fingerprint, filled);
  }
  return [...map.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export function mergeStations(current: Station[], incoming: Station[]): Station[] {
  const map = new Map(current.map((station) => [station.id, station]));
  for (const station of incoming) {
    if (!map.has(station.id)) map.set(station.id, station);
  }
  return [...map.values()];
}

/** 把导入的档案并入当前档案：行程按指纹去重，来源统一标为 json-import。 */
export function mergeArchives(current: Archive, incoming: Archive): Archive {
  return {
    ...current,
    trips: mergeTrips(
      current.trips,
      incoming.trips.map((trip) => ({ ...trip, source: "json-import" as const })),
    ),
    customStations: mergeStations(current.customStations, incoming.customStations),
  };
}
