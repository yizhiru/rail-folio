import { useEffect, useState } from "react";
import type { Station } from "../domain/types";
export const STATION_DATALIST_ID = "station-list";
export default function StationDatalist({ stations }: { stations: Station[] }) {
  const [options, setOptions] = useState<{ station: Station; label: string }[]>([]);
  useEffect(() => {
    let revision = 0;
    async function query(e: Event) {
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || el.getAttribute("list") !== STATION_DATALIST_ID) return;
      const value = el.value.trim().toLowerCase();
      const token = ++revision;
      if (!value) {
        setOptions([]);
        return;
      }
      const { searchKey } = await import("./stationSearch");
      if (token !== revision) return;
      const found = stations.filter((s) => searchKey(s).includes(value));
      setOptions(
        found
          .sort((a, b) => Number(b.name.startsWith(value)) - Number(a.name.startsWith(value)))
          .slice(0, 24)
          .map((station) => ({ station, label: searchKey(station) })),
      );
    }
    document.addEventListener("input", query);
    document.addEventListener("focusin", query);
    return () => {
      revision++;
      document.removeEventListener("input", query);
      document.removeEventListener("focusin", query);
    };
  }, [stations]);
  return (
    <datalist id={STATION_DATALIST_ID}>
      {options.map(({ station: s, label }) => (
        <option key={s.id} value={s.name} label={label} />
      ))}
    </datalist>
  );
}
