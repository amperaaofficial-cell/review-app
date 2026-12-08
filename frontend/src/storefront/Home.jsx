import {
  Gift,
  Star,
  CalendarCheck,
  Phone,
  MessageCircle,
  MessageSquareHeart,
  ChevronRight,
  Sparkles,
  MapPin,
} from "lucide-react";
import { Dialog, DialogTrigger, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { CatalogServiceAction } from "@/storefront/Hospitality";
import { tr } from "@/storefront/i18n";
import { getRecent, money } from "@/storefront/hooks";

import { primaryAction } from "@/storefront/primaryAction";
import { imageDelivery } from "./imageDelivery";

const coverOf = (it) => it.images?.[0]?.url || it.image_url;

function SectionTitle({ children, action, onAction, testid }) {
  return (
    <div className="flex items-end justify-between px-4 mb-2.5">
      <h2 className="text-[15px] font-extrabold tracking-tight">{children}</h2>
      {action && (
        <button
          onClick={onAction}
          className="text-xs font-semibold text-[var(--brand)] flex items-center"
          data-testid={testid}
        >
          {action}
          <ChevronRight size={14} />
        </button>
      )}
    </div>
  );
}

export function ItemCard({ it, store, lang, t, go, wide }) {
  const img = coverOf(it);
  return <article className={`min-w-0 overflow-hidden rounded-[18px] bg-white border border-[#E6ECF5] shadow-[0_4px_18px_rgba(15,23,42,.05)] ${wide ? "w-[168px] shrink-0 snap-start" : ""}`}>
    <button onClick={() => go("item", it.id)} data-testid={`item-card-${it.id}`} className="block w-full min-w-0 text-left">
      <div className="aspect-[4/3] bg-[#EEF2F8] relative overflow-hidden">
        {img && <img {...imageDelivery(it.images?.[0], img)} alt={tr(it, "name", lang)} loading="lazy" decoding="async" className="h-full w-full object-cover" />}
        {(it.bestseller || it.featured) && <span className="absolute top-2 left-2 badge bg-white/90 text-[#0F172A]">{it.bestseller ? t("bestseller") : t("featured")}</span>}
      </div>
      <div className="px-3 pt-3"><p className="text-sm font-bold line-clamp-1">{tr(it, "name", lang)}</p><p className="text-[11px] text-[#64748B] line-clamp-1 mt-0.5">{tr(it, "short_description", lang) || tr(it, "description", lang)}</p></div>
    </button>
    <div className="flex min-w-0 items-center justify-between gap-1 px-3 pt-2 pb-3">
      <div className="min-w-max flex-1 whitespace-nowrap"><p className="text-sm font-extrabold text-[var(--brand)]">{money(store, it.discount_price ?? it.price)}</p>
        {it.discount_price != null && <s className="block text-[10px] text-[#94A3B8]">{money(store, it.price)}</s>}
        {it.service_kind === "room" && <p className="text-[10px] text-[#64748B] mt-0.5">per night</p>}
      </div>
      <CatalogServiceAction key={it.id} item={it} store={store} go={go} />
    </div>
  </article>;
}

function Rail({ items, ...p }) {
  return (
    <div className="mx-4 flex gap-3 overflow-x-auto no-scrollbar snap-x pb-1">
      {items.map((it) => (
        <ItemCard key={it.id} it={it} wide {...p} />
      ))}
    </div>
  );
}

function Hero({ store, t, go, preview }) {
  const action = primaryAction(store, t("bookTitle"));
  const ActionIcon = action.action === "call" ? Phone : action.action === "message" ? MessageCircle : CalendarCheck;
  const openAction = () => { if (action.href) { if (!preview) window.location.assign(action.href); } else go("book"); };
  return (
    <section className="px-4" data-testid="home-hero">
      <div
        className="relative rounded-[24px] overflow-hidden min-h-[190px] flex items-end text-white"
        style={{
          background: "linear-gradient(135deg, var(--brand), var(--brand2))",
        }}
      >
        {store.cover_url && (
          <img
            src={store.cover_url}
            alt=""
            fetchPriority="high"
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/25 to-transparent" />
        <div className="relative p-5">
          {store.industry && (
            <span className="badge bg-white/20 text-white backdrop-blur">
              {store.industry.replace(/-/g, " ")}
            </span>
          )}
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight mt-2">
            {store.name}
          </h1>
          {store.welcome_message && (
            <p className="text-sm text-white/85 mt-1 max-w-md">
              {store.welcome_message}
            </p>
          )}
          {action.enabled && (
            <button onClick={openAction} className="appointment-highlight mt-3 mr-2 btn h-10 bg-[var(--brand)] text-white rounded-full px-4" data-testid="hero-booking-btn">
              <ActionIcon /> {action.label}
            </button>
          )}
          {store.features?.reviews && (
            <button
              onClick={() => go("review")}
              className="mt-3 btn h-10 bg-white text-[#0F172A] rounded-full px-4"
              data-testid="hero-review-btn"
            >
              <Star className="fill-[#F59E0B] text-[#F59E0B]" />{" "}
              {t("writeReview")}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function Cta({ icon: Icon, title, desc, onClick, testid, highlighted = false }) {
  return (
    <button
      onClick={onClick}
      data-testid={testid}
      className={`mx-4 w-[calc(100%-2rem)] flex items-center gap-3 p-4 rounded-[18px] border text-left transition-colors ${highlighted ? "appointment-highlight bg-[var(--brand)] text-white border-[var(--brand)] shadow-md" : "bg-white border-[#E6ECF5] hover:border-[var(--brand)]"}`}
    >
      <span className="h-11 w-11 rounded-[14px] grid place-items-center bg-[color-mix(in_srgb,var(--brand)_12%,white)] text-[var(--brand)] shrink-0">
        <Icon size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold">{title}</span>
        {desc && (
          <span className={`block text-xs line-clamp-2 ${highlighted ? "text-white/90" : "text-[#64748B]"}`}>
            {desc}
          </span>
        )}
      </span>
      <ChevronRight size={18} className={highlighted ? "text-white" : "text-[#94A3B8]"} />
    </button>
  );
}

export function HomeView(ctx) {
  const { store, t, lang, go } = ctx;
  const f = store.features || {};
  const action = primaryAction(store, t("bookTitle"));
  const ActionIcon = action.action === "call" ? Phone : action.action === "message" ? MessageCircle : CalendarCheck;
  const openAction = () => { if (action.href) { if (!ctx.preview) window.location.assign(action.href); } else go("book"); };
  const items = store.menu?.items || [];
  const featured = items.filter((i) => i.featured || i.bestseller);
  const recent = getRecent(store.slug)
    .map((id) => items.find((i) => i.id === id))
    .filter(Boolean);
  const configured = store.home_sections || [];
  const sections = ["booking", "review_cta"].map(key => configured.find(section => section.key === key) || { key, visible: true })
    .concat(configured.filter(section => !["booking", "review_cta"].includes(section.key)));
  if (store.gallery?.length && !sections.some((section) => section.key === "gallery")) {
    const info = sections.findIndex((section) => section.key === "info");
    sections.splice(info < 0 ? sections.length : info, 0, { key: "gallery", visible: true });
  }
  const render = {
    offers: () =>
      f.offers &&
      store.offers?.length > 0 && (
        <section key="offers" data-testid="home-offers">
          <SectionTitle
            action={t("viewAll")}
            onAction={() => go("rewards")}
            testid="home-offers-all"
          >
            {t("offers")}
          </SectionTitle>
          <div className="mx-4 flex gap-3 overflow-x-auto no-scrollbar snap-x">
            {store.offers.map((o) => (
              <button
                key={o.id}
                onClick={() => go("rewards")}
                className="snap-start shrink-0 w-[240px] text-left p-4 rounded-[18px] text-white"
                style={{
                  background:
                    "linear-gradient(135deg, var(--brand), var(--brand2))",
                }}
                data-testid={`home-offer-${o.id}`}
              >
                <Sparkles size={18} />
                <p className="font-extrabold mt-2">{tr(o, "title", lang)}</p>
                <p className="text-xs text-white/80 line-clamp-2 mt-1">
                  {tr(o, "description", lang)}
                </p>
              </button>
            ))}
          </div>
        </section>
      ),
    featured: () =>
      f.menu_catalog &&
      featured.length > 0 && (
        <section key="featured">
          <SectionTitle
            action={t("viewAll")}
            onAction={() => go("explore")}
            testid="home-featured-all"
          >
            {t("featured")}
          </SectionTitle>
          <Rail items={featured} {...ctx} />
        </section>
      ),
    catalogs: () =>
      f.menu_catalog &&
      store.catalogs?.length > 0 && (
        <section
          key="catalogs"
          className="space-y-2.5"
          data-testid="home-catalogs"
        >
          <SectionTitle>{store.catalog_label || t("explore")}</SectionTitle>
          <div className="grid grid-cols-2 gap-3 px-4">
            {store.catalogs.map((c) => {
              const cover = items.find(
                (i) => i.catalog_id === c.id && coverOf(i),
              );
              return (
                <button
                  key={c.id}
                  onClick={() => go("explore", c.id)}
                  className="relative h-28 rounded-[18px] overflow-hidden text-left bg-[#0F172A]"
                  data-testid={`home-catalog-${c.id}`}
                >
                  {cover && (
                    <img
                      src={coverOf(cover)}
                      alt=""
                      loading="lazy"
                      className="absolute inset-0 h-full w-full object-cover opacity-70"
                    />
                  )}
                  <span className="absolute inset-x-0 bottom-0 p-3 text-white font-bold text-sm bg-gradient-to-t from-black/70">
                    {tr(c, "name", lang)}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ),
    review_cta: () =>
      f.reviews && (
        <Cta
          key="review"
          icon={Star}
          title={t("writeReview")}
          desc={t("tapStar")}
          onClick={() => go("review")}
          testid="home-review-cta"
        />
      ),
    loyalty: () =>
      (f.stamp_cards || f.points) && (
        <Cta
          key="loyalty"
          icon={Gift}
          title={t("loyaltyProgram")}
          desc={store.stamp_program?.reward_description}
          onClick={() => go("rewards")}
          testid="home-loyalty-cta"
        />
      ),
    booking: () =>
      action.enabled && (
        <Cta
          key="booking"
          icon={ActionIcon}
          title={action.label}
          onClick={openAction}
          highlighted
          testid="home-booking-cta"
        />
      ),
    gallery: () =>
      store.gallery?.length > 0 && (
        <section key="gallery">
          <div className="mx-4 flex gap-2 overflow-x-auto no-scrollbar snap-x">
            {store.gallery.map((g, i) => (
              <Dialog key={i}>
                <DialogTrigger asChild>
                  <button type="button" aria-label={`View ${store.name} photo ${i + 1}`}
                    data-testid={`gallery-photo-${i}`} className="h-36 w-56 rounded-[16px] overflow-hidden snap-start shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]">
                    <img src={g} alt={`${store.name} photo ${i + 1}`} loading="lazy" className="h-full w-full object-cover" />
                  </button>
                </DialogTrigger>
                <DialogContent className="w-[calc(100%-2rem)] max-w-4xl p-3 pt-10" aria-describedby={undefined} data-testid="gallery-viewer">
                  <DialogTitle className="sr-only">{store.name} photo {i + 1}</DialogTitle>
                  <img src={g} alt={`${store.name} photo ${i + 1}`} className="max-h-[75vh] w-full object-contain" />
                </DialogContent>
              </Dialog>
            ))}
          </div>
        </section>
      ),
    info: () =>
      store.address && (
        <Cta
          key="info"
          icon={MapPin}
          title={t("storeInfo")}
          desc={store.address}
          onClick={() => go("info")}
          testid="home-info-cta"
        />
      ),
  };
  return (
    <div className="space-y-6 stagger">
      <Hero {...ctx} />
      {sections
        .filter((s) => s.visible !== false)
        .map((s) => render[s.key]?.())}
      {f.feedback && (
        <Cta
          icon={MessageSquareHeart}
          title={t("feedbackTitle")}
          desc={t("feedbackDesc")}
          onClick={() => go("feedback")}
          testid="home-feedback-cta"
        />
      )}
      {recent.length > 0 && (
        <section>
          <SectionTitle>{t("recent")}</SectionTitle>
          <Rail items={recent} {...ctx} />
        </section>
      )}
    </div>
  );
}
