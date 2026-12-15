import type { Trip, TripStatus } from "./types";
export const STATUS = { planned: "待出行", completed: "已出行", cancelled: "已取消" } as const;
export function parseStatus(label: string) {
  if (!label || label === "自动") return undefined;
  return (Object.keys(STATUS) as TripStatus[]).find((key) => STATUS[key] === label) ?? "invalid";
}
export function localMinute(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
// 旧档案按当地开车时间推断。当天没有时刻的票等到次日，用户可手动确认。
export function statusOf(
  trip: Pick<Trip, "date" | "departureTime" | "status">,
  now = localMinute(),
): TripStatus {
  if (trip.status === "cancelled") return "cancelled";
  if (trip.status === "planned" || trip.date > now.slice(0, 10)) return "planned";
  if (trip.status === "completed") return "completed";
  return trip.date + "T" + (trip.departureTime?.padStart(5, "0") ?? "24:00") <= now ? "completed" : "planned";
}
