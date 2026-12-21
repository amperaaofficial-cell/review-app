import { useState, useEffect, useLayoutEffect, useCallback, useMemo, lazy, Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Home,
  Compass,
  Star,
  Gift,
  UserRound,
  Info,
  Share2,
  QrCode,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { get } from "@/lib/api";
import { InfoSection, Hero, SocialIcons } from "@/storefront/parts";
import { useReviewLanguage } from "@/storefront/useReviewLanguage";
import { LangPill, makeT } from "@/storefront/i18n";
import { HomeView } from "@/storefront/Home";
import { shareLink, storeUrl } from "@/storefront/hooks";
import { ServiceProvider, ServiceBar } from "@/storefront/Hospitality";

const ReviewFlow = lazy(() => import("@/storefront/ReviewFlow").then(module => ({ default: module.ReviewFlow })));
const ExploreView = lazy(() => import("@/storefront/Explore").then(module => ({ default: module.ExploreView })));
const ItemView = lazy(() => import("@/storefront/Explore").then(module => ({ default: module.ItemView })));
const RewardsView = lazy(() => import("@/storefront/Rewards"));
const AccountView = lazy(() => import("@/storefront/AccountView"));
const FeedbackView = lazy(() =>
  import("@/storefront/Feedback").then((m) => ({ default: m.FeedbackView })),
);
const BookingView = lazy(() =>
  import("@/storefront/Feedback").then((m) => ({ default: m.BookingView })),
);

function Attribution({ store }) {
  if (store.show_amperaa_branding === false) return null;
  return (
    <a
      href="https://amperaa.com"
      target="_blank"
      rel="noopener noreferrer"
      data-testid="amperaa-attribution"
      className="block text-center text-[11px] text-[#64748B] no-underline py-5"
    >
      Powered by Amperaa Technology and Brand Solutions
    </a>
  );
}

function PaymentButton({ store, preview }) {
  const [open, setOpen] = useState(false);
  const [failedUrl, setFailedUrl] = useState(null);
  const qr = useQuery({
    queryKey: ["store-payment-qr", store.slug],
    queryFn: ({ signal }) => get(`/public/stores/${store.slug}/payment-qr`, undefined, signal),
    enabled: open && !preview,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const url = preview ? store.payment_qr_url : qr.data?.url;
  const onOpenChange = (nextOpen) => {
    if (nextOpen) setFailedUrl(null);
    setOpen(nextOpen);
  };

  return (
    <div className="px-4">
      <Dialog onOpenChange={onOpenChange}>
        <DialogTrigger asChild>
          <button type="button" className="btn w-full rounded-[16px] bg-[var(--brand)] py-3 text-white"
            data-testid="store-payment-button">
            <QrCode aria-hidden="true" /> Payment
          </button>
        </DialogTrigger>
        <DialogContent className="w-[calc(100%-2rem)] max-w-sm max-h-[90vh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>Pay {store.name}</DialogTitle>
            <DialogDescription>Scan the QR code with your payment app and check the recipient before paying.</DialogDescription>
          </DialogHeader>
          {!preview && qr.isFetching ? (
            <p role="status" className="text-sm">Loading payment QR…</p>
          ) : url && url !== failedUrl && !qr.isError ? (
            <img src={url} alt={`Payment QR code for ${store.name}`}
              referrerPolicy="no-referrer" onError={() => setFailedUrl(url)}
              className="mx-auto max-h-[55vh] w-full max-w-[280px] object-contain bg-white" />
          ) : (
            <p role="status" className="text-sm">The payment QR is currently unavailable.</p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// Interface text and all non-review content are permanently English.
const t = makeT("en");

const ALIAS = {
  menu: "explore",
  catalog: "explore",
  loyalty: "rewards",
  offers: "rewards",
  contact: "info",
  item: "item",
};

export function parsePath(path = "") {
  const [a = "", b] = path.split("/").filter(Boolean);
  const known = [
    "home",
    "explore",
    "item",
    "review",
    "rewards",
    "account",
    "feedback",
    "book",
    "info",
  ];
  let view =
    a === "item"
      ? "item"
      : a === "catalog"
        ? "explore"
        : ALIAS[a] || a || "home";
  if (!known.includes(view)) view = "home";
  return { view, id: b || null };
}

export function navFor(store, t) {
  const f = store.features || {};
  const tabs = [
    { key: "home", label: t("home"), icon: Home },
    f.menu_catalog && {
      key: "explore",
      label: store.catalog_label || t("explore"),
      icon: Compass,
    },
    f.reviews && { key: "review", label: t("review"), icon: Star },
    (f.stamp_cards || f.points || f.offers) && {
      key: "rewards",
      label: t("rewards"),
      icon: Gift,
    },
    (f.customer_auth || f.ordering || f.room_bookings) && { key: "account", label: t("account"), icon: UserRound },
  ].filter(Boolean);
  const reviewIndex = tabs.findIndex(tab => tab.key === "review");
  if (reviewIndex !== -1) {
    const [review] = tabs.splice(reviewIndex, 1);
    tabs.splice(tabs.length === 4 ? 2 : 1, 0, review);
  }
  return tabs;
}

function Header({ store, t, go, track }) {
  return (
    <header
      className="sticky top-0 z-30 glass border-b border-white/60"
      data-testid="store-header"
    >
      <div className="max-w-3xl mx-auto px-4 h-16 flex items-center gap-3">
        <button
          onClick={() => go("home")}
          className="h-10 w-10 rounded-[10px] overflow-hidden bg-white shadow-sm shrink-0 grid place-items-center"
          aria-label="Home"
          data-testid="header-logo"
        >
          {store.logo_url ? (
            <img
              src={store.logo_url}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="font-extrabold text-[var(--brand)]">
              {(store.name || "?")[0]}
            </span>
          )}
        </button>
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <p
            className="font-extrabold tracking-tight text-[#0F172A] truncate text-[15px]"
            data-testid="store-name"
          >
            {store.name || "Business name"}
          </p>
          {store.features?.reviews && (
            <button
              onClick={() => go("review")}
              aria-label={t("writeReview")}
              data-testid="header-review-btn"
              className="h-7 w-7 shrink-0 grid place-items-center rounded-full bg-[color-mix(in_srgb,var(--brand)_12%,white)] text-[var(--brand)] hover:scale-110 transition-transform"
            >
              <Star size={13} className="fill-current" />
            </button>
          )}
        </div>
        <button
          onClick={() => shareLink(storeUrl(store.slug), store.name, t, track)}
          aria-label={t("share")}
          data-testid="header-share-btn"
          className="h-9 w-9 grid place-items-center rounded-full hover:bg-white/80 text-[#334155]"
        >
          <Share2 size={17} />
        </button>
        {!store.information_home && <button
          onClick={() => go("info")}
          aria-label={t("storeInfo")}
          data-testid="header-info-btn"
          className="h-9 w-9 grid place-items-center rounded-full hover:bg-white/80 text-[#334155]"
        >
          <Info size={18} />
        </button>}
        {(store.features?.customer_auth || store.features?.ordering || store.features?.room_bookings) && (
          <button
            onClick={() => go("account")}
            aria-label={t("account")}
            data-testid="header-profile-btn"
            className="h-9 w-9 grid place-items-center rounded-full bg-[#0F172A] text-white"
          >
            <UserRound size={16} />
          </button>
        )}
      </div>
    </header>
  );
}

function BottomNav({ items, view, go, preview }) {
  if (items.length < 2) return null;
  return (
    <nav
      className={`${preview ? "sticky" : "fixed sm:sticky"} bottom-0 inset-x-0 z-30 pb-[env(safe-area-inset-bottom)] px-3 sm:px-0`}
      data-testid="store-bottom-nav"
    >
      <div className="max-w-md mx-auto mb-3 sm:mb-4 glass border border-white/70 rounded-full shadow-[0_10px_30px_rgba(15,23,42,.14)] flex p-1">
        {items.map((it) => {
          const on =
            view === it.key || (it.key === "explore" && view === "item");
          return (
            <button
              key={it.key}
              onClick={() => go(it.key)}
              data-testid={`store-tab-${it.key}`}
              aria-current={on}
              className={`flex-1 h-12 rounded-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors duration-200 ${on ? "bg-[var(--brand)] text-white" : "text-[#64748B]"}`}
            >
              <it.icon size={18} strokeWidth={on ? 2.4 : 1.8} />
              <span className="truncate max-w-[72px]">{it.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

// Shared by the live customer page and the admin live preview.
export function StoreView({
  store,
  preview = false,
  track,
  path = "",
  onPath,
  qrCode,
}) {
  const { langs, reviewLang, setReviewLang } = useReviewLanguage(store);
  const [loc, setLoc] = useState(() => parsePath(path));
  useEffect(() => {
    setLoc(parsePath(path));
  }, [path]);
  useLayoutEffect(() => {
    if (!preview) window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [loc.view, loc.id, preview]);
  const go = useCallback((view, id = null) => {
    const next = { view, id };
    setLoc(next);
    if (!preview) {
      onPath?.(
        view === "home"
          ? ""
          : view === "item"
            ? `item/${id}`
            : view === "explore" && id
              ? `catalog/${id}`
              : view,
      );
    }
  }, [onPath, preview]);
  const nav = useMemo(() => navFor(store, t), [store]);
  const ctx = { store, t, lang: "en", preview, track, go };
  const style = {
    "--brand": store.primary_color || "#2563EB",
    "--brand2": store.secondary_color || "#0F172A",
  };
  const v = loc.view;
  const fallback = <div className="mx-4 skel h-40" />;
  return (
    <ServiceProvider
      key={store.slug}
      store={store}
      preview={preview}
      qrCode={qrCode}
    >
      <div
        style={style}
        className="min-h-full bg-[#F4F7FB] text-[#0F172A]"
        lang="en"
        data-testid="store-view"
      >
        {v === "review" ? (
          <div className="max-w-3xl mx-auto">
            <Hero
              store={store}
              t={t}
              onInfo={store.information_home ? undefined : () => go("info")}
              onReview={() => go("review")}
              langPill={
                <LangPill
                  langs={langs}
                  lang={reviewLang}
                  setLang={setReviewLang}
                />
              }
            />
            {store.features?.social_links && store.social_links?.length > 0 && (
              <div className="px-4 mt-3">
                <SocialIcons links={store.social_links} onOpen={track} />
              </div>
            )}
          </div>
        ) : (
          <Header store={store} t={t} go={go} track={track} />
        )}
        <main
          key={`${v}-${loc.id}`}
          className="max-w-3xl mx-auto pt-4 pb-28 sm:pb-6 space-y-5 page-in"
          data-testid={`store-view-${v}`}
        >
          {!["review", "rewards", "account"].includes(v) && !(v === "home" && store.information_home) && <ServiceBar
            showOrdering={
              v !== "book" &&
              !(v === "item" && store.menu?.items?.find((item) => item.id === loc.id)?.service_kind === "room")
            }
          />}
          {(v === "home" || v === "review") && store.features?.payment_qr === true && store.payment_qr_url &&
            <PaymentButton store={store} preview={preview} />}
          <Suspense fallback={fallback}>
            {v === "home" && (store.information_home ? <InfoSection store={store} track={track} t={t} /> : <HomeView {...ctx} />)}
            {v === "explore" && <ExploreView {...ctx} catalogId={loc.id} />}
            {v === "item" && <ItemView {...ctx} itemId={loc.id} />}
            {v === "review" && <ReviewFlow {...ctx} lang={reviewLang} />}
            {v === "rewards" && <RewardsView {...ctx} />}
            {v === "account" && <AccountView {...ctx} />}
            {v === "feedback" && <FeedbackView {...ctx} />}
            {v === "book" && <BookingView {...ctx} />}
            {v === "info" && <InfoSection store={store} track={track} t={t} />}
          </Suspense>
          <Attribution store={store} />
        </main>
        <BottomNav items={nav} view={v} go={go} preview={preview} />
      </div>
    </ServiceProvider>
  );
}
