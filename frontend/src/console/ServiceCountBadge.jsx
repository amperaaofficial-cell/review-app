import { useQuery } from "@tanstack/react-query";
import { get } from "@/lib/api";
import { serviceActivity } from "./serviceActivity";

export default function ServiceCountBadge({ storeId, kind, collapsed = false }) {
  const { data, isError } = useQuery({
    queryKey: ["services", storeId, kind],
    queryFn: () => get(`/stores/${storeId}/service-requests`, { kind, live: true }),
    enabled: !!storeId,
    refetchInterval: 15000,
    staleTime: 10000,
  });
  const { count, tone } = serviceActivity(data?.stats, kind);
  if (isError || count <= 0) return null;
  const label = `${count} active ${kind === "room" ? "room bookings" : "table orders"}${kind === "room" ? ` (${tone === "new" ? "new booking awaiting confirmation" : tone === "confirmed" ? "confirmed bookings" : "guests checked in"})` : ""}`;
  return <span data-testid={`service-count-${kind}`} data-service-tone={tone} aria-label={label} title={label}
    className={`service-count inline-flex shrink-0 items-center justify-center h-5 min-w-5 px-1 rounded-full text-white text-[11px] font-bold tabular-nums leading-none ${collapsed ? "absolute top-0 right-0" : "ml-auto"}`}>
    {count}
  </span>;
}
