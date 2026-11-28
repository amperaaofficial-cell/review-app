import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ShoppingBag, CalendarCheck } from "lucide-react";
import { toast } from "sonner";
import { api, get, API_BASE, errMsg, fmtDateTime } from "@/lib/api";
import { Guard, usePerms, run } from "@/console/v3/kitv3";
import { Empty, Stat, Modal } from "@/console/kit";
import { money } from "@/storefront/hooks";

const title = (s) => s.replace(/_/g, " ");

// One connection per console; updates remain active while visiting other pages.
export function LiveServiceNotifications({ storeId }) {
  const p = usePerms(storeId);
  const qc = useQueryClient();
  const [state, setState] = useState("connecting");
  const [session, setSession] = useState(0);
  const [permission, setPermission] = useState(() =>
    typeof Notification === "undefined"
      ? "unsupported"
      : Notification.permission,
  );
  const enabled = p.can("orders") || p.can("room_bookings");
  useEffect(() => {
    if (!enabled) return;
    let seen = null;
    const source = new EventSource(
      `${API_BASE}/stores/${storeId}/service-stream`,
      { withCredentials: true },
    );
    source.onopen = () => setState("live");
    source.onerror = () => setState("reconnecting");
    source.addEventListener("revoked", () => {
      source.close();
      setState("access changed");
      qc.invalidateQueries({ queryKey: ["perms", storeId] });
      qc.removeQueries({ queryKey: ["services", storeId] });
    });
    source.addEventListener("session_expired", async () => {
      source.close();
      try {
        await api.get("/auth/me");
        setSession((n) => n + 1);
      } catch {
        setState("sign in required");
      }
    });
    source.onmessage = (event) => {
      const data = JSON.parse(event.data);
      for (const kind of ["order", "room"])
        if (!data[kind])
          qc.removeQueries({ queryKey: ["services", storeId, kind] });
      const ids = new Set();
      Object.entries(data).forEach(([kind, snapshot]) => {
        qc.setQueryData(["services", storeId, kind], snapshot);
        snapshot.items.forEach((r) => {
          ids.add(r.id);
          if (seen && !seen.has(r.id) && r.status === "requested") {
            const text = `${r.number} · ${r.table || r.items[0]?.name} · ${r.currency} ${r.total}`;
            toast.success(
              kind === "order" ? "New table order" : "New room booking",
              { description: text, duration: 10000 },
            );
            try {
              if (
                typeof Notification !== "undefined" &&
                Notification.permission === "granted"
              )
                new Notification(
                  kind === "order" ? "New table order" : "New room booking",
                  { body: text, tag: r.id },
                );
            } catch {
              /* In-app alerts remain available on browsers without notification constructors. */
            }
          }
        });
      });
      seen = ids;
      setState("live");
    };
    return () => source.close();
  }, [storeId, enabled, qc, session]);
  if (!enabled) return null;
  return (
    <div className="flex items-center gap-2 text-xs">
      <span
        className={`h-2 w-2 rounded-full ${state === "live" ? "bg-green-500" : "bg-amber-500"}`}
      />
      <span className="capitalize">Orders {state}</span>
      {permission === "default" && (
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

function Desk({ storeId, store, kind, canManage }) {
  const q = useQuery({
    queryKey: ["services", storeId, kind],
    queryFn: () => get(`/stores/${storeId}/service-requests`, { kind }),
    refetchInterval: 15000,
  });
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const d = q.data;
  const stats = d?.stats || [];
  const total = stats.reduce((n, x) => n + x.count, 0);
  const completed = kind === "order" ? "delivered" : "completed";
  const finished = stats.find((x) => x._id === completed);
  const inactive = [completed, "cancelled", "declined"];
  const active = stats
    .filter((x) => !inactive.includes(x._id))
    .reduce((n, x) => n + x.count, 0);
  const value = stats
    .filter((x) => !["cancelled", "declined"].includes(x._id))
    .reduce((n, x) => n + x.value, 0);
  const rows = (d?.items || []).filter(
    (r) =>
      (status === "all" || r.status === status) &&
      (!search ||
        `${r.number} ${r.table || ""} ${r.name} ${r.phone} ${r.items.map((i) => i.name).join(" ")}`
          .toLowerCase()
          .includes(search.toLowerCase())),
  );
  const current = d?.items.find((r) => r.id === selected);
  const update = async (r, next) => {
    setBusy(true);
    try {
      await api.patch(`/stores/${storeId}/service-requests/${r.id}`, {
        status: next,
        version: r.version,
        note,
      });
      toast.success("Status updated");
      setNote("");
      await q.refetch();
    } catch (e) {
      toast.error(errMsg(e));
      await q.refetch();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4" data-testid={`service-desk-${kind}`}>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <Stat
          label={kind === "order" ? "All orders" : "Booking requests"}
          value={total}
        />
        <Stat label="Active" value={active} />
        <Stat
          label="Request value"
          value={money(store, value)}
          sub="Excludes cancelled and declined"
        />
        <Stat
          label={kind === "order" ? "Delivered value" : "Completed stays value"}
          value={money(store, finished?.value || 0)}
          sub={`${finished?.count || 0} ${completed} · not payment collected`}
        />
      </div>
      <div className="card p-4 flex flex-wrap gap-3 items-center">
        <div className="flex-1 min-w-[180px]">
          <label className="lbl" htmlFor="service-search">
            Search number, table or guest
          </label>
          <input
            id="service-search"
            className="inp"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search requests"
          />
        </div>
        <label className="text-xs font-semibold">
          Status
          <select
            className="inp"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="all">All statuses</option>
            {Object.keys(d?.transitions || {}).map((x) => (
              <option key={x} value={x}>
                {title(x)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {q.isError && (
        <p role="alert" className="text-sm text-red-700">
          {errMsg(q.error)}
        </p>
      )}
      {q.isLoading ? (
        <div className="skel h-40" />
      ) : !rows.length ? (
        <div className="card">
          <Empty
            title="No matching requests"
            desc={
              kind === "order"
                ? "Table QR orders appear here automatically."
                : "Requests from room detail pages appear here automatically."
            }
          />
        </div>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
          {rows.map((r) => (
            <button
              key={r.id}
              className="card p-4 text-left space-y-3 hover:border-[#93C5FD] transition-colors"
              onClick={() => {
                setSelected(r.id);
                setNote("");
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <b>{r.number}</b>
                <span
                  className={`badge capitalize ${r.status === "requested" ? "bg-amber-100 text-amber-800" : "bg-[#EFF6FF] text-[#1D4ED8]"}`}
                >
                  {title(r.status)}
                </span>
              </div>
              <p className="font-bold text-sm flex items-center gap-2">
                {kind === "order" ? (
                  <ShoppingBag size={16} />
                ) : (
                  <CalendarCheck size={16} />
                )}
                {r.table || r.items[0]?.name}
              </p>
              <p className="text-sm text-[#64748B]">
                {r.name} · {r.items.reduce((n, x) => n + x.quantity, 0)} items
              </p>
              {r.check_in && (
                <p className="text-xs">
                  {r.check_in} → {r.check_out} · {r.guests} guests
                </p>
              )}
              <div className="flex justify-between text-sm">
                <b>{money(store, r.total)}</b>
                <span className="text-xs text-[#64748B]">
                  {fmtDateTime(r.created_at)}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
      <p className="hint">
        All-time totals. Showing the latest 300 requests. Updates arrive
        automatically while connected.
      </p>
      <Modal
        open={!!current}
        onClose={() => setSelected(null)}
        title={current?.number || "Request"}
      >
        {current && (
          <div className="space-y-4">
            <p className="font-bold capitalize">
              {current.table || current.items[0]?.name} ·{" "}
              {title(current.status)}
            </p>
            <p className="text-sm">
              {current.name} ·{" "}
              <a className="underline" href={`tel:${current.phone}`}>
                {current.phone}
              </a>
            </p>
            {current.check_in && (
              <p className="text-sm">
                {current.check_in} → {current.check_out} · {current.nights}{" "}
                nights · {current.guests} guests
              </p>
            )}
            {current.items.map((x, i) => (
              <div key={i} className="flex justify-between text-sm gap-3">
                <span>
                  {x.quantity} × {x.name} {x.variant && `(${x.variant})`}
                </span>
                <b>{money(store, x.subtotal)}</b>
              </div>
            ))}
            <p className="font-bold">Total {money(store, current.total)}</p>
            {current.notes && (
              <p className="text-sm bg-[#F8FAFC] p-3 rounded-lg">
                Guest notes: {current.notes}
              </p>
            )}
            {canManage && (d?.transitions[current.status] || []).length > 0 && (
              <>
                <label className="block">
                  <span className="lbl">Message for the guest (optional)</span>
                  <textarea
                    className="inp"
                    value={note}
                    maxLength={500}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
                {kind === "room" && current.status === "requested" && (
                  <p className="hint">
                    Check room availability before confirming this request.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {d.transitions[current.status].map((next) => (
                    <button
                      key={next}
                      className={
                        next === "cancelled" || next === "declined"
                          ? "btn-outline text-red-700"
                          : "btn-primary"
                      }
                      disabled={busy}
                      onClick={() => update(current, next)}
                    >
                      {
                        {
                          accepted: "Accept order",
                          preparing: "Start preparing",
                          ready: "Mark ready",
                          delivered: "Delivered to table",
                          confirmed: "Confirm booking",
                          checked_in: "Check in",
                          completed: "Complete stay",
                          declined: "Decline",
                          cancelled: "Cancel",
                        }[next]
                      }
                    </button>
                  ))}
                </div>
              </>
            )}
            <div className="border-t pt-3">
              <p className="lbl">Activity</p>
              {current.history.map((h, i) => (
                <p key={i} className="text-xs text-[#64748B] py-1 capitalize">
                  {title(h.status)} · {fmtDateTime(h.at)}{" "}
                  {h.actor && `· ${h.actor}`}
                  {h.note && ` · ${h.note}`}
                </p>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export function ServiceTeamForm({ storeId, onSaved }) {
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    orders: false,
    room_bookings: false,
  });
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card p-4 space-y-3 mb-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const r = await run(
          () => api.post(`/stores/${storeId}/service-team`, form),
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
        ].map(([k, l]) => (
          <label key={k} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form[k]}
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
