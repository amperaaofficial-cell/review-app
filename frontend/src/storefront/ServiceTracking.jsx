import { useEffect, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { api, API_BASE, errMsg, fmtDateTime } from "@/lib/api";
import { money } from "@/storefront/hooks";

const finished = new Set(["delivered", "completed", "cancelled", "declined"]);
const steps = { order: ["requested", "accepted", "preparing", "ready", "delivered"], room: ["requested", "confirmed", "checked_in", "completed"] };
const statusLabel = (status) => ({ requested: "Order placed", checked_in: "Checked in", delivered: "Delivered to table" }[status] || status.replace(/_/g, " "));

export function QuantityControl({ name, quantity, onChange, disabled = false, increaseDisabled = false }) {
  return <div className="service-quantity-control" aria-label={`${name} quantity`}>
    <button type="button" className="service-quantity-button" aria-label={`Reduce ${name}`} disabled={disabled} onClick={() => onChange(-1)}><Minus size={21} /></button>
    <span key={quantity} className="service-quantity-count" aria-live="polite">{quantity}</span>
    <button type="button" className="service-quantity-button" aria-label={`Increase ${name}`} disabled={disabled || increaseDisabled || quantity >= 50} onClick={() => onChange(1)}><Plus size={21} /></button>
  </div>;
}

export function RequestTracker({ request: r, store, onChanged }) {
  const [busy, setBusy] = useState(false);
  const path = steps[r.kind] || steps.order;
  const stage = path.indexOf(r.status);
  const canCancel = r.kind === "room" ? ["requested", "confirmed"].includes(r.status) : ["requested", "accepted", "preparing", "ready"].includes(r.status);
  const cancel = async () => {
    if (!window.confirm(`Are you sure you want to cancel this ${r.kind === "room" ? "booking" : "order"}?`)) return;
    setBusy(true);
    try {
      await api.post(`/public/stores/${store.slug}/service-receipts/${r.receipt_token}/cancel`, { version: r.version });
      toast.success(r.kind === "room" ? "Booking cancelled" : "Order cancelled");
    } catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); onChanged?.(); }
  };
  return <div className="space-y-3" aria-live="polite">
    {["cancelled", "declined"].includes(r.status) ? <p className="rounded-xl bg-red-50 text-red-700 p-3 font-semibold capitalize">{r.status}</p> :
      <ol className="flex flex-col sm:flex-row gap-2 text-xs" aria-label={r.kind === "room" ? "Booking progress" : "Order progress"}>
        {path.map((status, i) => <li key={status} aria-current={i === stage ? "step" : undefined} className={`flex items-center gap-2 sm:flex-1 rounded-lg p-2 capitalize ${i <= stage ? "bg-blue-50 text-blue-800" : "bg-slate-50 text-slate-500"}`}>
          <span className={`h-5 w-5 shrink-0 grid place-items-center rounded-full ${i <= stage ? "bg-blue-600 text-white" : "border border-slate-300"} ${i === stage && !finished.has(r.status) ? "motion-safe:animate-pulse" : ""}`}>{i < stage ? "✓" : i + 1}</span>
          {status === "requested" && r.kind === "room" ? "Requested" : statusLabel(status)}
        </li>)}
      </ol>}
    {canCancel && <button className="btn-outline text-red-700 text-xs" disabled={busy} onClick={cancel}>{busy ? "Cancelling…" : r.kind === "room" ? "Cancel booking" : "Cancel order"}</button>}
    {r.status === "cancelled" && <p className="hint">Cancellation does not issue a refund. Contact the venue about recorded payments.</p>}
  </div>;
}

export function TrackingPanel({ service: s }) {
  const qc = useQueryClient();
  const [history, setHistory] = useState(false);
  const [live, setLive] = useState("Connecting to live updates…");
  const credentials = { visit_token: s.visitToken, receipt_tokens: s.saved.map((r) => r.token) };
  const qkey = ["service-tracking", s.store.slug, s.visitToken, "list", history];
  const q = useInfiniteQuery({
    queryKey: qkey,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.post(`/public/stores/${s.store.slug}/service-tracking`, { ...credentials, history, page: pageParam }).then((r) => r.data),
    getNextPageParam: (last, pages) => pages.reduce((n, p) => n + p.items.length, 0) < last.total ? pages.length + 1 : undefined,
  });
  // One fetch-based SSE connection keeps credentials out of URLs and access logs.
  const tokens = credentials.receipt_tokens.join(",");
  useEffect(() => {
    const controller = new AbortController();
    let retry;
    let disposed = false;
    const connect = async () => {
      try {
        const response = await fetch(`${API_BASE}/public/stores/${s.store.slug}/service-tracking/stream`, {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ visit_token: s.visitToken, receipt_tokens: tokens ? tokens.split(",") : [], history: false }), signal: controller.signal,
        });
        if (!response.ok || !response.body) throw new Error("Live tracking unavailable");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        setLive("Live updates connected");
        while (!disposed) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r/g, "");
          let boundary;
          while ((boundary = buffer.indexOf("\n\n")) >= 0) {
            const event = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
            if (event.startsWith("event: session_expired")) {
              await reader.cancel();
              try { await api.get("/auth/me"); if (!disposed) retry = setTimeout(connect, 0); }
              catch { if (!disposed) setLive("Sign in again to resume tracking."); }
              return;
            }
            if (event.startsWith("event: revoked")) { setLive("Session changed. Reopen tracking to reconnect."); return; }
            if (event.startsWith("data:")) qc.invalidateQueries({ queryKey: ["service-tracking", s.store.slug] });
          }
        }
      } catch (e) { if (disposed || e.name === "AbortError") return; }
      if (!disposed) { setLive("Reconnecting to live updates…"); retry = setTimeout(connect, 4000); }
    };
    connect();
    return () => { disposed = true; controller.abort(); clearTimeout(retry); };
  }, [s.store.slug, s.visitToken, tokens, qc]);
  const rows = [...new Map((q.data?.pages || []).flatMap((p) => p.items).map((r) => [r.id, r])).values()];
  const refresh = () => qc.invalidateQueries({ queryKey: ["service-tracking", s.store.slug] });
  const renderRequest = (r) => <article key={r.id} className="border rounded-2xl p-3 space-y-3">
    <div className="flex justify-between gap-2 text-sm"><b>{r.number}</b><span className="capitalize">{r.status.replace(/_/g, " ")}</span></div>
    <p className="hint">{fmtDateTime(r.created_at)}</p>
    {r.kind === "room" && <p className="text-xs">{r.items[0]?.name}<br />Arrival {r.check_in} · Departure {r.check_out}<br />{r.guests} guests · {r.nights} nights</p>}
    {r.kind === "order" && <ul className="text-xs space-y-1">{r.items.map((x, i) => <li key={i}>{x.quantity} × {x.name}{x.variant && ` (${x.variant})`}</li>)}</ul>}
    <p className="text-sm font-bold">{r.kind === "room" ? r.status === "requested" ? "Estimated amount" : "Agreed amount" : "Order total"}: {money(s.store, r.total)}</p>
    <RequestTracker request={r} store={s.store} onChanged={refresh} />
    <button className="btn-outline text-xs" onClick={() => s.showReceipt(r.receipt_token)}>View details</button>
  </article>;
  return <div className="tracking-panel min-w-0 space-y-4" style={{ "--brand": s.store.primary_color || "#2563EB" }}>
    <div className="rounded-xl bg-slate-50 p-3 text-sm"><p className="font-bold">{s.store.name}</p>
      <p>{s.table.data?.label || "Customer visit"}</p>
      {s.table.data && <p className="hint">QR {s.table.data.code} · Current visit</p>}
      <p className="hint">{live}</p>
    </div>
    <div className="tracking-tabs"><button className="btn-outline" aria-pressed={!history} onClick={() => setHistory(false)}>Active requests</button><button className="btn-outline" aria-pressed={history} onClick={() => setHistory((v) => !v)}>Previous orders and bookings</button></div>
    {q.isError && <p role="alert">{errMsg(q.error)}</p>}
    {q.isLoading ? <p>Loading requests…</p> : !rows.length ? <p className="hint">{history ? "No previous requests." : "No active requests for this visit."}</p> :
      <>{["order", "room"].map((kind) => <section key={kind} className="space-y-3"><h3 className="font-bold text-sm">{kind === "order" ? "My orders" : "My room bookings"}</h3>{rows.filter((r) => r.kind === kind).map(renderRequest)}</section>)}
        <p className="hint">{rows.length} of {q.data?.pages[0]?.total} requests</p>
        {q.hasNextPage && <button className="btn-outline w-full" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load 20 more</button>}
      </>}
  </div>;
}
