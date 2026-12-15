import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { allStations } from "../assets/stations";
import {
  mergeEdit,
  trashTrips,
  restoreTrips,
  mergeStations,
  upsertTrips as upsertTripsOp,
} from "../data/archiveOps";
import { ArchiveWriter } from "../data/archiveWriter";
import { emptyArchive } from "../data/archiveSchema";
import { loadArchive, saveArchive } from "../data/repository";
import type { Archive, Station, Trip, TripInput } from "../domain/types";

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function useArchive() {
  const [archive, setArchive] = useState<Archive>(emptyArchive());
  const [readOnly, setReadOnly] = useState(false);
  const [undo, setUndo] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const writerRef = useRef<ArchiveWriter | null>(null);
  writerRef.current ??= new ArchiveWriter(saveArchive, setArchive);
  const writer = writerRef.current;
  const stations = useMemo(() => allStations(archive), [archive.customStations]);

  const commit = useCallback(
    async (recipe: (current: Archive) => Archive): Promise<boolean> => {
      try {
        await writer.commit(recipe);
        setError(null);
        return true;
      } catch (err) {
        setError(describe(err));
        return false;
      }
    },
    [writer],
  );

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => (cancelled ? undefined : loadArchive()))
      .then((result) => {
        if (cancelled || !result) return;
        if (!result.recovered) writer.initialize(result.archive);
        if (result.notice) setNotice(result.notice);
        if (result.recovered) {
          setReadOnly(true);
          setNotice(
            `原档案无法读取（${result.recovered.reason}），已备份到 ${result.recovered.backupPath}，请先检查备份。`,
          );
        }
        setReady(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setReadOnly(true);
        setError(`读取档案失败：${describe(err)}。为避免覆盖数据，本次运行不会写入。`);
        setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [writer]);

  const upsertTrips = useCallback(
    async (inputs: TripInput[]) => {
      let saved: Trip[] = [];
      let duplicates: Array<Trip | undefined> = [];
      const persisted = await commit((current) => {
        const result = upsertTripsOp(current, inputs);
        saved = result.saved;
        duplicates = result.duplicates;
        return result.archive;
      });
      return { saved, duplicates, persisted };
    },
    [commit],
  );

  const upsertTrip = useCallback(
    async (input: TripInput) => {
      const result = await upsertTrips([input]);
      return { trip: result.saved[0], duplicate: result.duplicates[0], persisted: result.persisted };
    },
    [upsertTrips],
  );

  async function replaceArchive(next: Archive) {
    try {
      setError(null);
      await writer.commit((current) => {
        if (current !== archive) throw new Error("档案已更新，请重新预览");
        return next;
      }, true);
      setUndo([]);
      setNotice("已恢复档案，替换前的内容可在历史备份中查找");
      return true;
    } catch (e) {
      setError(describe(e));
      return false;
    }
  }
  const mergeConflict = (input: TripInput, target: string) =>
    commit((current) => mergeEdit(current, input, target));
  const mergeFile = (file: Archive) =>
    commit((current) => {
      const customStations = mergeStations(current.customStations, file.customStations);
      return upsertTripsOp(
        { ...current, customStations },
        file.trips
          .filter((t) => t.source !== "demo")
          .map((t) => ({ ...t, id: undefined, source: "json-import" as const })),
      ).archive;
    });
  async function deleteRows(ids: string[]) {
    const ok = await commit((current) => trashTrips(current, new Set(ids)));
    if (ok) setUndo(ids);
    return ok;
  }
  async function restoreRows(ids: string[]) {
    const ok = await commit((current) => restoreTrips(current, new Set(ids)));
    if (ok) setUndo([]);
    return ok;
  }

  const addCustomStation = useCallback(
    (name: string): Station => {
      return writer.ensureStation(name);
    },
    [writer],
  );

  return {
    archive,
    stations,
    ready,
    readOnly,
    undo,
    setUndo,
    deleteRows,
    restoreRows,
    mergeFile,
    mergeConflict,
    error,
    notice,
    dismissNotice: () => setNotice(null),
    upsertTrip,
    upsertTrips,

    replaceArchive,
    addCustomStation,
  };
}

export type ArchiveState = ReturnType<typeof useArchive>;
