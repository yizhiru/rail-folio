import { describe, expect, it } from "vitest";
import {
  buildMapGraph,
  countUnplottedTrips,
  DEFAULT_MAP_GRANULARITY,
  parseMapGranularity,
  lineLegendSamples,
  lineCurveness,
  mapLineVisual,
  stationCounts,
  stationVisits,
  tripLines,
  zoomScale,
} from "./buildLayers";
import { demoArchive } from "../data/seed";
import { bundledStations } from "../assets/stations";
import type { Trip } from "../domain/types";

function trip(partial: Partial<Trip>): Trip {
  return {
    id: crypto.randomUUID(),
    date: "2024-01-01",
    trainNo: "G1",
    category: "G",
    fromStationId: "a",
    toStationId: "b",
    source: "manual",
    fingerprint: crypto.randomUUID(),
    ...partial,
  };
}

describe("tripLines", () => {
  it("merges categories on the same directed OD, but keeps the reverse separate", () => {
    const trips = [
      trip({ fromStationId: "AOH", toStationId: "NJH" }),
      trip({ fromStationId: "AOH", toStationId: "NJH" }),
      trip({ fromStationId: "AOH", toStationId: "NJH", category: "D", trainNo: "D1" }),
      trip({ fromStationId: "NJH", toStationId: "AOH" }),
    ];
    const lines = tripLines(trips, bundledStations, "station");
    expect(lines).toHaveLength(2);
    expect(lines.find((line) => line.fromId === "AOH")?.count).toBe(3);
    expect(lines.find((line) => line.fromId === "NJH")?.count).toBe(1);
    expect(lines[0].fromName).toBe("上海虹桥");
  });

  it("builds lines for every demo trip", () => {
    const archive = demoArchive(bundledStations);
    expect(tripLines(archive.trips, bundledStations, "station")).toHaveLength(archive.trips.length);
  });

  it("records first / last date per direction", () => {
    const lines = tripLines(
      [
        trip({ fromStationId: "AOH", toStationId: "NJH", date: "2024-03-02" }),
        trip({ fromStationId: "AOH", toStationId: "NJH", date: "2023-11-20", category: "D", trainNo: "D1" }),
        trip({ fromStationId: "AOH", toStationId: "NJH", date: "2025-01-05" }),
      ],
      bundledStations,
      "station",
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].firstDate).toBe("2023-11-20");
    expect(lines[0].lastDate).toBe("2025-01-05");
  });
});

describe("stationVisits / countUnplottedTrips", () => {
  it("splits departures and arrivals per station", () => {
    const visits = stationVisits([
      trip({ fromStationId: "AOH", toStationId: "NJH" }),
      trip({ fromStationId: "NJH", toStationId: "AOH" }),
      trip({ fromStationId: "AOH", toStationId: "NJH" }),
    ]);
    expect(visits.get("AOH")).toEqual({ departures: 2, arrivals: 1 });
    expect(visits.get("NJH")).toEqual({ departures: 1, arrivals: 2 });
  });

  it("counts trips with an endpoint that has no coordinates", () => {
    const stations = [...bundledStations, { id: "custom:无坐标", name: "无坐标" }];
    const trips = [
      trip({ fromStationId: "AOH", toStationId: "NJH" }),
      trip({ fromStationId: "NJH", toStationId: "custom:无坐标" }),
      trip({ fromStationId: "custom:无坐标", toStationId: "AOH" }),
      trip({ fromStationId: "AOH", toStationId: "missing-station" }),
    ];
    expect(countUnplottedTrips(trips, stations, "station")).toBe(3);
  });
});

describe("lineCurveness / zoomScale", () => {
  it("flattens long lines but keeps a visible arc for short ones", () => {
    const shanghai = { lng: 121.3, lat: 31.2 };
    const suzhou = { lng: 120.6, lat: 31.3 };
    const urumqi = { lng: 87.6, lat: 43.8 };
    const short = lineCurveness(shanghai, suzhou);
    const long = lineCurveness(shanghai, urumqi);
    expect(short).toBeGreaterThan(long);
    expect(long).toBeGreaterThanOrEqual(0.14);
    expect(short).toBeLessThanOrEqual(0.3);
    // 往返是同一弧度，由方向自然分到两侧。
    expect(lineCurveness(urumqi, shanghai)).toBe(long);
  });

  it("scales marks gently and stays within bounds", () => {
    expect(zoomScale(1.15, 1.15)).toBe(1);
    expect(zoomScale(6, 1.15)).toBeGreaterThan(1);
    expect(zoomScale(6, 1.15)).toBeLessThanOrEqual(1.7);
    expect(zoomScale(12, 1.15)).toBeLessThanOrEqual(1.7);
    expect(zoomScale(0.8, 1.15)).toBeLessThan(1);
    expect(zoomScale(0.8, 1.15)).toBeGreaterThanOrEqual(0.8);
    expect(zoomScale(Number.NaN, 1.15)).toBe(1);
  });
});

describe("lineLegendSamples", () => {
  it("uses real values and preserves the reference counts for a dense network", () => {
    expect(lineLegendSamples([1, 2, 3, 4, 5, 16, 20]).map((s) => s.count)).toEqual([1, 2, 5, 20]);
  });
  it("handles empty, single and repeated frequencies", () => {
    expect(lineLegendSamples([])).toEqual([]);
    expect(lineLegendSamples([3, 3]).map((s) => s.label)).toEqual(["3 次"]);
    expect(lineLegendSamples([2, 1, 2, 12]).map((s) => s.count)).toEqual([1, 2, 12]);
  });
  it("combines saturated samples but preserves an exact upper end", () => {
    expect(lineLegendSamples([40, 42, 1000]).map((s) => s.label)).toEqual(["40+ 次"]);
    expect(lineLegendSamples([40])[0].label).toBe("40 次");
  });
  it("provides intermediate examples even when common ticks are missing", () => {
    const samples = lineLegendSamples([31, 30, 29, 28, 27, 26, 25]);
    expect(samples.map((s) => s.count)).toEqual([25, 27, 29, 31]);
    for (const s of samples) expect(s).toMatchObject(mapLineVisual(s.count));
  });
});

describe("mapLineVisual", () => {
  it("increases width for every count up to the cap", () => {
    for (let n = 2; n <= 40; n++) {
      const prev = mapLineVisual(n - 1),
        next = mapLineVisual(n);
      expect(next.width).toBeGreaterThan(prev.width);
      expect(next.opacity).toBeGreaterThanOrEqual(prev.opacity);
      expect(next.color).toBe(prev.color);
    }
  });
  it("distinguishes 16 trips from 20 even when both dominate the map", () => {
    expect(mapLineVisual(16).opacity).toBeLessThan(mapLineVisual(20).opacity);
    expect(mapLineVisual(20).width).toBeCloseTo(4.1, 2);
  });
  it("uses equal increments for each doubling", () => {
    const w = (n: number) => mapLineVisual(n).width;
    expect(w(2) - w(1)).toBeCloseTo(w(20) - w(10));
  });
  it("bounds single trips and heavy commuting traffic", () => {
    expect(mapLineVisual(1)).toMatchObject({ width: 1.1, opacity: 0.32 });
    expect(mapLineVisual(10000)).toEqual(mapLineVisual(40));
    expect(mapLineVisual(10000).width).toBeCloseTo(4.8);
    expect(mapLineVisual(10000).opacity).toBe(0.96);
  });
});

describe("stationCounts", () => {
  it("counts both ends of every trip", () => {
    const counts = stationCounts([
      trip({ fromStationId: "AOH", toStationId: "NJH" }),
      trip({ fromStationId: "NJH", toStationId: "custom:无坐标" }),
    ]);
    expect(counts.get("NJH")).toBe(2);
    expect(counts.get("AOH")).toBe(1);
  });
});

describe("parseMapGranularity", () => {
  it("defaults to city and accepts only known values", () => {
    expect(DEFAULT_MAP_GRANULARITY).toBe("city");
    expect(parseMapGranularity(null)).toBe("city");
    expect(parseMapGranularity("nonsense")).toBe("city");
    expect(parseMapGranularity("station")).toBe("station");
    expect(parseMapGranularity("city")).toBe("city");
  });
});

describe("buildMapGraph", () => {
  // 上海虹桥 / 上海南 同属上海，杭州东 / 杭州 同属杭州。
  const trips = [
    trip({ fromStationId: "AOH", toStationId: "HGH" }),
    trip({ fromStationId: "AOH", toStationId: "HGH" }),
    trip({ fromStationId: "SNH", toStationId: "HZH", category: "D", trainNo: "D1" }),
    trip({ fromStationId: "HGH", toStationId: "AOH" }),
  ];

  it("keeps one node per station in station mode", () => {
    const graph = buildMapGraph(trips, bundledStations, "station");
    expect([...graph.nodes.keys()].sort()).toEqual(["AOH", "HGH", "HZH", "SNH"]);
    expect(graph.lines).toHaveLength(3);
    expect(graph.nodes.get("AOH")).toMatchObject({ lng: 121.3162, lat: 31.196, name: "上海虹桥" });
  });

  it("merges stations of the same city into one node and one line per direction", () => {
    const graph = buildMapGraph(trips, bundledStations, "city");
    expect([...graph.nodes.keys()].sort()).toEqual(["city:上海", "city:杭州"]);
    const out = graph.lines.find((line) => line.fromId === "city:上海");
    expect(out).toMatchObject({ fromName: "上海", toName: "杭州", count: 3 });
    expect(out?.fromStations.sort()).toEqual(["上海南", "上海虹桥"]);
    expect(out?.toStations.sort()).toEqual(["杭州", "杭州东"]);
    expect(graph.lines.find((line) => line.fromId === "city:杭州")?.count).toBe(1);
  });

  it("places a city at the visit-weighted centre of its stations", () => {
    const graph = buildMapGraph(trips, bundledStations, "city");
    const shanghai = graph.nodes.get("city:上海");
    // 虹桥 3 次、上海南 1 次。
    expect(shanghai?.lng).toBeCloseTo((121.3162 * 3 + 121.4249) / 4, 6);
    expect(shanghai?.lat).toBeCloseTo((31.196 * 3 + 31.155) / 4, 6);
    expect(shanghai).toMatchObject({ departures: 3, arrivals: 1 });
    expect(shanghai?.stations).toEqual([
      { name: "上海虹桥", count: 3 },
      { name: "上海南", count: 1 },
    ]);
  });

  it("does not draw trips inside one city, but still counts them", () => {
    const inCity = [
      trip({ fromStationId: "AOH", toStationId: "SNH" }),
      trip({ fromStationId: "AOH", toStationId: "NJH" }),
    ];
    const city = buildMapGraph(inCity, bundledStations, "city");
    expect(city.internal).toBe(1);
    expect(city.lines).toHaveLength(1);
    expect(city.unplotted).toBe(0);
    const station = buildMapGraph(inCity, bundledStations, "station");
    expect(station.internal).toBe(0);
    expect(station.lines).toHaveLength(2);
  });

  it("counts trips whose city has no coordinates as unplotted", () => {
    const stations = [...bundledStations, { id: "custom:无坐标", name: "无坐标站" }];
    const graph = buildMapGraph(
      [
        trip({ fromStationId: "AOH", toStationId: "NJH" }),
        trip({ fromStationId: "NJH", toStationId: "custom:无坐标" }),
      ],
      stations,
      "city",
    );
    expect(graph.unplotted).toBe(1);
    expect(graph.nodes.get("city:无坐标站")?.lng).toBeUndefined();
  });

  it("falls back to the station id for unknown stations", () => {
    const graph = buildMapGraph(
      [trip({ fromStationId: "AOH", toStationId: "missing-station" })],
      bundledStations,
      "city",
    );
    expect(graph.nodes.get("missing-station")?.name).toBe("missing-station");
    expect(graph.unplotted).toBe(1);
  });
});
