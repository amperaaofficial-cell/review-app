import SearchableSelect from "@/console/SearchableSelect";
import { useTablePage } from "./TablePagination";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { get, fmtDate, fmtDateTime } from "@/lib/api";
import { Loading, Badge, Empty, Pager, TableWrap, Stat } from "@/console/kit";

export default function StoreReviews({ storeId }) {
  const [rating, setRating] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const usagePaging = useTablePage(storeId);
  const q = useQuery({
    queryKey: ["store-reviews", storeId, rating, page, size, usagePaging.page, usagePaging.size],
    queryFn: () =>
      get(`/stores/${storeId}/reviews`, { rating: rating || undefined, page, size, usage_page: usagePaging.page, usage_size: usagePaging.size }),
    placeholderData: (p) => p,
  });
  if (q.isLoading) return <Loading rows={6} />;
  const d = q.data;
  const now = Date.now();
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat
          label="Assigned templates"
          value={d.total}
          testid="reviews-total"
        />
        <Stat
          label="Copies from this store"
          value={d.usage_count}
          testid="reviews-usage-count"
        />
      </div>
      <TableWrap>
        <div className="px-4 py-3 border-b border-[#DFE7F2] flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-bold">Available review suggestions</p>
          <SearchableSelect
            className="inp w-36 h-8"
            value={rating}
            onChange={(e) => {
              setRating(e.target.value);
              setPage(1);
            }}
            data-testid="reviews-rating-filter"
          >
            <option value="">All ratings</option>
            {[5, 4, 3, 2, 1].map((r) => (
              <option key={r} value={r}>
                {r} stars
              </option>
            ))}
          </SearchableSelect>
        </div>
        {d.templates.length === 0 ? (
          <Empty
            title="No templates assigned"
            desc="Super Admin assigns review suggestions to your store."
          />
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Rating</th>
                <th>Text</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {d.templates.map((t) => {
                const cool =
                  t.next_eligible_at && new Date(t.next_eligible_at) > now;
                return (
                  <tr key={t.id} data-testid={`store-template-row-${t.id}`}>
                    <td className="whitespace-nowrap font-bold">{t.rating}★</td>
                    <td className="min-w-[240px] text-[13px]">{t.text}</td>
                    <td className="whitespace-nowrap">
                      {!t.active ? (
                        <Badge s="off">Inactive</Badge>
                      ) : cool ? (
                        <Badge s="cooldown">
                          Until {fmtDate(t.next_eligible_at)}
                        </Badge>
                      ) : (
                        <Badge s="available" />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <Pager page={page} total={d.total} size={size} setSize={setSize} setPage={setPage} />
      </TableWrap>
      <TableWrap pagination={{ ...usagePaging, total: d.usage_count, busy: q.isFetching }}>
        <div className="px-4 py-3 border-b border-[#DFE7F2]">
          <p className="text-sm font-bold">Recent suggestion copies</p>
          <p className="text-xs text-[#64748B]">
            Copy events recorded by the app — not confirmed Google reviews.
          </p>
        </div>
        {d.usage.length === 0 ? (
          <Empty title="No copies yet" />
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>When</th>
                <th>Rating</th>
                <th>Text</th>
                <th>Edited</th>
                <th>Eligible again</th>
              </tr>
            </thead>
            <tbody>
              {d.usage.map((u) => (
                <tr key={u.id}>
                  <td className="whitespace-nowrap text-xs">
                    {fmtDateTime(u.copied_at)}
                  </td>
                  <td className="font-bold">{u.rating}★</td>
                  <td className="min-w-[220px] text-[13px]">{u.text}</td>
                  <td>{u.edited ? "Yes" : "No"}</td>
                  <td className="whitespace-nowrap text-xs">
                    {fmtDate(u.next_eligible_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </TableWrap>
    </div>
  );
}
