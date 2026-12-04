import { useFeaturePages, pageItems } from "./featureQueries";
import { usePrivateQuery } from "@/storefront/hooks";
import { useQueryClient } from "@tanstack/react-query";
import {
  Sparkles,
  Ticket,
  Cake,
  Award,
  Store as StoreIcon,
} from "lucide-react";
import { toast } from "sonner";
import { api, errMsg, fmtDate } from "@/lib/api";
import { tr } from "@/storefront/i18n";
import { StampSection, AuthForm } from "@/storefront/StampSection";
import { useMe } from "@/storefront/hooks";

function Points({ store, t }) {
  const qc = useQueryClient();
  const q = usePrivateQuery({
    queryKey: ["loyalty-me", store.slug],
    storeId: store.id || store.slug,
    compact: store.compact,
    queryFn: () =>
      api.get(`/public/stores/${store.slug}/loyalty/me`).then((r) => r.data),
  });
  const a = q.data?.account;
  const prefs = usePrivateQuery({
    queryKey: ["prefs", store.slug],
    storeId: store.id || store.slug,
    compact: store.compact,
    queryFn: () =>
      api.get(`/public/stores/${store.slug}/prefs`).then((r) => r.data),
  });
  const isBday =
    (prefs.data?.birthday || "").slice(5, 7) ===
    String(new Date().getMonth() + 1).padStart(2, "0");
  const bday = async () => {
    try {
      const { data } = await api.post(
        `/public/stores/${store.slug}/loyalty/birthday`,
      );
      toast.success(`+${data.points_added}`);
      qc.invalidateQueries({ queryKey: ["loyalty-me", store.slug] });
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <div
      className="rounded-[22px] p-5 text-white"
      style={{
        background: "linear-gradient(135deg, var(--brand2), var(--brand))",
      }}
      data-testid="points-card"
    >
      <div className="flex items-center justify-between">
        <p className="text-xs uppercase tracking-wider text-white/70">
          {t("points")}
        </p>
        {a?.tier && (
          <span className="badge bg-white/20 text-white">
            <Award size={12} /> {a.tier}
          </span>
        )}
      </div>
      <p
        className="text-4xl font-extrabold mt-1 tabular-nums"
        data-testid="points-balance"
      >
        {a?.points ?? 0}
      </p>
      <p className="text-xs text-white/75 mt-1">
        {t("visits")}: {a?.visits ?? 0}
      </p>
      {store.loyalty_config?.birthday_points > 0 && isBday && (
        <button
          onClick={bday}
          className="mt-3 btn h-9 rounded-full bg-white/15 text-white text-xs"
          data-testid="birthday-claim-btn"
        >
          <Cake size={14} /> {t("birthdayBonus")}
        </button>
      )}
      {q.data?.offer_codes
        ?.filter((c) => c.status === "issued")
        .map((c) => (
          <div
            key={c.id}
            className="mt-3 bg-white text-[#0F172A] rounded-[14px] p-3 flex items-center justify-between"
            data-testid={`offer-code-${c.code}`}
          >
            <span className="text-xs">
              {c.title}
              <br />
              <span className="text-[#64748B]">
                {t("validUntil")} {fmtDate(c.expires_at)}
              </span>
            </span>
            <span className="font-mono font-extrabold text-lg tracking-widest">
              {c.code}
            </span>
          </div>
        ))}
    </div>
  );
}

function Offers(props) {
  const query = useFeaturePages(props.store, "offers");
  const store = props.store.compact ? { ...props.store, offers: pageItems(query) } : props.store;
  return <>{query.isPending && props.store.compact ? <div className="skel h-24" /> : <OfferCards {...props} store={store} />}
    {query.isError && <button className="btn-outline" onClick={() => query.refetch()}>Retry loading offers</button>}
    {query.hasNextPage && <button className="btn-outline" onClick={() => query.fetchNextPage()}>Load more offers</button>}</>;
}

function OfferCards({ store, t, lang, me }) {
  const qc = useQueryClient();
  const claim = async (o) => {
    if (!me) return toast(t("signInToContinue"));
    try {
      const { data } = await api.post(
        `/public/stores/${store.slug}/offers/${o.id}/claim`,
      );
      toast.success(`${t("showStaff")}: ${data.code}${data.points_awarded ? ` / ${data.points_awarded} points credited` : ""}`);
      qc.invalidateQueries({ queryKey: ["loyalty-me", store.slug] });
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  if (!store.offers?.length)
    return (
      <p className="text-sm text-[#64748B] px-1" data-testid="no-offers">
        {t("noOffers")}
      </p>
    );
  return (
    <div className="space-y-3" data-testid="offers-list">
      {store.offers.map((o) => (
        <div
          key={o.id}
          className="card rounded-[20px] overflow-hidden flex"
          data-testid={`offer-${o.id}`}
        >
          {o.image_url ? (
            <img src={o.image_url} alt="" className="w-24 object-cover" />
          ) : (
            <div className="w-24 grid place-items-center bg-[color-mix(in_srgb,var(--brand)_12%,white)] text-[var(--brand)]">
              <Sparkles />
            </div>
          )}
          <div className="p-3 flex-1 min-w-0">
            <p className="font-bold text-sm">{tr(o, "title", lang)}</p>
            <p className="text-xs text-[#64748B] line-clamp-2">
              {tr(o, "description", lang)}
            </p>
            {o.points_on_claim > 0 && <p className="mt-1 text-xs font-semibold text-[var(--brand)]">Earn {o.points_on_claim} points when claimed</p>}
            {o.ends_at && (
              <p className="text-[11px] text-[#94A3B8] mt-1">
                {t("validUntil")} {fmtDate(o.ends_at)}
              </p>
            )}
            {o.terms && (
              <p className="text-[10px] text-[#94A3B8] mt-0.5 line-clamp-2">
                {o.terms}
              </p>
            )}
            <button
              onClick={() => claim(o)}
              className="btn btn-sm h-8 mt-2 rounded-full bg-[var(--brand)] text-white"
              data-testid={`offer-claim-${o.id}`}
            >
              <Ticket size={14} /> {t("claimOffer")}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function Passport({ t }) {
  const q = usePrivateQuery({
    queryKey: ["passport"],
    queryFn: () => api.get("/public/passport").then((r) => r.data),
  });
  return (
    <section className="space-y-2" data-testid="return-passport">
      <h3 className="font-extrabold">{t("passport")}</h3>
      <p className="text-xs text-[#64748B]">{t("passportDesc")}</p>
      {(q.data || []).map((p) => (
        <a
          key={p.store.id}
          href={`/s/${p.store.slug}/rewards`}
          className="card rounded-[18px] p-3 flex items-center gap-3"
          data-testid={`passport-store-${p.store.slug}`}
        >
          {p.store.logo_url ? (
            <img
              src={p.store.logo_url}
              alt=""
              className="h-10 w-10 rounded-[10px] object-cover"
            />
          ) : (
            <StoreIcon className="text-[#94A3B8]" />
          )}
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-bold truncate">
              {p.store.name}
            </span>
            <span className="block text-[11px] text-[#64748B]">
              {p.card ? `${p.card.stamps}/${p.card.target} ${t("stamps")}` : ""}
              {p.account
                ? ` · ${p.account.points} ${t("points")}${p.account.tier ? ` · ${p.account.tier}` : ""}`
                : ""}
              {p.active_codes.length
                ? ` · ${p.active_codes.length} ${t("offers")}`
                : ""}
            </span>
          </span>
        </a>
      ))}
    </section>
  );
}

export default function RewardsView({ store, t, lang, preview }) {
  const f = store.features || {};
  const me = useMe(!preview);
  const customer = me.data?.role === "customer";
  return (
    <section className="px-4 space-y-5" data-testid="rewards-section">
      {(f.points || f.offers) &&
        !preview &&
        (customer ? (
          <Points store={store} t={t} />
        ) : (
          !me.data && !me.isLoading && !f.stamp_cards && <AuthForm t={t} />
        ))}
      {f.stamp_cards && f.customer_auth && (
        <StampSection store={store} preview={preview} t={t} />
      )}
      {f.offers && (
        <div className="space-y-2">
          <h3 className="font-extrabold">{t("offers")}</h3>
          <Offers store={store} t={t} lang={lang} me={me.data} />
        </div>
      )}
      {customer && <Passport t={t} />}
    </section>
  );
}
