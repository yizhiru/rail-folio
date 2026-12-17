import { useMemo, useState } from "react";
import type { Station, Trip } from "../../domain/types";
import { useMapGranularity } from "./useMapGranularity";
import type { Selection } from "./mapView";
import { noFilters, filterOptions, filterMapTrips, type MapFilters } from "./MapFilters";

export function useExplorer(stations: Station[], all: Trip[], year?: string) {
  const source = useMemo(() => (year ? all.filter((t) => t.date.startsWith(year)) : all), [all, year]);
  const [filters, setFilters] = useState(noFilters);
  const options = useMemo(() => filterOptions(source, stations), [source, stations]);
  const trips = useMemo(() => filterMapTrips(source, filters, options.cities), [source, filters, options]);
  const [granularity, set] = useMapGranularity();
  const [selection, select] = useState<Selection | null>(null);
  function reveal(next: Selection) {
    select(next);
    document.querySelector(".explorer")?.scrollIntoView({ block: "center" });
  }
  return {
    trips,
    active: filters !== noFilters,
    reset() {
      select(null);
      setFilters(noFilters);
    },
    map: {
      selection,
      select,
      granularity,
      onGranularityChange: set,
      filter: {
        source,
        year,
        options,
        filters,
        apply(next: MapFilters) {
          select(null);
          setFilters(Object.values(next).some(Boolean) ? next : noFilters);
        },
      },
    },
    city(name: string) {
      set("city");
      reveal({ fromId: "city:" + name });
    },
    route(from: string, to: string) {
      set("station");
      reveal({
        fromId: stations.find((s) => s.name === from)?.id ?? from,
        toId: stations.find((s) => s.name === to)?.id ?? to,
      });
    },
  };
}
