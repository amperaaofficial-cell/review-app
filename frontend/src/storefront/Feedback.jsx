import { usePrivateQuery } from "@/storefront/hooks";
import { appointmentWhatsAppUrl } from "@/storefront/appointmentWhatsApp";
import { useState } from "react";
import { ImagePlus, Send, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg, fmtDateTime, PUBLIC_ORIGIN } from "@/lib/api";
import { useMe } from "@/storefront/hooks";

const CATS = [
  "service",
  "quality",
  "cleanliness",
  "staff",
  "pricing",
  "waiting",
  "billing",
  "other",
];

export function Ticket({ ticket, t, onChange }) {
  const [text, setText] = useState("");
  const key =
    JSON.parse(sessionStorage.getItem("amp_tickets") || "{}")[ticket.id] || "";
  const send = async (kind) => {
    try {
      const { data } = await api.post(`/public/feedback/${ticket.id}/${kind}`, {
        text,
        key,
      });
      setText("");
      onChange?.(data);
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <div
      className="card rounded-[18px] p-4 space-y-3"
      data-testid={`ticket-${ticket.id}`}
    >
      <div className="flex justify-between text-xs">
        <span className="font-bold">
          #{ticket.number} · {t(`cat_${ticket.category}`)}
        </span>
        <span
          className="badge bg-[#EEF2F8] text-[#334155]"
          data-testid="ticket-status"
        >
          {t(`status_${ticket.status}`)}
        </span>
      </div>
      {ticket.messages.map((m, i) => (
        <div
          key={i}
          className={`text-sm p-2.5 rounded-[12px] ${m.by === "store" ? "bg-[color-mix(in_srgb,var(--brand)_10%,white)] ml-6" : "bg-[#F1F5F9] mr-6"}`}
        >
          {m.text}
          <p className="text-[10px] text-[#94A3B8] mt-1">{fmtDateTime(m.at)}</p>
        </div>
      ))}
      {ticket.images?.length > 0 && (
        <div className="flex gap-2">
          {ticket.images.map((u) => (
            <img
              key={u}
              src={u.startsWith("/") ? `${PUBLIC_ORIGIN}${u}` : u}
              alt=""
              className="h-14 w-14 rounded-[10px] object-cover"
            />
          ))}
        </div>
      )}
      {ticket.status !== "closed" && (
        <div className="flex gap-2">
          <input
            className="inp h-10 rounded-full"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t("reply")}
            data-testid="ticket-reply-input"
          />
          {ticket.status === "resolved" ? (
            <button
              disabled={!text}
              onClick={() => send("reopen")}
              className="btn-outline h-10 rounded-full"
              data-testid="ticket-reopen-btn"
            >
              <RotateCcw /> {t("reopen")}
            </button>
          ) : (
            <button
              disabled={!text}
              onClick={() => send("reply")}
              className="btn h-10 rounded-full bg-[var(--brand)] text-white"
              data-testid="ticket-reply-btn"
            >
              <Send />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function FeedbackView({ store, t, preview }) {
  const me = useMe(!preview);
  const [f, setF] = useState({
    category: "service",
    message: "",
    contact: "",
    name: "",
    images: [],
  });
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState(null);
  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!me.data) return toast(t("signInToContinue"));
    const fd = new FormData();
    fd.append("file", file);
    try {
      const { data } = await api.post(
        `/public/stores/${store.slug}/upload`,
        fd,
      );
      setF((x) => ({ ...x, images: [...x.images, data.url].slice(0, 4) }));
    } catch (e2) {
      toast.error(errMsg(e2));
    }
  };
  const submit = async (e) => {
    e.preventDefault();
    if (preview) return toast("Preview only");
    setBusy(true);
    try {
      const { data } = await api.post(
        `/public/stores/${store.slug}/feedback`,
        f,
      );
      const keys = JSON.parse(sessionStorage.getItem("amp_tickets") || "{}");
      sessionStorage.setItem(
        "amp_tickets",
        JSON.stringify({ ...keys, [data.id]: data.access_key }),
      );
      setTicket(data);
      toast.success(t("submitted"));
    } catch (e2) {
      toast.error(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };
  if (ticket)
    return (
      <section className="px-4">
        <Ticket ticket={ticket} t={t} onChange={setTicket} />
      </section>
    );
  return (
    <form
      onSubmit={submit}
      className="px-4 space-y-3"
      data-testid="feedback-form"
    >
      <div>
        <h2 className="text-lg font-extrabold">{t("feedbackTitle")}</h2>
        <p className="text-xs text-[#64748B]">{t("feedbackDesc")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {CATS.map((c) => (
          <button
            type="button"
            key={c}
            onClick={() => setF({ ...f, category: c })}
            data-testid={`feedback-cat-${c}`}
            className={`h-9 px-3 rounded-full text-xs font-semibold ${f.category === c ? "bg-[var(--brand)] text-white" : "bg-white border border-[#E6ECF5]"}`}
          >
            {t(`cat_${c}`)}
          </button>
        ))}
      </div>
      <textarea
        className="inp min-h-[110px] rounded-[16px]"
        required
        minLength={5}
        placeholder={t("message")}
        value={f.message}
        onChange={(e) => setF({ ...f, message: e.target.value })}
        data-testid="feedback-message"
      />
      {!me.data && (
        <div className="grid grid-cols-2 gap-2">
          <input
            className="inp h-11 rounded-full"
            placeholder={t("name")}
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            data-testid="feedback-name"
          />
          <input
            className="inp h-11 rounded-full"
            placeholder={t("contact")}
            value={f.contact}
            onChange={(e) => setF({ ...f, contact: e.target.value })}
            data-testid="feedback-contact"
          />
        </div>
      )}
      <div className="flex gap-2 items-center">
        {f.images.map((u) => (
          <img
            key={u}
            src={`${PUBLIC_ORIGIN}${u}`}
            alt=""
            className="h-12 w-12 rounded-[10px] object-cover"
          />
        ))}
        <label
          className="btn-outline h-11 rounded-full cursor-pointer"
          data-testid="feedback-photo-btn"
        >
          <ImagePlus /> {t("attachPhotos")}
          <input type="file" accept="image/*" hidden onChange={upload} />
        </label>
      </div>
      <button
        className="btn h-12 w-full rounded-full bg-[var(--brand)] text-white"
        disabled={busy}
        data-testid="feedback-submit"
      >
        {busy ? t("pleaseWait") : t("submit")}
      </button>
    </form>
  );
}

export function BookingView({ store, t, preview }) {
  const me = useMe(!preview);
  const [f, setF] = useState({
    service: "",
    preferred_at: "",
    name: me.data?.name || "",
    phone: "",
    notes: "",
  });
  const [done, setDone] = useState(false);
  const mine = usePrivateQuery({
    queryKey: ["my-bookings", store.slug],
    storeId: store.id || store.slug,
    compact: store.compact,
    queryFn: () =>
      api.get(`/public/stores/${store.slug}/bookings/mine`).then((r) => r.data),
    enabled: !!me.data,
  });
  const submit = async (e) => {
    e.preventDefault();
    if (preview) return toast("Preview only");
    const whatsapp = appointmentWhatsAppUrl(store, f);
    if (whatsapp) {
      window.location.assign(whatsapp);
      return;
    }
    try {
      await api.post(`/public/stores/${store.slug}/bookings`, {
        ...f,
        preferred_at: f.preferred_at,
      });
      setDone(true);
      mine.refetch();
    } catch (e2) {
      toast.error(errMsg(e2));
    }
  };
  return (
    <section className="px-4 space-y-4" data-testid="booking-section">
      <h2 className="text-lg font-extrabold">{t("bookTitle")}</h2>
      {done ? (
        <div
          className="card p-4 text-sm text-[#15803D]"
          data-testid="booking-sent"
        >
          {t("bookingSent")}
        </div>
      ) : (
        <form
          onSubmit={submit}
          className="space-y-3"
          data-testid="booking-form"
        >
          <input
            className="inp h-11 rounded-full"
            required
            placeholder={t("service")}
            value={f.service}
            onChange={(e) => setF({ ...f, service: e.target.value })}
            data-testid="booking-service"
          />
          <label className="block text-xs text-[#64748B]">
            Preferred date
            <input
              type="date"
              className="inp h-11 rounded-full mt-1"
              required
              value={f.preferred_at}
              onChange={(e) => setF({ ...f, preferred_at: e.target.value })}
              data-testid="booking-when"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <input
              className="inp h-11 rounded-full"
              required
              placeholder={t("name")}
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
              data-testid="booking-name"
            />
            <input
              className="inp h-11 rounded-full"
              required
              minLength={6}
              placeholder={t("phone")}
              value={f.phone}
              onChange={(e) => setF({ ...f, phone: e.target.value })}
              data-testid="booking-phone"
            />
          </div>
          <textarea
            className="inp rounded-[16px]"
            placeholder={t("notes")}
            value={f.notes}
            onChange={(e) => setF({ ...f, notes: e.target.value })}
            data-testid="booking-notes"
          />
          <button
            className="btn h-12 w-full rounded-full bg-[var(--brand)] text-white"
            data-testid="booking-submit"
          >
            {t("submit")}
          </button>
        </form>
      )}
      {mine.data?.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-bold text-sm">{t("myBookings")}</h3>
          {mine.data.map((b) => (
            <div
              key={b.id}
              className="card p-3 text-sm flex justify-between"
              data-testid={`my-booking-${b.id}`}
            >
              <span>
                {b.service} · {String(b.preferred_at).slice(0, 10)}
              </span>
              <span className="badge bg-[#EEF2F8]">{b.status}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
