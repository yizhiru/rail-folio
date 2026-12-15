import { cityFromStationName } from "../domain/city";
import type { Station } from "../domain/types";

export function stationKey(name: string): string {
  return name
    .trim()
    .replace(/(火车站|站)$/, "")
    .trim();
}

const indexes = new WeakMap<Station[], Map<string, Station>>();
export function lookupStation(name: string, stations: Station[]) {
  let index = indexes.get(stations);
  if (!index) {
    index = new Map();
    for (const s of stations) {
      const key = stationKey(s.name);
      if (!index.has(key)) index.set(key, s);
    }
    indexes.set(stations, index);
  }
  const key = stationKey(name);
  return key ? index.get(key) : undefined;
}

export function ensureStation(name: string, stations: Station[]): Station {
  const existing = lookupStation(name, stations);
  if (existing) return existing;
  const key = stationKey(name);
  return {
    id: `custom:${key}`,
    name: key,
    city: cityFromStationName(key),
  };
}

const names = new WeakMap<Station[], Map<string, Station[]>>();
function stationPrefixes(stations: Station[]) {
  let index = names.get(stations);
  if (!index) {
    index = new Map();
    for (const s of stations) {
      const key = stationKey(s.name);
      if (key.length < 2) continue;
      const prefix = key.slice(0, 2);
      const bucket = index.get(prefix) ?? [];
      bucket.push(s);
      index.set(prefix, bucket);
    }
    names.set(stations, index);
  }
  return index;
}

type StationHit = { station: Station; index: number; length: number };

/** 同一位置先试更长的站名；若它会把后面另一个站吃掉，再退回较短的（合肥西安 ≠ 合肥西）。 */
function pickStationPair(hits: StationHit[]): { from?: Station; to?: Station } {
  const ranked = [...hits].sort((a, b) => a.index - b.index || b.length - a.length);
  let i = 0;
  while (i < ranked.length) {
    const start = ranked[i].index;
    let j = i;
    while (j < ranked.length && ranked[j].index === start) j += 1;
    for (const from of ranked.slice(i, j)) {
      const to = ranked.find((hit) => hit.index >= from.index + from.length);
      if (to) return { from: from.station, to: to.station };
    }
    i = j;
  }
  return { from: ranked[0]?.station, to: undefined };
}

export function extractStationPair(
  text: string,
  stations: Station[],
): { from?: Station; to?: Station; fromName?: string; toName?: string } {
  const normalized = text.replace(/\s+/g, "");
  const index = stationPrefixes(stations);
  const hits: StationHit[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < normalized.length - 1; i++) {
    for (const station of index.get(normalized.slice(i, i + 2)) ?? []) {
      const key = stationKey(station.name);
      if (seen.has(station.id) || !normalized.startsWith(key, i)) continue;
      seen.add(station.id);
      hits.push({ station, index: i, length: key.length + Number(normalized[i + key.length] === "站") });
    }
  }

  const { from, to } = pickStationPair(hits);
  return {
    from,
    to,
    fromName: from?.name,
    toName: to?.name,
  };
}
