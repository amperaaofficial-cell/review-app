export const isCurrentService = (status) => !["delivered", "completed", "cancelled", "declined"].includes(status);

export function serviceTone(kind, status) {
  if (!isCurrentService(status)) return "";
  if (kind === "room" && status === "confirmed") return "confirmed";
  if (kind === "room" && status === "checked_in") return "checked-in";
  return "new";
}

export function serviceActivity(stats = [], kind) {
  const active = stats.filter((s) => s.count > 0 && isCurrentService(s._id));
  const count = active.reduce((n, s) => n + s.count, 0);
  const tone = !count ? "" : kind !== "room" || active.some((s) => s._id === "requested")
    ? "new" : active.some((s) => s._id === "confirmed") ? "confirmed" : "checked-in";
  return { count, tone };
}
