import { usePrivateQuery } from "@/storefront/hooks";
import { ServiceHistory } from "@/storefront/Hospitality";
import { useState, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  LogOut,
  Bell,
  Heart,
  Share2,
  MessageSquareHeart,
  CalendarCheck,
} from "lucide-react";
import { toast } from "sonner";
import { api, errMsg, fmtDateTime } from "@/lib/api";
import { Toggle } from "@/console/kit";
import { AuthForm } from "@/storefront/StampSection";
import { useMe, GoogleButton, shareLink, storeUrl, signOutCustomer } from "@/storefront/hooks";
import { Ticket } from "@/storefront/Feedback";
import { Passport } from "@/storefront/Rewards";
import { LANG_LABELS } from "@/storefront/i18n";

const Box = ({ title, icon: Icon, children, testid }) => (
  <section className="card rounded-[20px] p-4 space-y-3" data-testid={testid}>
    <h3 className="font-extrabold text-sm flex items-center gap-2">
      {Icon && <Icon size={16} className="text-[var(--brand)]" />}
      {title}
    </h3>
    {children}
  </section>
);

function Profile({ me, t }) {
  const [name, setName] = useState(me.name || "");
  const qc = useQueryClient();
  const save = async () => {
    try {
      await api.patch("/auth/profile", { name });
      toast.success(t("saved"));
      qc.invalidateQueries({ queryKey: ["me"] });
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const unlink = async () => {
    try {
      await api.post("/auth/google/unlink");
      qc.invalidateQueries({ queryKey: ["me"] });
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <Box title={t("profile")} testid="account-profile">
      <p className="text-xs text-[#64748B]" data-testid="account-email">
        {me.email}
      </p>
      <div className="flex gap-2">
        <input
          className="inp h-10 rounded-full"
          value={name}
          onChange={(e) => setName(e.target.value)}
          data-testid="account-name-input"
        />
        <button
          onClick={save}
          className="btn h-10 rounded-full bg-[var(--brand)] text-white"
          data-testid="account-save-btn"
        >
          {t("save")}
        </button>
      </div>
      {me.google_linked ? (
        <div className="flex justify-between text-xs">
          <span
            className="text-[#15803D] font-semibold"
            data-testid="google-linked"
          >
            {t("googleLinked")}
          </span>
          <button
            className="underline"
            onClick={unlink}
            data-testid="google-unlink-btn"
          >
            {t("unlinkGoogle")}
          </button>
        </div>
      ) : (
        <div>
          <p className="text-xs text-[#64748B] mb-1">{t("linkGoogle")}</p>
          <GoogleButton mode="link" t={t} />
        </div>
      )}
    </Box>
  );
}

function Prefs({ store, t }) {
  const q = usePrivateQuery({
    queryKey: ["prefs", store.slug],
    storeId: store.id || store.slug,
    compact: store.compact,
    queryFn: () =>
      api.get(`/public/stores/${store.slug}/prefs`).then((r) => r.data),
  });
  const [p, setP] = useState(null);
  useEffect(() => {
    if (q.data !== undefined) setP(q.data || { consent: false, marketing: {} });
  }, [q.data]);
  if (!p) return <div className="skel h-24" />;
  const langs = store.enabled_languages || ["en"];
  const save = async () => {
    try {
      await api.put(`/public/stores/${store.slug}/prefs`, {
        consent: p.consent,
        birthday: p.birthday || null,
        preferred_language: p.preferred_language || null,
        favorite_note: p.favorite_note || "",
        marketing: p.marketing || {},
      });
      toast.success(t("saved"));
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <Box title={t("preferences")} testid="account-prefs">
      <Toggle
        checked={p.consent}
        onChange={(v) => setP({ ...p, consent: v })}
        label={t("consent")}
        desc={t("consentDesc")}
        testid="prefs-consent"
      />
      {p.consent && (
        <>
          <label className="block text-xs text-[#64748B]">
            {t("birthday")}
            <input
              type="date"
              className="inp h-10 mt-1"
              value={p.birthday || ""}
              onChange={(e) => setP({ ...p, birthday: e.target.value })}
              data-testid="prefs-birthday"
            />
          </label>
          <label className="block text-xs text-[#64748B]">
            {t("prefLang")}
            <select
              className="inp h-10 mt-1"
              value={p.preferred_language || ""}
              onChange={(e) =>
                setP({ ...p, preferred_language: e.target.value })
              }
              data-testid="prefs-language"
            >
              <option value="">—</option>
              {langs.map((l) => (
                <option key={l} value={l}>
                  {LANG_LABELS[l]}
                </option>
              ))}
            </select>
          </label>
          <input
            className="inp h-10"
            placeholder={t("favNote")}
            value={p.favorite_note || ""}
            onChange={(e) => setP({ ...p, favorite_note: e.target.value })}
            data-testid="prefs-note"
          />
          <p className="text-xs font-semibold">{t("marketing")}</p>
          <div className="grid grid-cols-2 gap-x-3">
            {[
              ["in_app", "inApp"],
              ["email", "emailCh"],
              ["whatsapp", "whatsappCh"],
              ["sms", "smsCh"],
            ].map(([k, l]) => (
              <Toggle
                key={k}
                checked={p.marketing?.[k]}
                onChange={(v) =>
                  setP({ ...p, marketing: { ...p.marketing, [k]: v } })
                }
                label={t(l)}
                testid={`prefs-mkt-${k}`}
              />
            ))}
          </div>
        </>
      )}
      <div className="flex gap-2">
        <button
          onClick={save}
          className="btn h-10 rounded-full bg-[var(--brand)] text-white"
          data-testid="prefs-save-btn"
        >
          {t("save")}
        </button>

      </div>
    </Box>
  );
}

function Favorites({ store, t, go }) {
  const q = usePrivateQuery({
    queryKey: ["favs", store.slug],
    storeId: store.id || store.slug,
    compact: store.compact,
    queryFn: () =>
      api.get(`/public/stores/${store.slug}/favorites`).then((r) => r.data),
  });
  const favs = q.data?.favorites || [];
  const mk = async () => {
    try {
      const { data } = await api.post(
        `/public/stores/${store.slug}/collections`,
        {
          name: `${t("favorites")} ${new Date().toLocaleDateString()}`,
          item_ids: favs.filter((f) => f.kind === "item").map((f) => f.ref_id),
          public: true,
        },
      );
      q.refetch();
      shareLink(`${window.location.origin}/c/${data.share_id}`, data.name, t);
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <Box title={t("favorites")} icon={Heart} testid="account-favorites">
      {favs.length === 0 ? (
        <p className="text-xs text-[#64748B]">{t("menuEmpty")}</p>
      ) : (
        favs.map((f) => (
          <button
            key={f.id}
            onClick={() => go("item", f.ref_id)}
            className="block text-sm text-left w-full py-1.5 border-b border-[#EEF2F8] last:border-0"
            data-testid={`fav-${f.ref_id}`}
          >
            {f.label || f.ref_id}
          </button>
        ))
      )}
      {favs.length > 0 && (
        <button
          onClick={mk}
          className="btn-outline btn-sm rounded-full"
          data-testid="make-collection-btn"
        >
          <Share2 /> {t("newCollection")}
        </button>
      )}
      {q.data?.collections?.map((c) => (
        <div key={c.id} className="flex justify-between text-xs">
          <span>
            {c.name} ({c.item_ids.length})
          </span>
          <button
            className="underline"
            onClick={() =>
              shareLink(`${window.location.origin}/c/${c.share_id}`, c.name, t)
            }
          >
            {t("share")}
          </button>
        </div>
      ))}
    </Box>
  );
}

function Notifications({ t }) {
  const q = usePrivateQuery({
    queryKey: ["notifs"],
    queryFn: () => api.get("/public/notifications").then((r) => r.data),
  });
  useEffect(() => {
    if (q.data?.some((n) => !n.read))
      api.post("/public/notifications/read").catch(() => {});
  }, [q.data]);
  return (
    <Box title={t("notifications")} icon={Bell} testid="account-notifications">
      {!q.data?.length ? (
        <p className="text-xs text-[#64748B]">{t("noNotifications")}</p>
      ) : (
        q.data.map((n) => (
          <div
            key={n.id}
            className="text-sm border-b border-[#EEF2F8] last:border-0 pb-2"
          >
            <p className="font-semibold">
              {n.title}
              {!n.read && (
                <span className="ml-2 inline-block h-2 w-2 rounded-full bg-[var(--brand)]" />
              )}
            </p>
            <p className="text-xs text-[#64748B]">{n.body}</p>
            <p className="text-[10px] text-[#94A3B8]">
              {fmtDateTime(n.created_at)}
            </p>
          </div>
        ))
      )}
    </Box>
  );
}

function MyFeedback({ store, t }) {
  const q = usePrivateQuery({
    queryKey: ["my-fb", store.slug],
    storeId: store.id || store.slug,
    compact: store.compact,
    queryFn: () =>
      api.get(`/public/stores/${store.slug}/feedback/mine`).then((r) => r.data),
  });
  if (!q.data?.length) return null;
  return (
    <Box
      title={t("myFeedback")}
      icon={MessageSquareHeart}
      testid="account-feedback"
    >
      {q.data.map((tk) => (
        <Ticket key={tk.id} ticket={tk} t={t} onChange={() => q.refetch()} />
      ))}
    </Box>
  );
}

export default function AccountView({ store, t, go, preview }) {
  const me = useMe(!preview);
  const qc = useQueryClient();
  const [signingOut, setSigningOut] = useState(false);
  const f = store.features || {};
  if (preview)
    return (
      <section className="px-4">
        <div className="card p-6 text-center text-sm text-[#64748B]">
          {t("signInToContinue")}
        </div>
      </section>
    );
  if (me.isLoading) return <div className="mx-4 skel h-40" />;
  if (!me.data)
    return (
      <section className="px-4 space-y-3" data-testid="account-signin">
        <p className="text-sm text-[#475569]">{t("signInToContinue")}</p>
        <AuthForm t={t} />
      </section>
    );
  const logout = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try { await signOutCustomer(qc); }
    catch (error) { toast.error(errMsg(error)); }
    finally { setSigningOut(false); }
  };
  const assistance = async () => {
    const message = window.prompt("Describe your account assistance, closure or privacy request:");
    if (!message || message.trim().length < 3) return;
    try { await api.post("/auth/account-assistance", { message, kind: "assistance" }); toast.success("Your request has been sent to support."); }
    catch (e) { toast.error(errMsg(e)); }
  };
  return (
    <section key={me.data.id} className="px-4 space-y-4" data-testid="account-section">
      <Profile me={me.data} t={t} />
      {me.data.role === "customer" && <ServiceHistory />}
      {me.data.role === "customer" && <Prefs store={store} t={t} />}
      {f.favorites && <Favorites store={store} t={t} go={go} />}
      {f.notifications !== false && <Notifications t={t} />}
      {f.feedback && <MyFeedback store={store} t={t} />}
      {f.bookings && (
        <button
          onClick={() => go("book")}
          className="btn-outline h-11 w-full rounded-full"
          data-testid="account-bookings-btn"
        >
          <CalendarCheck /> {t("myBookings")}
        </button>
      )}
      {me.data.role === "customer" && <Passport t={t} />}
      <button
        onClick={logout}
        disabled={signingOut}
        aria-busy={signingOut}
        className="btn h-11 w-full rounded-full bg-[#0F172A] text-white"
        data-testid="customer-logout-btn"
      >
        <LogOut /> {t(signingOut ? "pleaseWait" : "signOut")}
      </button>
      {me.data.role === "customer" && (
        <button
          onClick={assistance}
          className="block mx-auto text-xs text-[#B91C1C] underline"
          data-testid="account-assistance-btn"
        >
          Contact Support for Account Assistance
        </button>
      )}
      <p className="sr-only">{storeUrl(store.slug)}</p>
    </section>
  );
}
