import { emptyArchive, normalizeArchive } from "./archiveSchema";
import { allStations } from "../assets/stations";
import { ensureStation } from "../ingest/matchStation";
import type { Archive, Station } from "../domain/types";

/** 事务串行计算并写盘；只有成功落盘的快照可以参与去重和发布到 UI。 */
export class ArchiveWriter {
  private current = emptyArchive();
  private stations = allStations(this.current);
  private writable = false;
  private queue: Promise<unknown> = Promise.resolve();
  private pendingStations = new Map<string, Station>();

  constructor(
    private save: (archive: Archive, restore?: boolean) => Promise<void>,
    private publish: (archive: Archive) => void,
  ) {}

  initialize(archive: Archive) {
    this.current = archive;
    this.stations = allStations(archive);
    this.pendingStations.clear();
    this.writable = true;
    this.publish(archive);
  }

  ensureStation(name: string): Station {
    const station = ensureStation(name, this.stations);
    if (station.id.startsWith("custom:")) this.pendingStations.set(station.id, station);
    return station;
  }

  commit(recipe: (archive: Archive) => Archive, restore = false): Promise<void> {
    const stations = restore ? new Map<string, Station>() : new Map(this.pendingStations);
    const run = this.queue.then(async () => {
      if (!this.writable) throw new Error("档案尚未成功读取，为避免覆盖数据已禁止写入");
      const next = recipe(this.current);
      const used = new Set(next.trips.flatMap((trip) => [trip.fromStationId, trip.toStationId]));
      const customs = new Map(next.customStations.map((station) => [station.id, station]));
      for (const [id, station] of stations) {
        if (used.has(id) && !customs.has(id)) customs.set(id, station);
      }
      const snapshot =
        customs.size === next.customStations.length ? next : { ...next, customStations: [...customs.values()] };
      normalizeArchive(snapshot, "manual");
      await this.save(snapshot, restore);
      if (snapshot.customStations !== this.current.customStations) this.stations = allStations(snapshot);
      this.current = snapshot;
      if (restore) this.pendingStations.clear();
      for (const id of customs.keys()) this.pendingStations.delete(id);
      this.publish(snapshot);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
