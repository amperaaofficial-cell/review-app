import { createContext, useContext, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShoppingBag, CalendarCheck, Minus, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, get, errMsg, uid } from "@/lib/api";
import { Modal } from "@/console/kit";
import { money } from "@/storefront/hooks";

const ServiceContext = createContext(null);
export const useService = () => useContext(ServiceContext);
const read = (key, fallback) => {
  try {
    return JSON.parse(sessionStorage.getItem(key)) || fallback;
  } catch {
    return fallback;
  }
};
const label = (s) => s.replace(/_/g, " ");

export function ServiceProvider({ store, preview, qrCode, children }) {
  const key = `amp_cart_${store.slug}`;
  const [cart, setCart] = useState(() => read(key, []));
  const [saved, setSaved] = useState(() =>
    read(`amp_receipts_${store.slug}`, []),
  );
  const [modal, setModal] = useState(null);
  const [room, setRoom] = useState(null);
  const [token, setToken] = useState(null);
  const [requestKey, setRequestKey] = useState(uid);
  useEffect(() => {
    sessionStorage.setItem(key, JSON.stringify(cart));
  }, [cart, key]);
  const table = useQuery({
    queryKey: ["table-context", store.slug, qrCode],
    queryFn: () =>
      get(`/public/stores/${store.slug}/table-context`, { code: qrCode }),
    enabled: !!qrCode && !preview,
    retry: false,
  });
  const receipt = useQuery({
    queryKey: ["service-receipt", store.slug, token],
    queryFn: () =>
      get(`/public/stores/${store.slug}/service-receipts/${token}`),
    enabled: !!token && modal === "receipt",
    refetchInterval: 4000,
    retry: false,
  });
  const enabled = (kind) => !preview && !!store.service_availability?.[kind];
  const add = (item, variant) => {
    const id = `${item.id}:${variant}`;
    setCart((xs) => {
      const found = xs.find((x) => x.key === id);
      return found
        ? xs.map((x) =>
            x.key === id ? { ...x, quantity: Math.min(50, x.quantity + 1) } : x,
          )
        : [...xs, { key: id, item_id: item.id, variant, quantity: 1 }];
    });
    toast.success("Added to your order");
  };
  const openRoom = (item, variant) => {
    setRoom({ ...item, selectedVariant: variant });
    setRequestKey(uid());
    setModal("room");
  };
  const success = (data) => {
    if (data.kind === "order") setCart([]);
    const recent = [
      { number: data.number, token: data.receipt_token },
      ...saved,
    ].slice(0, 10);
    setSaved(recent);
    sessionStorage.setItem(
      `amp_receipts_${store.slug}`,
      JSON.stringify(recent),
    );
    setToken(data.receipt_token);
    setRequestKey(uid());
    setModal("receipt");
  };
  const value = {
    enabled,
    cart,
    setCart,
    table,
    add,
    openRoom,
    openCart: () => setModal("cart"),
    saved,
    showReceipt: (v) => {
      setToken(v);
      setModal("receipt");
    },
  };
  return (
    <ServiceContext.Provider value={value}>
      {children}
      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        title={
          modal === "receipt"
            ? "Your request"
            : modal === "room"
              ? "Request a room booking"
              : "Your table order"
        }
        desc={
          modal === "receipt"
            ? "Follow updates from the team here."
            : "Review your details before sending."
        }
        className="rounded-[22px] sm:rounded-[22px] w-[calc(100%_-_2rem)] bg-white"
      >
        {modal === "receipt" ? (
          receipt.isError ? (
            <p role="alert">{errMsg(receipt.error)}</p>
          ) : !receipt.data ? (
            <p>Loading request…</p>
          ) : (
            <div className="space-y-3" aria-live="polite">
              <p className="text-xl font-extrabold">{receipt.data.number}</p>
              <p className="badge bg-[#EFF6FF] capitalize">
                {label(receipt.data.status)}
              </p>
              <p className="text-sm">
                {receipt.data.table || receipt.data.items[0]?.name}
              </p>
              {receipt.data.check_in && (
                <p className="text-sm">
                  {receipt.data.check_in} → {receipt.data.check_out} ·{" "}
                  {receipt.data.guests} guests
                </p>
              )}
              {receipt.data.items.map((x, i) => (
                <p key={i} className="text-sm flex justify-between">
                  <span>
                    {x.quantity} × {x.name} {x.variant && `(${x.variant})`}
                  </span>
                  <b>{money(store, x.subtotal)}</b>
                </p>
              ))}
              <p className="font-bold">
                {["cancelled", "declined"].includes(receipt.data.status) ? "Charge after cancellation" : receipt.data.kind === "room" ? (receipt.data.status === "requested" ? "Estimated total" : "Agreed total") : "Total"}:{" "}
                {money(store, ["cancelled", "declined"].includes(receipt.data.status) ? 0 : receipt.data.total)}
              </p>
              {receipt.data.paid_amount > 0 && <div className="text-sm space-y-1">
                <p>Payment recorded: {money(store, receipt.data.paid_amount)}</p>
                <p>Balance due: {money(store, Math.max(0, (["cancelled", "declined"].includes(receipt.data.status) ? 0 : receipt.data.total) - receipt.data.paid_amount))}</p>
                {receipt.data.paid_amount > (["cancelled", "declined"].includes(receipt.data.status) ? 0 : receipt.data.total) && <p>Refund due: {money(store, receipt.data.paid_amount - (["cancelled", "declined"].includes(receipt.data.status) ? 0 : receipt.data.total))}</p>}
              </div>}
              <p className="text-xs text-[#64748B]">
                {receipt.data.kind === "room"
                  ? (receipt.data.status === "requested" ? "Your booking is a request until the hotel confirms availability." : "Payments and refunds shown here are recorded by the hotel. Contact the hotel for payment assistance.")
                  : "Pay at the venue. This status updates automatically while open."}
              </p>
              {receipt.data.staff_note && (
                <p className="text-sm">Staff: {receipt.data.staff_note}</p>
              )}
            </div>
          )
        ) : (
          modal && (
            <Checkout
              store={store}
              kind={modal === "room" ? "room" : "order"}
              room={room}
              requestKey={requestKey}
              onSuccess={success}
            />
          )
        )}
      </Modal>
    </ServiceContext.Provider>
  );
}

export function ServiceBar({ showOrdering = true }) {
  const s = useService();
  if (!s) return null;
  const count = s.cart.reduce((n, x) => n + x.quantity, 0);
  return (
    <div className="px-4 space-y-2">
      {showOrdering && s.enabled("order") && (
        <div className="card rounded-2xl p-3 flex flex-wrap gap-2 items-center text-sm">
          <div className="flex-1">
            <p className="font-bold">
              {s.table.data?.label || "Dine-in ordering"}
            </p>
            <p className="text-xs text-[#64748B]">
              {s.table.isError
                ? "Table code unavailable. Ask staff for a current QR."
                : s.table.data
                  ? "Your order will be served at this table."
                  : "Scan your table’s QR code to place an order."}
            </p>
          </div>
          {count > 0 && (
            <button
              className="btn-primary rounded-full"
              style={{ backgroundColor: "var(--brand)" }}
              onClick={s.openCart}
            >
              <ShoppingBag size={16} />
              {`Order (${count})`}
            </button>
          )}
        </div>
      )}
      {s.saved.length > 0 && (
        <div className="flex gap-2 overflow-x-auto">
          {s.saved.map((r) => (
            <button
              key={r.token}
              className="btn-outline btn-sm rounded-full whitespace-nowrap"
              onClick={() => s.showReceipt(r.token)}
            >
              Track {r.number}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ItemServiceAction({ item, store }) {
  const s = useService();
  const [variant, setVariant] = useState(item.variants?.[0]?.name || "");
  const kind = item.service_kind === "room" ? "room" : "order";
  if (!s?.enabled(kind) || item.service_kind === "display") return null;
  const price = item.variants?.length
    ? item.variants.find((v) => v.name === variant)?.price
    : (item.discount_price ?? item.price);
  return (
    <div
      className="card rounded-2xl p-4 space-y-3"
      data-testid="item-service-action"
    >
      {item.variants?.length > 0 && (
        <label className="block text-sm font-semibold">
          Choose option
          <select
            className="inp mt-1"
            value={variant}
            onChange={(e) => setVariant(e.target.value)}
          >
            {item.variants.map((v) => (
              <option key={v.name} value={v.name}>
                {v.name} · {money(store, v.price)}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        className="btn-primary w-full h-12 rounded-full"
        style={{ backgroundColor: store.primary_color || "#2563EB" }}
        disabled={
          !item.available ||
          price == null ||
          (kind === "order" && !s.table.data)
        }
        onClick={() =>
          kind === "room" ? s.openRoom(item, variant) : s.add(item, variant)
        }
      >
        {kind === "room" ? (
          <CalendarCheck size={18} />
        ) : (
          <ShoppingBag size={18} />
        )}{" "}
        {kind === "room" ? "Request booking" : "Add to order"}
      </button>
      <p className="text-xs text-[#64748B]">
        {!item.available
          ? "Currently unavailable."
          : price == null
            ? "Contact the business for pricing."
            : kind === "room"
              ? "Select your stay dates. The hotel will confirm availability."
              : s.table.data
                ? `Ordering for ${s.table.data.label}. Pay at the venue.`
                : "Scan your table’s QR code to order."}
      </p>
    </div>
  );
}

function Checkout({ store, kind, room, requestKey, onSuccess }) {
  const s = useService();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    name: "",
    phone: "",
    notes: "",
    check_in: "",
    check_out: "",
    guests: 1,
  });
  const field = (k, value) => setForm((f) => ({ ...f, [k]: value }));
  const lines =
    kind === "room"
      ? [{ item_id: room.id, quantity: 1, variant: room.selectedVariant || "" }]
      : s.cart;
  const details = lines.map((x) => {
    const it = store.menu?.items?.find((i) => i.id === x.item_id);
    const price = it?.variants?.length
      ? it.variants.find((v) => v.name === x.variant)?.price
      : (it?.discount_price ?? it?.price);
    return {
      ...x,
      name: it?.name || "Unavailable item",
      price,
      available: !!it?.available,
    };
  });
  const nights =
    kind === "room" && form.check_in && form.check_out
      ? Math.max(
          0,
          (new Date(form.check_out) - new Date(form.check_in)) / 86400000,
        )
      : 1;
  const total = details.reduce(
    (n, x) => n + (x.price || 0) * x.quantity * nights,
    0,
  );
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const payload = {
        kind,
        request_key: requestKey,
        name: form.name,
        phone: form.phone,
        notes: form.notes,
        items: lines.map(({ item_id, quantity, variant }) => ({
          item_id,
          quantity,
          variant,
        })),
        qr_code: kind === "order" ? s.table.data?.code || "" : "",
      };
      if (kind === "room")
        Object.assign(payload, {
          check_in: form.check_in,
          check_out: form.check_out,
          guests: Number(form.guests),
        });
      const { data } = await api.post(
        `/public/stores/${store.slug}/service-requests`,
        payload,
      );
      onSuccess(data);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      onSubmit={submit}
      className="space-y-4"
      style={{ "--brand": store.primary_color || "#2563EB" }}
    >
      <p className="text-sm font-bold">
        {kind === "room"
          ? room.name
          : s.table.data?.label || "Scan a table QR before ordering"}
      </p>
      {details.map((x, i) => (
        <div key={i} className="border-b border-[#E6ECF5] pb-3 space-y-2">
          <div className="flex justify-between text-sm">
            <span>
              {x.name} {x.variant && `(${x.variant})`}
            </span>
            <b>{money(store, (x.price || 0) * x.quantity * nights)}</b>
          </div>
          {kind === "order" && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="btn-icon"
                aria-label={`Reduce ${x.name}`}
                disabled={busy || x.quantity <= 1}
                onClick={() =>
                  s.setCart((xs) =>
                    xs.map((v) =>
                      v.key === x.key ? { ...v, quantity: v.quantity - 1 } : v,
                    ),
                  )
                }
              >
                <Minus />
              </button>
              <span>{x.quantity}</span>
              <button
                type="button"
                className="btn-icon"
                aria-label={`Increase ${x.name}`}
                disabled={busy || x.quantity >= 50}
                onClick={() =>
                  s.setCart((xs) =>
                    xs.map((v) =>
                      v.key === x.key ? { ...v, quantity: v.quantity + 1 } : v,
                    ),
                  )
                }
              >
                <Plus />
              </button>
              <button
                type="button"
                className="btn-icon ml-auto"
                aria-label={`Remove ${x.name}`}
                disabled={busy}
                onClick={() =>
                  s.setCart((xs) => xs.filter((v) => v.key !== x.key))
                }
              >
                <Trash2 />
              </button>
            </div>
          )}
        </div>
      ))}
      {kind === "room" && (
        <div className="grid grid-cols-2 gap-3">
          {[
            ["check_in", "Arrival"],
            ["check_out", "Departure"],
          ].map(([k, title]) => (
            <label key={k} className="text-xs font-semibold">
              {title}
              <input
                className="inp mt-1"
                type="date"
                required
                value={form[k]}
                min={k === "check_out" ? form.check_in : undefined}
                onChange={(e) => field(k, e.target.value)}
              />
            </label>
          ))}
          <label className="text-xs font-semibold">
            Guests
            <input
              className="inp mt-1"
              type="number"
              required
              min="1"
              max={room.max_guests || 2}
              value={form.guests}
              onChange={(e) => field("guests", e.target.value)}
            />
          </label>
        </div>
      )}
      <label className="block text-xs font-semibold">
        Your name
        <input
          className="inp mt-1"
          required
          maxLength={80}
          value={form.name}
          onChange={(e) => field("name", e.target.value)}
        />
      </label>
      <label className="block text-xs font-semibold">
        Phone number
        <input
          className="inp mt-1"
          type="tel"
          required
          minLength={6}
          maxLength={30}
          value={form.phone}
          onChange={(e) => field("phone", e.target.value)}
        />
      </label>
      <label className="block text-xs font-semibold">
        {kind === "room" ? "Special requests" : "Order notes"}
        <textarea
          className="inp mt-1"
          maxLength={500}
          value={form.notes}
          onChange={(e) => field("notes", e.target.value)}
        />
      </label>
      <p className="font-bold flex justify-between">
        <span>{kind === "room" ? `Estimate · ${nights} nights` : "Total"}</span>
        <span>{money(store, total)}</span>
      </p>
      <p className="text-xs text-[#64748B]">
        {kind === "room"
          ? "Subject to hotel confirmation. No payment is collected here."
          : "Pay at the venue. Staff will accept and prepare your order."}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <button
        className="btn-primary w-full h-12 rounded-full"
        style={{ backgroundColor: store.primary_color || "#2563EB" }}
        disabled={
          busy ||
          !lines.length ||
          details.some((x) => !x.available || x.price == null) ||
          !s.enabled(kind) ||
          (kind === "order" && !s.table.data) ||
          (kind === "room" && nights <= 0)
        }
      >
        {busy
          ? "Sending…"
          : kind === "room"
            ? "Send booking request"
            : "Place order"}
      </button>
    </form>
  );
}
