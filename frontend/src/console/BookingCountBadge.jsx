import { useQuery } from "@tanstack/react-query";
import { get } from "@/lib/api";

export default function BookingCountBadge({ storeId, collapsed = false }) {
  const { data, isError } = useQuery({
    queryKey: ["bookings", storeId, "count"],
    queryFn: () => get(`/stores/${storeId}/bookings/count`),
    enabled: !!storeId,
    staleTime: 10000,
    refetchInterval: 15000,
    refetchOnWindowFocus: true,
  });
  const count = data?.count || 0;
  if (isError || count <= 0) return null;
  const label = `${count} pending appointment ${count === 1 ? "request" : "requests"}`;
  return (
    <span
      data-testid="booking-request-count"
      aria-label={label}
      title={label}
      className={`inline-flex shrink-0 items-center justify-center h-5 min-w-5 px-1 rounded-full bg-[#16A34A] text-white text-[11px] font-bold tabular-nums leading-none ${collapsed ? "absolute -top-1 -right-1" : "ml-auto"}`}
    >
      {count}
    </span>
  );
}
