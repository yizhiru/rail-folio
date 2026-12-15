import { pinyin } from "pinyin-pro";
import type { Station } from "../domain/types";
import { cityOfStation } from "../domain/city";
const cache = new WeakMap<Station, string>();
export function searchKey(station: Station) {
  let key = cache.get(station);
  if (!key) {
    const parts = pinyin(station.name, { toneType: "none", type: "array" });
    key = [
      station.name,
      cityOfStation(station),
      station.telegraphCode,
      parts.join(""),
      parts.map((p) => p[0]).join(""),
    ]
      .join(" ")
      .toLowerCase();
    cache.set(station, key);
  }
  return key;
}
