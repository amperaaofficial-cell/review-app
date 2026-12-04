import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ShoppingBag, CalendarCheck, Minus, Plus, Trash2, ChevronDown, ArrowRight, X } from "lucide-react";
import { toast } from "sonner";
import { api, get, errMsg, uid, fmtDateTime } from "@/lib/api";
import { Modal } from "@/console/kit";
import { AuthForm } from "@/storefront/StampSection";
import { makeT } from "@/storefront/i18n";
import { money, useMe } from "@/storefront/hooks";
import { RequestTracker, TrackingPanel, QuantityControl } from "@/storefront/ServiceTracking";

const authT = makeT("en");
const ServiceContext = createContext(null);
export const useService = () => useContext(ServiceContext);
const read = (key, fallback) => {
  try {
    const value = JSON.parse(sessionStorage.getItem(key));
    return Array.isArray(value) ? value : fallback;
  } catch {
    return fallback;
  }
};

export function ServiceProvider(props) {
  const features = props.store.features || {};
  const needsIdentity = features.customer_auth || features.ordering || features.room_bookings || props.store.service_availability?.order || props.store.service_availability?.room;
  const me = useMe(!props.preview && !!needsIdentity);
  const profile = me.data?.role === "customer" ? me.data : null;
  const identity = profile?.id || "guest";
  const [scope, setScope] = useState({ identity, revision: 0 });
  // Signing in keeps the guest's in-progress checkout mounted. Signing out or
  // switching accounts resets it so another customer cannot inherit private data.
  if (scope.identity !== identity) {
    setScope({ identity, revision: scope.revision + (scope.identity === "guest" ? 0 : 1) });
  }
  return <VisitServiceProvider key={`${props.store.slug}:${scope.revision}`} {...props} profile={profile} refreshProfile={me.refetch} />;
}

function VisitServiceProvider({ store, preview, qrCode, children, profile, refreshProfile }) {
  const qc = useQueryClient();
  const identity = profile?.id || "guest";
  const key = `amp_cart_${store.slug}_${identity}`;
  const receiptKey = `amp_receipts_${store.slug}_${identity}`;
  const contactKey = `amp_contact_${store.slug}_${identity}`;
  const [visitToken] = useState(() => {
    const visitKey = `amp_visit_${store.slug}_${identity}`;
    let value;
    try { value = sessionStorage.getItem(visitKey); } catch { /* A private in-memory visit still works. */ }
    if (!value) {
      value = Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) => x.toString(16).padStart(2, "0")).join("");
      try { sessionStorage.setItem(visitKey, value); } catch { /* Optional storage. */ }
    }
    return value;
  });
  const [contact, setContact] = useState(() => {
    if (profile) return { name: profile.name || "", phone: profile.phone || "", email: profile.email || "" };
    try { return JSON.parse(sessionStorage.getItem(contactKey)) || {}; } catch { return {}; }
  });
  const [remember, setRemember] = useState(() => { try { return !!sessionStorage.getItem(contactKey); } catch { return false; } });
  const saveContact = (values, keep) => {
    setContact(values); setRemember(keep);
    try {
      localStorage.removeItem(contactKey); // Remove legacy contact PII; never persist new PII there.
      if (keep && !profile) sessionStorage.setItem(contactKey, JSON.stringify(values)); else sessionStorage.removeItem(contactKey);
    } catch { /* Device storage is optional. */ }
  };
  const [cart, setCart] = useState(() => read(key, []));
  const [saved, setSaved] = useState(() =>
    read(receiptKey, identity === "guest" ? read(`amp_receipts_${store.slug}`, []) : []),
  );
  const previousIdentity = useRef(identity);
  useLayoutEffect(() => {
    if (previousIdentity.current === identity) return;
    previousIdentity.current = identity;
    if (!profile) return;
    const merged = new Map(read(key, []).map((line) => [line.key, line]));
    for (const line of cart) {
      const existing = merged.get(line.key);
      merged.set(line.key, { ...line, quantity: Math.min(50, line.quantity + (existing?.quantity || 0)) });
    }
    const nextCart = [...merged.values()];
    const nextSaved = [...saved, ...read(receiptKey, [])].filter((row, i, rows) => rows.findIndex((x) => x.token === row.token) === i).slice(0, 100);
    setCart(nextCart);
    setSaved(nextSaved);
    setContact({ name: profile.name || contact.name || "", phone: profile.phone || contact.phone || "", email: profile.email || "" });
    try {
      sessionStorage.setItem(key, JSON.stringify(nextCart));
      sessionStorage.setItem(receiptKey, JSON.stringify(nextSaved));
      sessionStorage.setItem(`amp_visit_${store.slug}_${identity}`, visitToken);
      for (const prefix of ["amp_cart_", "amp_receipts_", "amp_visit_"]) sessionStorage.removeItem(`${prefix}${store.slug}_guest`);
      sessionStorage.removeItem(`amp_receipts_${store.slug}`);
    } catch { /* The in-memory checkout still survives sign-in. */ }
    qc.invalidateQueries({ queryKey: ["service-tracking", store.slug] });
  }, [identity, profile, key, receiptKey, store.slug, visitToken, qc, cart, saved, contact]);
  const [modal, setModal] = useState(null);
  const [cartHint, setCartHint] = useState(false);
  const hinted = useRef(false);
  const cartCount = cart.reduce((n, line) => n + line.quantity, 0);
  useEffect(() => {
    if (!cartCount || hinted.current) return;
    hinted.current = true;
    const hintKey = `amp_cart_discovered_${store.slug}_${identity}_${visitToken}`;
    try {
      if (sessionStorage.getItem(hintKey)) return;
      sessionStorage.setItem(hintKey, "yes");
    } catch { /* The cue still appears only once during this visit. */ }
    setCartHint(true);
  }, [cartCount, store.slug, identity, visitToken]);
  useEffect(() => {
    if (!cartHint) return;
    const timer = setTimeout(() => setCartHint(false), 6000);
    return () => clearTimeout(timer);
  }, [cartHint]);
  const [room, setRoom] = useState(null);
  const [token, setToken] = useState(null);
  const [requestKey, setRequestKey] = useState(uid);
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(cart)); } catch { /* Keep the in-memory cart usable. */ }
  }, [cart, key]);
  const availability = useQuery({
    queryKey: ["service-availability", store.slug, qrCode || ""],
    queryFn: () => get(`/public/stores/${store.slug}/service-availability`, { code: qrCode || "" }),
    enabled: !preview && !!(store.features?.ordering || store.features?.room_bookings || store.service_availability?.order || store.service_availability?.room),
    staleTime: 15_000,
    refetchInterval: modal === "cart" || modal === "room" ? 15_000 : 60_000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const table = useQuery({
    queryKey: ["table-context", store.slug, qrCode],
    queryFn: () =>
      get(`/public/stores/${store.slug}/table-context`, { code: qrCode }),
    enabled: !!qrCode && !preview && !!(store.features?.ordering || store.service_availability?.order),
    staleTime: 60_000,
    refetchInterval: modal === "cart" ? 30_000 : false,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const receipt = useQuery({
    queryKey: ["service-receipt", store.slug, token],
    queryFn: () =>
      get(`/public/stores/${store.slug}/service-receipts/${token}`),
    enabled: !!token && modal === "receipt",
    refetchInterval: (query) => ["completed", "delivered", "cancelled", "declined"].includes(query.state.data?.status) ? false : 4000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const enabled = (kind) => !preview && !availability.isError && availability.data?.[kind] === true;
  const trackable = (kind) => !preview && !!(store.features?.[kind === "order" ? "ordering" : "room_bookings"] || store.service_availability?.[kind]);
  const add = (item, variant) => {
    if (!enabled("order") || !table.data) return;
    const id = `${item.id}:${variant}`;
    setCart((xs) => {
      const found = xs.find((x) => x.key === id);
      return found
        ? xs.map((x) =>
            x.key === id ? { ...x, quantity: Math.min(50, x.quantity + 1) } : x,
          )
        : [...xs, { key: id, item_id: item.id, item, variant, quantity: 1 }];
    });

  };
  const openRoom = (item, variant) => {
    if (!enabled("room")) return;
    setRoom({ ...item, selectedVariant: variant });
    setRequestKey(uid());
    setModal("room");
  };
  const success = (data) => {
    if (data.kind === "order") setCart([]);
    const recent = [
      { number: data.number, token: data.receipt_token },
      ...saved,
    ].filter((r, i, xs) => xs.findIndex((x) => x.token === r.token) === i).slice(0, 100);
    setSaved(recent);
    try { sessionStorage.setItem(receiptKey, JSON.stringify(recent)); } catch { /* The visit still owns these requests. */ }
    qc.invalidateQueries({ queryKey: ["service-tracking", store.slug] });
    setToken(data.receipt_token);
    setRequestKey(uid());
    setModal("receipt");
  };
  const value = {
    store, profile, visitToken, contact, remember, saveContact, refreshProfile, trackingOpen: modal === "tracking",
    openTracking: () => setModal("tracking"),
    closeModal: () => setModal(null),
    enabled, trackable,
    refreshAvailability: () => availability.refetch(),
    cart,
    setCart,
    table,
    add,
    openRoom,
    openCart: () => { setCartHint(false); setModal("cart"); },
    saved,
    showReceipt: (v) => {
      setToken(v);
      setModal("receipt");
    },
  };
  return (
    <ServiceContext.Provider value={value}>
      {children}
      {enabled("order") && cartCount > 0 && <FloatingCart hidden={!!modal} service={value} count={cartCount} hint={cartHint} dismissHint={() => setCartHint(false)} />}
      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        title={
          modal === "cart" && !cartCount ? "Your cart is empty" : modal === "tracking" ? "Your orders and bookings" : modal === "receipt"
            ? "Your request"
            : modal === "room"
              ? "Request a room booking"
              : "Your table order"
        }
        desc={
          modal === "cart" && !cartCount ? "Add items from the menu to get started." : modal === "tracking" ? "Live requests and history for your visit." : modal === "receipt"
            ? "Follow updates from the team here."
            : "Review your details before sending."
        }
        className="hospitality-dialog rounded-[22px] sm:rounded-[22px] w-[calc(100%_-_2rem)] bg-white"
      >
        {modal === "tracking" ? <TrackingPanel service={value} /> : modal === "receipt" ? (
          receipt.isError ? (
            <p role="alert">{errMsg(receipt.error)}</p>
          ) : !receipt.data ? (
            <p>Loading request…</p>
          ) : (
            <div className="space-y-3" aria-live="polite">
              <p className="text-xl font-extrabold">{receipt.data.number}</p>
              {receipt.data.created_at && <p className="hint">Requested on {fmtDateTime(receipt.data.created_at)}</p>}
              {receipt.data.updated_at && receipt.data.updated_at !== receipt.data.created_at && <p className="hint">Last updated {fmtDateTime(receipt.data.updated_at)}</p>}

              <RequestTracker request={receipt.data} store={store} onChanged={() => { receipt.refetch(); qc.invalidateQueries({ queryKey: ["service-tracking", store.slug] }); }} />
              <p className="text-sm">
                {receipt.data.table || receipt.data.items[0]?.name}
              </p>
              {receipt.data.check_in && (
                <p className="text-sm">
                  {receipt.data.check_in} → {receipt.data.check_out} ·{" "}
                  {receipt.data.guests} guests
                </p>
              )}
              {(receipt.data.name || receipt.data.phone || receipt.data.email) && <div className="text-sm space-y-1">
                {receipt.data.name && <p><b>Customer:</b> {receipt.data.name}</p>}
                {receipt.data.phone && <p><b>Phone:</b> {receipt.data.phone}</p>}
                {receipt.data.email && <p className="break-words"><b>Email:</b> {receipt.data.email}</p>}
              </div>}
              {receipt.data.notes && <div className="text-sm"><p className="font-semibold">{receipt.data.kind === "room" ? "Special requests" : "Order notes"}</p><p className="whitespace-pre-wrap break-words">{receipt.data.notes}</p></div>}
              {receipt.data.items.map((x, i) => (
                <p key={i} className="text-sm flex justify-between">
                  <span>
                    {x.quantity} × {x.name} {x.variant && `(${x.variant})`}
                    {x.unit_price != null && <small className="block text-[#64748B]">{money(store, x.unit_price)} each{receipt.data.kind === "room" ? " per night" : ""}</small>}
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
              <button className="btn-outline w-full" onClick={() => setModal(null)}>Continue ordering</button>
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

export function ServiceBar() {
  const s = useService();
  const active = useQuery({
    queryKey: ["service-tracking", s?.store.slug, s?.visitToken, s?.profile?.id || "guest", "summary"],
    queryFn: () => api.post(`/public/stores/${s.store.slug}/service-tracking`, { visit_token: s.visitToken, receipt_tokens: s.saved.map((r) => r.token) }).then((r) => r.data),
    enabled: !!s && !s.trackingOpen && !!(s.profile || s.saved.length) && (s.trackable("order") || s.trackable("room")),
    refetchInterval: 5000,
  });
  if (!s || (!s.trackable("order") && !s.trackable("room")) || !active.data?.total) return null;
  return <div className="px-4 space-y-2">
    <button className="card rounded-2xl p-3 flex gap-3 items-center text-sm text-left w-full" onClick={s.openTracking} aria-haspopup="dialog">
      <div className="flex-1"><p className="font-bold flex items-center gap-2">My orders
        {!!active.data?.total && <span className="inline-block h-2 w-2 rounded-full bg-emerald-500 motion-safe:animate-pulse" />}
        {!!active.data?.total && <span className="text-xs font-normal">{active.data.total} active</span>}</p>
        <p className="text-xs text-[#64748B]">{!s.enabled("order") && !s.enabled("room") ? "New requests are currently paused. View your existing requests here." : s.table.isError ? "Table code unavailable. Ask staff for a current QR." : s.table.data ? "Your order will be served here." : "View your requests and history."}</p>
      </div><ChevronDown size={18} />
    </button>
  </div>;
}

export function ServiceHistory() {
  const s = useService();
  if (!s?.profile || (!s.trackable("order") && !s.trackable("room"))) return null;
  return <TrackingPanel service={s} history />;
}

function FloatingCart({ service: s, count, hint, dismissHint, hidden }) {
  const prices = s.cart.map((line) => {
    const item = s.store.menu?.items?.find((x) => x.id === line.item_id) || line.item;
    const price = item?.variants?.length ? item.variants.find((x) => x.name === line.variant)?.price : item?.discount_price ?? item?.price;
    return price == null ? null : Number(price) * line.quantity;
  });
  const total = prices.some((price) => price == null) ? null : prices.reduce((n, price) => n + price, 0);
  return <aside hidden={hidden} className={`storefront-cart ${hint ? "storefront-cart-intro" : ""}`} style={{ "--brand": s.store.primary_color || "#2563EB" }} data-testid="floating-service-cart" aria-label="Your cart">
    {hint && <div className="cart-discovery" role="status"><div><b>Added to your cart</b><p>Your cart is right here. Keep browsing or review your order.</p></div><button type="button" aria-label="Dismiss cart tip" onClick={dismissHint}><X size={16} /></button></div>}
    <button type="button" className="floating-cart-button" onClick={s.openCart}>
      <span className="floating-cart-icon"><ShoppingBag size={21} /><span>{count}</span></span>
      <span className="min-w-0 flex-1 text-left"><b className="block text-sm">{count} {count === 1 ? "item" : "items"}{total != null ? ` | ${money(s.store, total)}` : ""}</b><span className="block text-[11px] opacity-85">{s.table.data?.label || "Your table order"}</span></span>
      <span className="inline-flex items-center gap-2 font-bold text-sm">View cart <ArrowRight size={18} /></span>
    </button>
  </aside>;
}

export function CatalogServiceAction({ item, store, go }) {
  const s = useService();
  const kind = item.service_kind === "room" ? "room" : "order";
  if (!s?.enabled(kind) || item.service_kind === "display") return null;
  const quantity = s.cart.filter((line) => line.item_id === item.id).reduce((n, line) => n + line.quantity, 0);
  const price = item.variants?.length ? item.variants[0]?.price : item.discount_price ?? item.price;
  const choose = !!item.variants?.length;
  const style = { "--brand": store.primary_color || "#2563EB" };
  if (kind === "order" && quantity === 0) {
    return <button type="button" className="catalog-service-button" style={style}
      aria-label={choose ? `Choose options for ${item.name}` : `Add ${item.name} to cart`}
      title={choose ? "Choose options" : "Add to cart"}
      disabled={!item.available || price == null || (!choose && !s.table.data)}
      onClick={() => choose ? go("item", item.id) : s.add(item, "")}>
      Add
    </button>;
  }
  if (kind === "order") {
    const lines = s.cart.filter((line) => line.item_id === item.id);
    const reduce = () => {
      if (lines.length > 1) return go("item", item.id);
      s.setCart((xs) => xs.map((line) => line.key === lines[0]?.key ? { ...line, quantity: line.quantity - 1 } : line).filter((line) => line.quantity > 0));
    };
    return <div className="catalog-quantity-control" style={style} aria-label={`${item.name} quantity`}>
      <button type="button" aria-label={`Reduce ${item.name}`} disabled={!quantity} onClick={reduce}><Minus size={16} /></button>
      <span aria-live="polite">{quantity}</span>
      <button type="button" aria-label={choose ? `Choose options for ${item.name}` : `Add ${item.name} to cart`}
        disabled={!item.available || price == null || (!choose && (!s.table.data || quantity >= 50))}
        onClick={() => choose ? go("item", item.id) : s.add(item, "")}><Plus size={16} /></button>
    </div>;
  }
  return <button type="button" className="catalog-service-button" style={style}
    aria-label={`Request booking for ${item.name}`} title="Request booking"
    disabled={!item.available || price == null}
    onClick={() => choose ? go("item", item.id) : s.openRoom(item, "")}>
    Book
  </button>;
}

export function ItemServiceAction({ item, store, leadingActions }) {
  const s = useService();
  const [variant, setVariant] = useState(item.variants?.[0]?.name || "");
  const kind = item.service_kind === "room" ? "room" : "order";
  if (!s?.enabled(kind) || item.service_kind === "display") return leadingActions || null;
  const quantity = s.cart.find((x) => x.item_id === item.id && x.variant === variant)?.quantity || 0;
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
      <div className="flex min-w-0 items-center gap-2">
        {leadingActions}
        <div className="min-w-0 flex-1">
      {kind === "order" && quantity > 0 ? <QuantityControl name={item.name} quantity={quantity} increaseDisabled={!item.available || price == null || !s.table.data} onChange={(delta) => s.setCart((xs) => xs.map((x) => x.item_id === item.id && x.variant === variant ? { ...x, quantity: x.quantity + delta } : x).filter((x) => x.quantity > 0))} /> : <button
        className="btn-primary w-full min-w-0 h-12 rounded-full px-2 gap-1 text-xs sm:text-sm"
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
        {kind === "room" ? "Request booking" : "Add"}
      </button>}
        </div>
      </div>
      {(!item.available || price == null || kind === "room" || !s.table.data) && <p className="text-xs text-[#64748B]">
        {!item.available
          ? "Currently unavailable."
          : price == null
            ? "Contact the business for pricing."
            : kind === "room"
              ? "Select your stay dates. The hotel will confirm availability."
              : s.table.data
                ? `Ordering for ${s.table.data.label}. Pay at the venue.`
                : "Scan your table’s QR code to order."}
      </p>}
    </div>
  );
}

function Checkout({ store, kind, room, requestKey, onSuccess }) {
  const s = useService();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    name: s.contact.name || "",
    phone: s.contact.phone || "",
    email: s.profile?.email || s.contact.email || "",
    notes: "",
    check_in: "",
    check_out: "",
    guests: 1,
  });
  const [remember, setRemember] = useState(s.remember);
  const formRef = useRef(null);
  const signInIntent = useRef(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authenticated, setAuthenticated] = useState(false);
  const [resume, setResume] = useState(false);
  const requestSignIn = () => {
    signInIntent.current = true;
    setAuthError("");
    setAuthOpen(true);
  };
  const finishSignIn = async () => {
    try {
      const fresh = await s.refreshProfile();
      if (!signInIntent.current) return;
      if (fresh.isError || fresh.data?.role !== "customer") {
        setAuthError("Please sign in with a customer account to continue.");
        return;
      }
      setAuthenticated(true);
    } catch (error) { setAuthError(errMsg(error)); }
  };
  useEffect(() => {
    if (!authenticated || !s.profile || !signInIntent.current) return;
    signInIntent.current = false;
    setAuthenticated(false);
    setAuthOpen(false);
    setForm((current) => ({ ...current, name: current.name || s.profile.name || "", phone: current.phone || s.profile.phone || "", email: s.profile.email || current.email }));
    setResume(true);
  }, [authenticated, s.profile]);
  useEffect(() => {
    if (!resume || !s.profile) return;
    setResume(false);
    // Native validation keeps incomplete contact/stay details open for completion.
    formRef.current?.requestSubmit();
  }, [resume, s.profile]);

  const hasContact = !!(s.contact.name?.trim() && s.contact.phone?.trim() && form.name.trim() && form.phone.trim());
  const field = (k, value) => setForm((f) => ({ ...f, [k]: value }));
  const lines =
    kind === "room"
      ? [{ item_id: room.id, quantity: 1, variant: room.selectedVariant || "" }]
      : s.cart;
  const details = lines.map((x) => {
    const it = store.menu?.items?.find((i) => i.id === x.item_id) || x.item;
    const price = it?.variants?.length
      ? it.variants.find((v) => v.name === x.variant)?.price
      : (it?.discount_price ?? it?.price);
    return {
      ...x,
      name: it?.name || "Unavailable item",
      image: it?.images?.[0]?.url || it?.image_url,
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
    if (!s.profile) { requestSignIn(); return; }
    setBusy(true);
    setError("");
    try {
      const current = await s.refreshAvailability();
      if (current.isError || current.data?.[kind] !== true) throw new Error("New requests are currently paused. Please contact the business.");
      const payload = {
        kind,
        request_key: requestKey,
        name: form.name,
        phone: form.phone,
        email: form.email || null,
        visit_token: s.visitToken,
        notes: form.notes,
        items: lines.map(({ item_id, quantity, variant }) => ({
          item_id,
          quantity,
          variant,
        })),
        qr_code: s.table.data?.code || "",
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
      s.saveContact({ name: form.name, phone: form.phone, email: form.email }, remember);
      if (s.profile && (form.name !== s.profile.name || form.phone !== s.profile.phone)) {
        try { await api.patch("/auth/profile", { name: form.name, phone: form.phone }); }
        catch { toast.error("Request sent. Contact changes could not be saved to your account."); }
      }
      onSuccess(data);
    } catch (e) {
      if (e?.response?.status === 401) requestSignIn();
      else setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  if (!s.enabled(kind)) return <p role="status" className="text-sm text-center py-4">New requests are currently paused. You can continue browsing and view your existing requests.</p>;
  if (kind === "order" && !lines.length) return null;
  return (
    <>
    <form
      ref={formRef}
      data-testid="service-checkout-form"
      onSubmit={submit}
      className="space-y-4"
      style={{ "--brand": store.primary_color || "#2563EB" }}
    >
      <p className="font-bold">{store.name}</p>
      <p className="text-sm font-bold">
        {kind === "room"
          ? room.name
          : s.table.data?.label || "Scan a table QR before ordering"}
      </p>
      {details.map((x, i) => (
        <div key={i} className="border-b border-[#E6ECF5] pb-3 space-y-2">
          <div className="flex gap-2 items-center text-sm">
            {x.image && <img src={x.image} alt="" className="h-12 w-12 rounded-lg object-cover" />}
            <span className="flex-1">
              {x.name} {x.variant && `(${x.variant})`}<small className="block">{money(store, x.price || 0)} each</small>
            </span>
            <b>{money(store, (x.price || 0) * x.quantity * nights)}</b>
          </div>
          {kind === "order" && (
            <div className="flex items-center gap-3">
              <div className="catalog-quantity-control" aria-label={`${x.name} quantity`}>
              <button
                type="button"
                aria-label={`Reduce ${x.name}`}
                disabled={busy}
                onClick={() =>
                  s.setCart((xs) =>
                    xs.map((v) =>
                      v.key === x.key ? { ...v, quantity: v.quantity - 1 } : v,
                    ).filter((v) => v.quantity > 0),
                  )
                }
              >
                <Minus size={16} />
              </button>
              <span aria-live="polite">{x.quantity}</span>
              <button
                type="button"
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
                <Plus size={16} />
              </button>
              </div>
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
      {!hasContact && <>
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
      <label className="block text-xs font-semibold">Email (optional)
        <input type="email" className="inp mt-1" value={form.email} disabled={!!s.profile} onChange={(e) => field("email", e.target.value)} />
      </label>
      {!s.profile && <label className="flex gap-2 text-xs"><input type="checkbox" checked={remember} onChange={(e) => { setRemember(e.target.checked); if (!e.target.checked) s.saveContact(s.contact, false); }} />Remember my details for this tab</label>}
      {s.profile && <p className="hint">Contact changes will be saved to your account. Phone numbers are self-reported.</p>}
      </>}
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
      {kind === "order" && <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-outline" disabled={busy} onClick={s.closeModal}>Continue ordering</button>
        <button type="button" className="btn-outline text-red-700" disabled={busy || !lines.length} onClick={() => { if (window.confirm("Clear all items from your cart?")) s.setCart([]); }}>Clear cart</button>
      </div>}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <button
        className="btn-primary w-full h-12 rounded-full"
        onClick={(event) => { if (!s.profile) { event.preventDefault(); requestSignIn(); } }}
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
    <Modal open={authOpen} onClose={() => { signInIntent.current = false; setAuthenticated(false); setAuthOpen(false); }} title="Sign in to continue"
      desc="Your cart and booking details are saved while you sign in." testid="checkout-signin-modal" className="hospitality-dialog rounded-[22px] sm:rounded-[22px] bg-white">
      {authError && <p role="alert" className="text-sm text-red-700">{authError}</p>}
      <AuthForm t={authT} onDone={finishSignIn} />
    </Modal>
    </>
  );
}
