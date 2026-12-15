import { tripFingerprint } from "../domain/fingerprint";
import { annotateDuplicateDraft, tripNeedsFill, fillMissingTripFields } from "../domain/tripFill";
import type { Station, Trip, TripDraft, TripInput } from "../domain/types";
import { findTrainNoMatches, parseTicketText } from "./parseTicket";

const DATE_HINT = /(?:\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日)|(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/;
const NUMERIC_TRAIN = /(?<![A-Za-z0-9])(\d{3,5})(?!\d)/;
const DATE_STRIP = /\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g;

function looksLikeTripLine(line: string): boolean {
  return findTrainNoMatches(line).length > 0 || DATE_HINT.test(line);
}

function looksLikeHeader(line: string): boolean {
  return /车次/.test(line) && /出发/.test(line) && findTrainNoMatches(line).length === 0;
}

function fallbackNumericTrain(text: string): string | undefined {
  const stripped = text.replace(DATE_STRIP, " ");
  return NUMERIC_TRAIN.exec(stripped)?.[1];
}

function splitAtTrainNumbers(text: string): string[] {
  const hits = findTrainNoMatches(text);
  if (hits.length < 2) return [text.trim()].filter(Boolean);
  return hits
    .map((hit, index) => {
      const end = hits[index + 1]?.index ?? text.length;
      const body = text.slice(hit.index, end).trim();
      if (index > 0) return body;
      const prefix = text.slice(0, hit.index).trim();
      return [prefix, body].filter(Boolean).join(" ");
    })
    .filter(Boolean);
}

/** 把粘贴文本拆成「一条行程一段」。一行一条优先；否则按车次切开；再否则整段当一条。 */
export function splitSmartTripText(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const lines = normalized
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !looksLikeHeader(line));

  if (lines.length === 0) return [];

  const tripLines = lines.filter(looksLikeTripLine);
  // 每一行都像一条完整记录（都带日期或车次）才按行拆，避免把一张票的多行拆散。
  if (lines.length >= 2 && tripLines.length === lines.length) {
    return tripLines.flatMap((line) =>
      findTrainNoMatches(line).length >= 2 ? splitAtTrainNumbers(line) : [line],
    );
  }

  if (findTrainNoMatches(normalized).length >= 2) {
    return splitAtTrainNumbers(normalized);
  }

  return lines.length === 1 ? lines : [normalized];
}

/** 把用户粘贴的多条行程收成导入草稿，站名用中文即可。 */
export function draftsFromSmartText(text: string, stations: Station[], existing: Trip[] = []): TripDraft[] {
  const drafts: TripDraft[] = [];
  const seen = new Map<string, TripDraft>();

  for (const chunk of splitSmartTripText(text)) {
    const draft = parseTicketText(chunk, stations, "manual");
    if (!draft.parsed.trainNo) {
      const numeric = fallbackNumericTrain(chunk);
      if (numeric) {
        draft.parsed.trainNo = numeric;
        draft.needsReview = !draft.parsed.date || !draft.parsed.fromName || !draft.parsed.toName;
        draft.selected = !draft.needsReview;
        draft.confidence = draft.needsReview ? 0.45 : 0.78;
      }
    }
    const empty = !draft.parsed.date && !draft.parsed.trainNo && !draft.parsed.fromName && !draft.parsed.toName;
    if (empty) continue;

    const { date, trainNo, fromStationId, toStationId } = draft.parsed;
    if (date && trainNo && fromStationId && toStationId) {
      const key = tripFingerprint(date, trainNo, fromStationId, toStationId);
      const first = seen.get(key);
      if (first) {
        first.parsed = fillMissingTripFields(first.parsed, draft.parsed) ?? first.parsed;
        continue;
      }
      seen.set(key, draft);
    }
    drafts.push(draft);
  }

  const lookup = new Map(existing.map((t) => [t.fingerprint, t]));
  return drafts.map((d) => annotateDuplicateDraft(d, lookup));
}

export function tripInputsFromDrafts(
  drafts: TripDraft[],
  ensureStation: (name: string) => Station,
  existing: Trip[],
) {
  let skippedDup = 0;
  let skippedIncomplete = 0;
  const inputs: TripInput[] = [];
  const importedIds: string[] = [];
  const groups = new Map<string, { row: TripInput; ids: string[] }>();
  const lookup = new Map(existing.map((t) => [t.fingerprint, t]));
  let supplements = 0;
  let cancellations = 0;
  const unchangedIds: string[] = [];
  for (const { selected, id, parsed: p } of drafts) {
    if (!selected) continue;
    const from = p.fromName?.trim(),
      to = p.toName?.trim(),
      date = p.date?.trim(),
      trainNo = p.trainNo?.trim();
    if (!from || !to || !date || !trainNo) {
      skippedIncomplete++;
      continue;
    }
    if (p.id && p.source === "12306" && p.status === "cancelled") {
      const old = lookup.get(tripFingerprint(date, trainNo, p.fromStationId!, p.toStationId!));
      if (
        !old ||
        old.id !== p.id ||
        old.notes !== p.notes ||
        old.source !== "12306" ||
        old.status === "cancelled"
      ) {
        skippedIncomplete++;
        continue;
      }
      inputs.push({ ...old, status: "cancelled" });
      importedIds.push(id);
      cancellations++;
      continue;
    }
    const row: TripInput = {
      date,
      trainNo,
      fromStationId: ensureStation(from).id,
      toStationId: ensureStation(to).id,
      departureTime: p.departureTime || undefined,
      arrivalTime: p.arrivalTime || undefined,
      arrivalDayOffset: p.arrivalDayOffset,
      ticketPrice: p.ticketPrice,
      seatClass: p.seatClass || undefined,
      notes: p.notes,
      distanceKm: p.distanceKm,
      status: p.status,
      source: p.source ?? "manual",
    };
    const key = tripFingerprint(date, trainNo, row.fromStationId, row.toStationId);
    const group = groups.get(key);
    if (group) {
      group.row = fillMissingTripFields(group.row, row) ?? group.row;
      group.ids.push(id);
      skippedDup++;
    } else groups.set(key, { row, ids: [id] });
  }
  for (const [key, { row, ids }] of groups) {
    const old = lookup.get(key);
    if (old && !tripNeedsFill(old, row)) {
      skippedDup++;
      unchangedIds.push(...ids);
      continue;
    }
    if (old) supplements++;
    inputs.push(row);
    importedIds.push(...ids);
  }
  return { inputs, importedIds, skippedDup, skippedIncomplete, unchangedIds, supplements, cancellations };
}
