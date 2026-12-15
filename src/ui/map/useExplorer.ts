import { useState } from "react";
import type { Station } from "../../domain/types";
import { useMapGranularity } from "./useMapGranularity";
import type { Selection } from "./TripMap";

export function useExplorer(stations: Station[]) {
  const [granularity, set] = useMapGranularity();
  const [selection, select] = useState<Selection | null>(null);
  function reveal(next: Selection) {
    select(next);
    document.querySelector(".explorer")?.scrollIntoView({ block: "center" });
  }
  return {
    map: { selection, select, granularity, onGranularityChange: set },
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
