import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { api, get, API_BASE, errMsg, fmtDateTime } from "@/lib/api";
import { Guard, usePerms, run } from "@/console/v3/kitv3";
import { useServiceAlarm } from "@/console/useServiceAlarm";
import ServiceBilling, { billingAmounts } from "@/console/ServiceBilling";
import { Empty, Stat, Modal } from "@/console/kit";
import { money, currencySymbol, useMe } from "@/storefront/hooks";
import { serviceTone } from "./serviceActivity";
import ServiceAlertPopup from "./ServiceAlertPopup";
import ServiceItems from "./ServiceItems";

const title = (s) => s.replace(/_/g, " ");

// One connection per console; updates remain active while visiting other pages.
export function LiveServiceNotifications({ storeId }) {
  const navigate = useNavigate();
  const p = usePerms(storeId);
  const qc = useQueryClient();
  const [state, setState] = useState("connecting");
  const [session, setSession] = useState(0);
  const [snapshots, setSnapshots] = useState({ storeId, data: {} });
  const [actionBusy, setActionBusy] = useState(false);
  const [permission, setPermission] = useState(() =>
    typeof Notification === "undefined"
      ? "unsupported"
      : Notification.permission,
  );
  const ordersAllowed = p.can("orders");
  const roomsAllowed = p.can("room_bookings");
  const { data: user } = useMe();
  const enabled = (ordersAllowed || roomsAllowed) && !!user?.id;
  const alarm = useServiceAlarm(storeId, enabled, user?.id);
  const { enqueue, stop } = alarm;
  const previous = useRef({ storeId, statuses: null });
  useEffect(() => {
    if (!enabled) return;
    if (previous.current.storeId !== storeId)
      previous.current = { storeId, statuses: null };
    const source = new EventSource(
      `${API_BASE}/stores/${storeId}/service-stream`,
      { withCredentials: true },
    );
    let disposed = false;
    let reconnecting = true;
    let polling = false;
    let streamRevision = 0;
    source.onopen = () => { reconnecting = false; setState("live"); };
    source.onerror = () => { reconnecting = true; setState("reconnecting"); pollFallback(); };
    source.addEventListener("revoked", () => {
      disposed = true;
      source.close();
      setState("access changed");
      stop();
      qc.invalidateQueries({ queryKey: ["perms", storeId] });
      qc.removeQueries({ queryKey: ["services", storeId] });
      qc.removeQueries({ queryKey: ["service-report", storeId] });
    });
    source.addEventListener("session_expired", async () => {
      disposed = true;
      source.close();
      try {
        await api.get("/auth/me");
        setSession((n) => n + 1);
      } catch {
        setState("sign in required");
        stop();
      }
    });
    const applySnapshot = (data, fromPoll = false) => {
      if (disposed) return;
      setSnapshots({ storeId, data });
      for (const kind of ["order", "room"])
        if (!data[kind]) {
          qc.removeQueries({ queryKey: ["services", storeId, kind] });
          qc.removeQueries({ queryKey: ["service-report", storeId, kind] });
        }
      qc.invalidateQueries({ queryKey: ["customer-contacts", storeId] });
      qc.invalidateQueries({ queryKey: ["contact-detail", storeId] });
      const seen = previous.current.statuses;
      const statuses = new Map();
      const newAlerts = [];
      Object.entries(data).forEach(([kind, snapshot]) => {
        qc.setQueryData(["services", storeId, kind], snapshot);
        qc.invalidateQueries({ queryKey: ["service-report", storeId, kind] });
        snapshot.items.forEach((r) => {
          const key = `${kind}:${r.id}`;
          statuses.set(key, r.status);
          const placed = seen && !seen.has(key) && r.status === "requested";
          const cancelled = seen && seen.get(key) !== "cancelled" && r.status === "cancelled" && r.cancelled_by === "customer";
          if (placed || cancelled) {
            newAlerts.push({ id: r.id, kind, number: r.number, status: r.status, version: r.version, name: r.name, table: r.table, items: r.items, check_in: r.check_in, check_out: r.check_out, guests: r.guests });
            const heading = cancelled
              ? (kind === "order" ? "Table order cancelled" : "Room booking cancelled")
              : (kind === "order" ? "New table order" : "New room booking");
            const text = `${r.number} · ${r.table || r.items[0]?.name} · ${money(r, r.total)}`;
            toast.success(
              heading,
              { description: text, duration: 10000 },
            );
            try {
              if (
                typeof Notification !== "undefined" &&
                Notification.permission === "granted"
              )
                new Notification(
                  heading,
                  { body: text, tag: r.id },
                );
            } catch {
              /* In-app alerts remain available on browsers without notification constructors. */
            }
          }
        });
      });
      previous.current.statuses = statuses;
      enqueue(newAlerts);
      setState(fromPoll ? "polling" : "live");
    };
    source.onmessage = (event) => {
      streamRevision += 1;
      reconnecting = false;
      applySnapshot(JSON.parse(event.data));
    };
    async function pollFallback() {
      if (disposed || !reconnecting || polling) return;
      polling = true;
      const revision = streamRevision;
      try {
        const kinds = [ordersAllowed && "order", roomsAllowed && "room"].filter(Boolean);
        const snapshots = await Promise.all(kinds.map(async (kind) => {
          const response = await api.get(`/stores/${storeId}/service-requests`, { params: { kind, live: true } });
          return [kind, response.data];
        }));
        // Never let an older fallback response overwrite a newer stream event.
        if (!disposed && revision === streamRevision) applySnapshot(Object.fromEntries(snapshots), true);
      } catch {
        if (!disposed) setState("reconnecting");
      } finally { polling = false; }
    }
    // EventSource runs while hidden. This fallback also runs without a visibility
    // condition if a serverless stream ends or the network drops.
    const fallback = setInterval(pollFallback, 15000);
    window.addEventListener("online", pollFallback);
    return () => {
      disposed = true;
      clearInterval(fallback);
      window.removeEventListener("online", pollFallback);
      source.close();
    };
  }, [storeId, enabled, ordersAllowed, roomsAllowed, qc, session, enqueue, stop]);
  const openRequest = async (alert) => {
    await stop();
    navigate(alert.kind === "room" ? "/admin/room-bookings" : "/admin/orders");
  };
  const handleAction = async (alert, status, note) => {
    if (actionBusy) return;
    const latest = qc.getQueryData(["services", storeId, alert.kind])?.items?.find((r) => r.id === alert.id);
    if (!latest || latest.status !== "requested") { toast.error("This request has changed. Open it to review its latest status."); return; }
    setActionBusy(true);
    try {
      await api.patch(`/stores/${storeId}/service-requests/${alert.id}`, { status, version: latest.version, note });
      toast.success(status === "cancelled" ? "Request cancelled" : alert.kind === "room" ? "Booking confirmed" : "Order accepted");
      await Promise.all([qc.invalidateQueries({ queryKey: ["services", storeId, alert.kind] }), qc.invalidateQueries({ queryKey: ["service-report", storeId, alert.kind] })]);
      await openRequest(alert);
    } catch (error) { toast.error(errMsg(error)); }
    finally { setActionBusy(false); }
  };
  const popupAlerts = alarm.alerts.map((alert) => {
    const latest = snapshots.storeId === storeId ? snapshots.data[alert.kind]?.items?.find((r) => r.id === alert.id) : null;
    return { ...alert, items: latest?.items || alert.items, currentStatus: latest?.status || alert.status };
  });
  if (!enabled) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span
        className={`h-2 w-2 rounded-full ${state === "live" ? "bg-green-500" : "bg-amber-500"}`}
      />
      <span className="capitalize">Orders {state}</span>
      {(!alarm.soundEnabled || alarm.blocked) && <button
        type="button"
        className="btn-outline btn-sm"
        onClick={() => {
          alarm.enableSound();
          if (typeof Notification !== "undefined" && Notification.permission === "default")
            Notification.requestPermission().then(setPermission).catch(() => {});
        }}
        disabled={alarm.enabling}
        title="Enable background sound before switching tabs. Your preference is remembered; the browser may require a fresh click after a reload."
        data-testid="enable-service-sound"
      >
        <Volume2 size={14} /> {alarm.enabling ? "Enabling..." : alarm.blocked ? "Resume sound" : "Enable sound"}
      </button>}
      {alarm.soundEnabled && !alarm.blocked && <button type="button" className="btn-icon text-green-700" aria-label="Mute alert sound" onClick={alarm.disableSound} data-testid="disable-service-sound" title="Sound is enabled for this console, including while you use another tab. Click to mute."><Volume2 size={14} /></button>}
      <ServiceAlertPopup alarm={{ ...alarm, alerts: popupAlerts }} onAcknowledge={openRequest} onAction={handleAction} canManage={(kind) => p.can(kind === "room" ? "room_bookings" : "orders", "manage")} busy={actionBusy} />

      {permission === "default" && alarm.soundEnabled && !alarm.blocked && (
        <button
          className="btn-outline btn-sm"
          onClick={async () => {
            setPermission(await Notification.requestPermission());
          }}
        >
          <Bell size={14} /> Enable alerts
        </button>
      )}
    </div>
  );
}

export default function ServiceDesk({ storeId, store, kind = "order" }) {
  const module = kind === "order" ? "orders" : "room_bookings";
  return (
    <Guard storeId={storeId} module={module}>
      {(p) => (
        <Desk
          key={`${storeId}-${kind}`}
          storeId={storeId}
          store={store}
          kind={kind}
          canManage={p.can(module, "manage")}
        />
      )}
    </Guard>
  );
}

const STATUS_TONES = {
  requested: "bg-green-50 text-green-800 border-green-200",
  accepted: "bg-blue-50 text-blue-700 border-blue-200",
  confirmed: "bg-blue-50 text-blue-700 border-blue-200",
  preparing: "bg-violet-50 text-violet-700 border-violet-200",
  ready: "bg-emerald-50 text-emerald-700 border-emerald-200",
  checked_in: "bg-violet-50 text-violet-700 border-violet-200",
  completed: "bg-slate-50 text-slate-600 border-slate-200",
  delivered: "bg-slate-50 text-slate-600 border-slate-200",
  cancelled: "bg-red-50 text-red-700 border-red-200",
  declined: "bg-red-50 text-red-700 border-red-200",
};
const StatusPill = ({ status }) => <span className={`inline-flex border rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize ${STATUS_TONES[status] || ""}`}>{title(status)}</span>;

function useServiceReport(storeId, kind, filters, group, enabled) {
  return useInfiniteQuery({
    queryKey: ["service-report", storeId, kind, filters, group],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => get(`/stores/${storeId}/service-report`, { kind, ...filters, group, page: pageParam }),
    getNextPageParam: (last, pages) => pages.reduce((n, page) => n + page.items.length, 0) < last.matched ? pages.length + 1 : undefined,
    enabled: !!enabled,
    refetchInterval: 15000,
  });
}
const reportRows = (query) => [...new Map((query.data?.pages || []).flatMap((page) => page.items).map((r) => [r.id, r])).values()];

function Desk({ storeId, store, kind, canManage }) {
  const qc = useQueryClient();
  const [period, setPeriod] = useState("all");
  const [dates, setDates] = useState({ start: "", end: "" });
  const [sort, setSort] = useState("newest");
  const [tableFilter, setTableFilter] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [selected, setSelected] = useState(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const isRoom = kind === "room";
  useEffect(() => { const timer = setTimeout(() => { setTerm(search); setSelected(null); }, 300); return () => clearTimeout(timer); }, [search]);
  const validDates = period !== "custom" || (dates.start && dates.end && dates.start <= dates.end);
  const filters = { period, status, sort, table: tableFilter, customer: customerFilter, search: term, ...(period === "custom" ? dates : {}) };
  const q = useServiceReport(storeId, kind, filters, "current", validDates);
  const history = useServiceReport(storeId, kind, filters, "history", validDates);
  const d = q.data?.pages[0];
  const stats = d?.stats || [];
  const sum = (key, predicate = () => true) => stats.filter(predicate).reduce((n, x) => n + (x[key] || 0), 0);
  const completed = isRoom ? "completed" : "delivered";
  const active = sum("count", (x) => ![completed, "cancelled", "declined"].includes(x._id));
  const currentRows = reportRows(q);
  const historyRows = reportRows(history);
  const rows = [...currentRows, ...historyRows];
  const current = rows.find((r) => r.id === selected);
  const refresh = async (notify = true) => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["services", storeId, kind] }),
      qc.invalidateQueries({ queryKey: ["service-report", storeId, kind] }),
    ]);
    if (notify) toast.success("Billing updated");
  };
  const update = async (r, next) => {
    setBusy(true);
    try {
      await api.patch(`/stores/${storeId}/service-requests/${r.id}`, { status: next, version: r.version, note });
      toast.success("Status updated"); setNote(""); await refresh(false);
    } catch (e) { toast.error(errMsg(e)); await refresh(false); }
    finally { setBusy(false); }
  };
  const changePeriod = (value) => { setPeriod(value); setSelected(null); };
  const exportReport = () => {
    const data = [["Date", "Requests", "Original quote", "Charge", "Net paid", "Balance due", "Refund due"],
      ...(d?.daily || []).map((r) => [r._id, r.count, r.original, r.value, r.paid, r.due, r.refund])];
    const blob = new Blob([data.map((r) => r.join(",")).join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url;
    a.download = `${kind}-report-${d?.start || "all"}-${d?.end || "time"}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const bill = current ? billingAmounts(current) : null;
  return <div className="space-y-5" data-testid={`service-desk-${kind}`}>
    <div className="card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
      <div><p className="font-bold">{isRoom ? "Reservations overview" : "Order overview"}</p>
        <p className="hint">{d?.start ? `${d.start} – ${d.end}` : "All time"} · {d?.timezone || store.timezone || "Store time"} · grouped by request date</p></div>
      <div className="flex flex-wrap gap-1 rounded-lg bg-[#F1F5F9] p-1">
        {[["today", "Today"], ["7d", "7 days"], ["month", "This month"], ["custom", "Custom"], ["all", "All time"]].map(([value, label]) =>
          <button key={value} aria-pressed={period === value} className={`px-3 py-2 rounded-md text-xs font-semibold ${period === value ? "bg-white text-blue-700 shadow-sm" : "text-slate-600"}`} onClick={() => changePeriod(value)}>{label}</button>)}
      </div>
      {period === "custom" && <div className="flex flex-wrap gap-3 w-full">
        {[["start", "From"], ["end", "Through"]].map(([key, label]) => <label key={key} className="text-xs font-semibold">{label}<input className="inp" type="date" value={dates[key]} onChange={(e) => { setDates({ ...dates, [key]: e.target.value }); setSelected(null); }} /></label>)}
        {!validDates && <p className="hint self-end">Choose a valid start and end date.</p>}
      </div>}
    </div>
    {q.isError && <p role="alert" className="text-sm text-red-700">{errMsg(q.error)}</p>}
    {validDates && <>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <Stat label={isRoom ? "Room bookings" : "Table orders"} value={sum("count")} sub={`${sum("count", (x) => x._id === "requested")} awaiting confirmation`} />
        <Stat label="In progress" value={active} sub={`${sum("count", (x) => x._id === completed)} ${title(completed)}`} />
        <Stat label="Charges & estimates" value={money(store, sum("value"))} sub="Excludes cancelled and declined" />
        <Stat label="Net payments recorded" value={money(store, sum("paid"))} sub="Received less refunds recorded" />
        <Stat label="Balance due" value={money(store, sum("due"))} sub="Outstanding customer payments" />
        <Stat label="Refund due" value={money(store, sum("refund"))} sub="Includes payments on cancelled requests" />
        <Stat label="Completed value" value={money(store, sum("value", (x) => x._id === completed))} sub="Completion does not record payment" />
        <Stat label="Cancelled / declined" value={sum("count", (x) => ["cancelled", "declined"].includes(x._id))} sub="Original quotes retained in activity" />
      </div>
      <details className="card overflow-hidden" data-testid="service-daily-report">
        <summary className="p-4 font-bold text-sm cursor-pointer">Daily report <span className="font-normal text-slate-500">| {d?.daily?.length || 0} {d?.daily?.length === 1 ? "day" : "days"} with requests</span></summary>
        <div className="px-4 pb-4"><div className="flex flex-wrap gap-3 justify-between items-center mb-3">
          <p className="hint max-w-2xl">All requests created in this period, including their current charges and net payments. These are booking-date totals, not payment-date cash flow. All amounts in {currencySymbol(store)}.</p>
          <button className="btn-outline btn-sm" disabled={!d?.daily?.length} onClick={exportReport}>Export CSV</button></div>
          <div className="overflow-x-auto"><table className="tbl"><thead><tr>{["Date", "Requests", "Original quote", "Charges", "Net paid", "Due", "Refund due"].map((s) => <th key={s}>{s}</th>)}</tr></thead>
            <tbody>{(d?.daily || []).map((r) => <tr key={r._id}><td className="whitespace-nowrap">{r._id}</td><td>{r.count}</td>{[r.original, r.value, r.paid, r.due, r.refund].map((n, i) => <td key={i} className="whitespace-nowrap">{money(store, n)}</td>)}</tr>)}</tbody></table></div>
          {!d?.daily?.length && <p className="hint py-3">No requests in this period.</p>}
        </div>
      </details>
      <div className="card p-4 flex flex-wrap gap-3 items-end">
        <label><span className="lbl">Sort</span><select className="inp" value={sort} onChange={(e) => setSort(e.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
        {!isRoom && <label><span className="lbl">Table</span><input className="inp" maxLength={80} value={tableFilter} onChange={(e) => setTableFilter(e.target.value)} /></label>}
        <label><span className="lbl">Customer</span><input className="inp" maxLength={80} value={customerFilter} onChange={(e) => setCustomerFilter(e.target.value)} /></label>
        <label className="flex-1 min-w-[180px]"><span className="lbl">Search {isRoom ? "booking, room or guest" : "order, table or customer"}</span><input className="inp" value={search} maxLength={120} onChange={(e) => setSearch(e.target.value)} placeholder="Number, name or phone" /></label>
        <label><span className="lbl">Status</span><select className="inp capitalize" value={status} onChange={(e) => { setStatus(e.target.value); setSelected(null); }}><option value="all">All statuses</option>{Object.keys(d?.transitions || {}).map((x) => <option key={x} value={x}>{title(x)}</option>)}</select></label>
      </div>
      {isRoom && <p className="text-xs text-slate-600">Status colors: <span className="text-green-800 font-semibold">Green: new booking</span> · <span className="text-blue-700 font-semibold">Blue: confirmed</span> · <span className="text-violet-700 font-semibold">Violet: checked in</span></p>}
      {[["current", q, currentRows], ["history", history, historyRows]].map(([group, query, groupRows]) => <section key={group} data-testid={`service-${group}-${kind}`} className={`card overflow-hidden ${group === "current" ? "service-section-current" : ""}`}>
        <div className="service-section-heading p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold text-base">{group === "current" ? (isRoom ? "Current bookings" : "Current orders") : (isRoom ? "Previous bookings" : "Previous orders")} <span className="text-sm font-normal">({query.data?.pages[0]?.matched || 0})</span></h2>
          <p className="text-xs">{group === "current" ? "Active requests appear here until completed or cancelled." : "Completed, cancelled and declined requests."}</p></div>
        {query.isError && <p role="alert" className="p-4 text-sm text-red-700">{errMsg(query.error)}</p>}
        {query.isLoading ? <div className="skel h-40 m-4" /> : !groupRows.length ? <Empty title={group === "current" ? `No current ${isRoom ? "bookings" : "orders"}` : `No previous ${isRoom ? "bookings" : "orders"}`} desc="No requests match the selected filters." /> :
        <div className="overflow-x-auto"><table className="service-table w-full text-sm"><thead className="bg-slate-50 text-xs text-left"><tr>
          {(isRoom ? ["Booking", "Room / stay", "Customer", "Amount", "Status", "Actions"] : ["Order / date", "Table", "Customer", "Items", "Amount", "Payment", "Status", "Actions"]).map((x) => <th key={x} className="p-3">{x}</th>)}
        </tr></thead><tbody>{groupRows.map((r) => { const b = billingAmounts(r); const tone = serviceTone(kind, r.status); return <tr key={r.id} data-service-id={r.id} className={`border-t border-slate-100 ${tone ? `service-row-${tone}` : ""}`}>
          <td data-label={isRoom ? "Booking" : "Order"} className="p-3"><b>{r.number}</b><small className="block text-slate-500">{fmtDateTime(r.created_at)}</small></td>
          <td data-label={isRoom ? "Room / stay" : "Table"} className="p-3">{isRoom ? <ServiceItems items={r.items} room /> : r.table}{isRoom && <small className="block mt-2">{r.check_in} to {r.check_out}<br />{r.nights} nights | {r.guests} guests</small>}</td>
          <td data-label="Customer" className="p-3">{r.name}<a className="block text-xs text-blue-700" href={`tel:${r.phone}`}>{r.phone}</a></td>
          {!isRoom && <td data-label="Items" className="p-3"><ServiceItems items={r.items} /></td>}
          <td data-label="Amount" className="p-3 font-semibold">{money(store, b.charge)}{isRoom && <small className="block font-normal">Paid {money(store, b.paid)}</small>}</td>
          {!isRoom && <td data-label="Payment" className="p-3 text-xs">{b.refund ? `Refund due ${money(store, b.refund)}` : b.due ? `Due ${money(store, b.due)}` : b.paid ? "Paid" : "No charge"}</td>}
          <td data-label="Status" className="p-3"><StatusPill status={r.status} /></td>
          <td data-label="Actions" className="p-3"><button className="btn-outline btn-sm" onClick={() => { setSelected(r.id); setNote(""); }}>View</button></td>
        </tr>; })}</tbody></table></div>}
        <div className="p-4 flex flex-wrap items-center gap-3 justify-between"><p className="hint">Loaded {groupRows.length} of {query.data?.pages[0]?.matched || 0} matching requests</p>
          {query.hasNextPage && <button className="btn-outline" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>{query.isFetchingNextPage ? "Loading..." : "Load 20 More"}</button>}
        </div>
      </section>)}
      <p className="hint">Reports cover every request in the date range. Search and status filter the list only. New requests update automatically.</p>
    </>}
    <Modal open={!!current} onClose={() => { if (!busy) setSelected(null); }} title={current?.number || "Request"} className="sm:max-w-2xl">
      {current && <div className="space-y-5">
        <div className="rounded-xl bg-slate-50 p-4 space-y-3"><div className="flex justify-between gap-3 items-start"><h3 className="font-bold">{current.table || current.items[0]?.name}</h3><StatusPill status={current.status} /></div>
          <p className="hint">{fmtDateTime(current.created_at)}</p>
          <p className="text-sm">{current.name} · <a className="text-blue-700 underline" href={`tel:${current.phone}`}>{current.phone}</a></p>
          {current.check_in && <div className="grid grid-cols-3 gap-2 text-xs"><div><p className="text-slate-500">Arrival</p><b>{current.check_in}</b></div><div><p className="text-slate-500">Departure</p><b>{current.check_out}</b></div><div><p className="text-slate-500">Stay</p><b>{current.nights} nights · {current.guests} guests</b></div></div>}
        </div>
        <div><h3 className="lbl">{isRoom ? "Room & original quote" : "Order items"}</h3>{current.items.map((item, index) => <div key={index} className="flex justify-between items-center gap-3 py-2 border-b border-slate-100"><ServiceItems items={[item]} room={isRoom} /><b className="text-sm whitespace-nowrap">{money(store, item.subtotal)}</b></div>)}</div>
        {canManage && (d?.transitions[current.status] || []).length > 0 && <div className="space-y-3">
          <label className="block"><span className="lbl">Message for the guest (optional)</span><textarea className="inp" value={note} maxLength={500} disabled={busy} onChange={(e) => setNote(e.target.value)} /></label>
          {isRoom && current.status === "requested" && <p className="hint">Check availability before confirming. Adjust the agreed charge and record payments after confirmation.</p>}
          <div className="flex flex-wrap gap-2">{d.transitions[current.status].map((next) => <button key={next} disabled={busy} className={["cancelled", "declined"].includes(next) ? "btn-outline text-red-700" : "btn-primary"} onClick={() => update(current, next)}>{({ accepted: "Accept order", preparing: "Start preparing", ready: "Mark ready", delivered: "Delivered to table", confirmed: "Confirm booking", checked_in: "Check in", completed: "Complete stay", declined: "Decline", cancelled: "Cancel" })[next]}</button>)}</div>
        </div>}
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 p-4 text-sm"><div><p className="text-slate-500">{current.status === "requested" ? "Estimated charge" : "Agreed charge"}</p><b>{money(store, bill.charge)}</b></div><div><p className="text-slate-500">Net paid</p><b className="text-emerald-700">{money(store, bill.paid)}</b></div><div><p className="text-slate-500">Balance due</p><b>{money(store, bill.due)}</b></div><div><p className="text-slate-500">Refund due</p><b className="text-red-700">{money(store, bill.refund)}</b></div></div>
        {current.notes && <p className="text-sm bg-amber-50 text-amber-900 p-3 rounded-lg">Guest notes: {current.notes}</p>}
        {canManage && current.status !== "requested" && <ServiceBilling key={`${current.id}-${current.version}`} request={current} storeId={storeId} store={store} onSaved={refresh} onBusy={setBusy} />}
        <div className="border-t pt-4"><h3 className="lbl">Activity & billing history</h3><div className="border-l-2 border-slate-100 ml-1 pl-4 space-y-3 mt-3">{[...(current.history || [])].reverse().map((h, i) => <div key={i} className="text-xs space-y-1"><p className="font-semibold capitalize">{h.event === "billing" ? "Billing updated" : title(h.status)} <span className="font-normal text-slate-500">| {fmtDateTime(h.at)}</span></p>{h.actor && <p className="text-slate-500">{h.actor}</p>}{h.note && <p>{h.note}</p>}{Object.entries(h.changes || {}).map(([field, change]) => <p key={field} className="text-blue-700">{field === "total" ? "Agreed charge" : "Net paid"}: {money(store, change.before)} &rarr; {money(store, change.after)}</p>)}</div>)}</div></div>
      </div>}
    </Modal>
  </div>;
}

export function ServiceTeamForm({ storeId, onSaved, member }) {
  const perms = usePerms(storeId);
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    orders: false,
    room_bookings: false,
    ordering_controls: false,
    ...(member ? { name: member.name || "", email: member.email, ...member.service_permissions } : {}),
  });
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card p-4 space-y-3 mb-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const r = await run(
          () => api.post(`/stores/${storeId}/service-team`, Object.fromEntries(Object.entries(form).filter(([k]) => k === "ordering_controls" ? perms.can("ordering_controls", "manage") : !k.startsWith("customers_") || perms.can("customers", k.slice(10))))),
          "Staff access saved",
        );
        setBusy(false);
        if (r) {
          setForm({
            name: "",
            email: "",
            password: "",
            orders: false,
            room_bookings: false,
            ordering_controls: false,
          });
          onSaved();
        }
      }}
    >
      <p className="font-bold text-sm">Service staff access</p>
      <p className="hint">
        Create a staff login for another phone, or enter an existing staff email
        to change access. Staff sign in at /login. Super Admin module
        permissions still apply.
      </p>
      <div className="grid sm:grid-cols-3 gap-3">
        {[
          ["name", "Staff name", "text"],
          ["email", "Staff email", "email"],
          ["password", "Password (new accounts only)", "password"],
        ].map(([k, l, type]) => (
          <label key={k}>
            <span className="lbl">{l}</span>
            <input
              className="inp"
              type={type}
              required={k !== "password"}
              disabled={!!member && k === "email"}
              autoComplete={k === "password" ? "new-password" : "off"}
              value={form[k]}
              onChange={(e) => setForm({ ...form, [k]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        {[
          ["orders", "Handle table orders"],
          ["room_bookings", "Handle room bookings"],
          ...(perms.can("ordering_controls", "manage") ? [["ordering_controls", "Manage ordering availability"]] : []),
          ...["view", "create", "edit"].filter((a) => perms.can("customers", a)).map((a) => [`customers_${a}`, `${a === "create" ? "Add" : a === "edit" ? "Edit" : "View"} customer details`]),
        ].map(([k, l]) => (
          <label key={k} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={!!form[k]}
              onChange={(e) => setForm({ ...form, [k]: e.target.checked })}
            />
            {l}
          </label>
        ))}
      </div>
      <button className="btn-primary" disabled={busy}>
        {busy ? "Saving…" : "Save staff access"}
      </button>
    </form>
  );
}
