import { Children, cloneElement, createElement, isValidElement, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { get, errMsg } from "@/lib/api";

export function usePagedTableQuery({ queryKey, url, params = {}, ...options }) {
  const paging = useTablePage([url, params]);
  const query = useQuery({
    ...options,
    queryKey: [...queryKey, paging.page, paging.size],
    queryFn: () => get(url, { ...params, page: paging.page, size: paging.size }),
  });
  const rows = Array.isArray(query.data) ? query.data : query.data?.items;
  return { ...query, data: rows, paging: {
    ...paging, total: query.data?.total ?? rows?.length, busy: query.isFetching,
    error: query.isError ? errMsg(query.error) : null, retry: () => query.refetch(),
  } };
}

export function useTablePage(resetKey = "", initialSize = 20) {
  const key = JSON.stringify(resetKey);
  const [state, setState] = useState({ key, page: 1, size: initialSize });
  const current = state.key === key ? state : { key, page: 1, size: state.size };
  if (state.key !== key) setState(current);
  const setPage = (page) => setState((s) => ({ ...s, page: Math.max(1, Number(page) || 1) }));
  const setSize = (size) => setState((s) => ({ ...s, page: 1, size: Number(size) }));
  return { page: current.page, size: current.size, setPage, setSize };
}

export function Pager({ page = 1, total, size = 20, setPage, setSize, busy = false }) {
  const hasTotal = total !== undefined && total !== null;
  total = Math.max(0, Number(total) || 0);
  const pages = Math.max(1, Math.ceil(total / size));
  const active = hasTotal ? Math.min(page, pages) : page;
  useEffect(() => { if (hasTotal && !busy && page > pages) setPage(pages); }, [hasTotal, busy, page, pages, setPage]);
  const start = Math.max(1, Math.min(active - 2, pages - 4));
  const numbers = Array.from({ length: Math.min(5, pages) }, (_, i) => start + i);
  const button = (value) => <button type="button" key={value} className={`btn-outline btn-sm table-page-button ${value === active ? "table-page-current" : ""}`} aria-label={`Page ${value}`} aria-current={value === active ? "page" : undefined} disabled={busy} onClick={() => setPage(value)}>{value.toLocaleString()}</button>;
  return <nav className="table-pager text-xs text-[#64748B]" aria-label="Table pagination" data-testid="pager">
    <span role="status" aria-live="polite">{total ? `${((active - 1) * size + 1).toLocaleString()}–${Math.min(active * size, total).toLocaleString()}` : "0–0"} of {total.toLocaleString()} items</span>
    <div className="flex flex-wrap items-center gap-1">
      <button type="button" className="btn-icon" disabled={busy || active <= 1} onClick={() => setPage(active - 1)} aria-label="Previous page" data-testid="pager-prev"><ChevronLeft /></button>
      {start > 1 && <>{button(1)}{start > 2 && <span className="px-1" aria-hidden="true">…</span>}</>}
      {numbers.map(button)}
      {start + numbers.length <= pages && <>{start + numbers.length < pages && <span className="px-1" aria-hidden="true">…</span>}{button(pages)}</>}
      <button type="button" className="btn-icon" disabled={busy || active >= pages} onClick={() => setPage(active + 1)} aria-label="Next page" data-testid="pager-next"><ChevronRight /></button>
      {setSize && <label className="flex items-center gap-2 ml-2"><span className="sr-only">Rows per page</span><select className="inp table-page-size" aria-label="Rows per page" value={size} disabled={busy} onChange={(e) => { setPage(1); setSize(Number(e.target.value)); }}>{[...new Set([10, 20, 25, 30, 50, 100, size])].sort((a, b) => a - b).map((n) => createElement("option", { key: n, value: n }, `${n} / page`))}</select></label>}
    </div>
  </nav>;
}

function walk(children, transform) {
  return Children.map(children, (child) => {
    if (!isValidElement(child)) return child;
    const result = transform(child);
    if (result !== child) return result;
    // Only inspect elements rendered here; custom components own their children.
    return child.props.children && (typeof child.type === "string" || child.type === Symbol.for("react.fragment"))
      ? cloneElement(child, {}, walk(child.props.children, transform)) : child;
  });
}

function TableViewport({ table, pagination, remote }) {
  const viewport = useRef(null);
  let rows = [];
  walk(table.props.children, (child) => { if (child.type === "tbody") rows.push(...Children.toArray(child.props.children)); return child; });
  const local = useTablePage(rows.map((r) => r.key));
  const state = pagination || local;
  const page = Math.min(state.page, Math.max(1, Math.ceil(rows.length / state.size)));
  const body = remote ? table : cloneElement(table, {}, walk(table.props.children, (child) => child.type === "tbody" ? cloneElement(child, {}, rows.slice((page - 1) * state.size, page * state.size)) : child));
  useEffect(() => { if (viewport.current) { viewport.current.scrollTop = 0; } }, [state.page, state.size]);
  return <><div ref={viewport} className="table-viewport" tabIndex={0} role="region" aria-label="Scrollable table" aria-busy={pagination?.busy || undefined}>{body}</div>{!remote && <Pager {...state} page={page} total={rows.length} />}</>;
}

// Existing server-paginated tables can keep their Pager child. Small, fully
// loaded configuration/preview tables get independent local pagination.
export function TableWrap({ children, pagination, className = "" }) {
  const emptyPaging = useTablePage();
  let pager = null;
  let hasTable = false;
  walk(children, (child) => {
    if (child.type === Pager) pager = child;
    if (child.type === "table") hasTable = true;
    return child;
  });
  const content = walk(children, (child) => {
    if (child.type === Pager) return null;
    if (child.type === "table") return <TableViewport table={child} pagination={pagination || pager?.props} remote={!!pagination || !!pager} />;
    return child;
  });
  return <div className={`card table-frame ${className}`}>{pagination?.error && <div role="alert" className="p-4 text-sm text-red-700">{pagination.error}{pagination.retry && <button type="button" className="btn-outline btn-sm ml-3" onClick={pagination.retry}>Retry</button>}</div>}{hasTable ? content : <div className="table-viewport">{content}</div>}{pagination ? <Pager {...pagination} /> : pager || (!hasTable && <Pager {...emptyPaging} total={0} />)}</div>;
}
