import { useQuery } from "@tanstack/react-query";
import { get } from "@/lib/api";

export default function StoreReviewAlertBadge({ collapsed = false }) {
  const { data, isError } = useQuery({
    queryKey: ["stores", "review-alerts"],
    queryFn: () => get("/super/stores/review-alerts"),
    staleTime: 15000,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
  });
  const count = data?.count || 0;
  if (isError || count <= 0) return null;
  const label = `${count} ${count === 1 ? "store has" : "stores have"} 40% or less reviews remaining`;
  return (
    <span
      data-testid="store-review-alert-count"
      aria-label={label}
      title={label}
      className={`inline-flex shrink-0 items-center justify-center h-5 min-w-5 px-1 rounded-full bg-[#DC2626] text-white text-[11px] font-bold tabular-nums leading-none ${collapsed ? "absolute -top-1 -right-1" : "ml-auto"}`}
    >
      {count}
    </span>
  );
}
