import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { get } from "@/lib/api";

export function useFeaturePages(store, feature, filters = {}) {
  const qc = useQueryClient();
  return useInfiniteQuery({
    queryKey: ["public-feature", store.slug, feature, filters],
    enabled: !!store.compact,
    initialPageParam: "",
    staleTime: 5 * 60_000,
    gcTime: 15 * 60_000,
    retry: 1,
    queryFn: async ({ pageParam, signal }) => {
      const page = await get(`/public/stores/${store.slug}/features/${feature}`, { ...filters, cursor: pageParam, limit: 24 }, signal);
      if (feature === "items") {
        // Only visited pages enter shared memory, so checkout can find their items.
        qc.setQueryData(["public-store", store.slug], (previous) => previous ? {
          ...previous, menu: { ...previous.menu, items: [...new Map([...(previous.menu?.items || []), ...page.items].map(item => [item.id, item])).values()] },
        } : previous);
      }
      return page;
    },
    getNextPageParam: (last) => last.next_cursor || undefined,
  });
}

export const pageItems = (query) => (query.data?.pages || []).flatMap(page => page.items);
