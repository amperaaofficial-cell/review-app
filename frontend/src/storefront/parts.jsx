import whatsAppLogo from "@/assets/whatsapp.svg";
import {
  Instagram,
  Facebook,
  Youtube,
  Linkedin,
  Twitter,
  Globe,
  MapPin,
  Phone,
  Mail,
  Clock,
  Navigation,
  Star,
  BookOpen,
  Stamp,
  Info,
} from "lucide-react";

import { money } from "@/storefront/hooks";
import { storeMap } from "@/storefront/storeMap";

function WhatsAppIcon({ size = 18, className }) {
  const mask = `url(${whatsAppLogo}) center / contain no-repeat`;
  return <span aria-hidden="true" className={className} style={{ display: "inline-block", width: size, height: size, backgroundColor: "currentColor", mask, WebkitMask: mask }} />;
}

const ICONS = {
  instagram: Instagram,
  facebook: Facebook,
  youtube: Youtube,
  linkedin: Linkedin,
  twitter: Twitter,
  x: Twitter,
  whatsapp: WhatsAppIcon,
};
export const SOCIAL_PLATFORMS = [
  "instagram",
  "facebook",
  "whatsapp",
  "youtube",
  "linkedin",
  "x",
  "tiktok",
  "pinterest",
  "website",
];


export function Hero({ store, t, onInfo, onReview, langPill }) {
  return (
    <header className="relative" data-testid="store-hero">
      <div className="absolute top-3 inset-x-3 z-30 flex items-center justify-between gap-2">
        {langPill}
        {onInfo && <button
          onClick={onInfo}
          aria-label={t("storeInfo")}
          data-testid="header-info-btn"
          className="h-10 w-10 shrink-0 grid place-items-center rounded-full bg-white/90 text-[#0F172A] border border-white/70 shadow-[0_2px_10px_rgba(15,23,42,.12)] backdrop-blur-sm hover:bg-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus-visible:ring-offset-2"
        >
          <Info size={18} />
        </button>}
      </div>
      <div className="h-36 sm:h-44 w-full overflow-hidden bg-[var(--brand)]">
        {store.cover_url ? (
          <img
            src={store.cover_url}
            alt=""
            className="h-full w-full object-cover"
            fetchPriority="high"
            decoding="async"
          />
        ) : (
          <div
            className="h-full w-full"
            style={{
              background:
                "linear-gradient(135deg, var(--brand), var(--brand2))",
            }}
          />
        )}
        <div className="absolute inset-x-0 top-0 h-36 sm:h-44 bg-gradient-to-b from-black/0 to-black/35" />
      </div>
      <div className="px-4 -mt-10 relative flex items-end gap-3">
        <div className="h-20 w-20 rounded-[6px] bg-white p-1 shadow-[0_6px_20px_rgba(15,23,42,.12)] shrink-0">
          {store.logo_url ? (
            <img
              src={store.logo_url}
              alt={`${store.name} logo`}
              className="h-full w-full rounded-[4px] object-cover"
              decoding="async"
            />
          ) : (
            <div className="h-full w-full rounded-[4px] grid place-items-center text-2xl font-extrabold text-white bg-[var(--brand)]">
              {(store.name || "?").slice(0, 1)}
            </div>
          )}
        </div>
        <div className="pb-1 min-w-0">
          {store.industry && (
            <span className="badge bg-[color-mix(in_srgb,var(--brand)_12%,white)] text-[var(--brand)] mb-1">
              {store.industry.replace(/-/g, " ")}
            </span>
          )}
          <div className="flex items-center gap-2 mt-1 min-w-0">
            <h1
              className="text-xl sm:text-2xl font-extrabold tracking-tight text-[#0F172A] truncate"
              data-testid="store-name"
            >
              {store.name || "Business name"}
            </h1>
            {store.features?.reviews && (
              <button
                onClick={onReview}
                aria-label={t("writeReview")}
                data-testid="header-review-btn"
                className="h-8 w-8 shrink-0 grid place-items-center rounded-full bg-[color-mix(in_srgb,var(--brand)_12%,white)] text-[var(--brand)] hover:scale-110 transition-transform"
              >
                <Star size={15} className="fill-current" />
              </button>
            )}
          </div>
        </div>
      </div>
      {store.welcome_message && (
        <p className="px-4 mt-3 text-sm text-[#475569] leading-relaxed">
          {store.welcome_message}
        </p>
      )}
    </header>
  );
}

export function SocialIcons({ links = [], onOpen }) {
  if (!links.length) return null;
  return (
    <div className="flex flex-wrap gap-2" data-testid="store-social-links">
      {links.map((l, i) => {
        const Icon = ICONS[l.platform] || Globe;
        return (
          <a
            key={i}
            href={l.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onOpen?.("social_open", { platform: l.platform })}
            aria-label={l.platform}
            data-testid={`social-link-${l.platform}`}
            className="h-11 w-11 grid place-items-center rounded-[4px] border border-[#DFE7F2] bg-white text-[#0F172A] hover:border-[var(--brand)] hover:text-[var(--brand)] transition-colors"
          >
            <Icon size={18} />
          </a>
        );
      })}
    </div>
  );
}

function Row({ icon: Icon, children, href, onClick, testid }) {
  const C = href ? "a" : "div";
  return (
    <C
      href={href}
      onClick={onClick}
      target={href?.startsWith("http") ? "_blank" : undefined}
      rel="noopener noreferrer"
      data-testid={testid}
      className="flex items-start gap-3 py-3 border-b border-[#EEF2F8] last:border-0 text-sm text-[#0F172A] min-h-[44px]"
    >
      <Icon size={16} className="mt-0.5 text-[var(--brand)] shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </C>
  );
}

export function InfoSection({ store, track, t }) {
  const f = store.features || {};
  const map = storeMap(store);
  return (
    <section
      className="px-4 space-y-4 fade-up"
      data-testid="store-info-section"
    >
      {store.information_poster_url && (
        <div className="card overflow-hidden bg-white" data-testid="store-information-poster">
          <img src={store.information_poster_url} alt={`${store.name} information poster`} className="block w-full h-auto" decoding="async" />
        </div>
      )}
      {f.social_links && store.social_links?.length > 0 && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#64748B] mb-2">{t("followUs")}</p>
          <SocialIcons links={store.social_links} onOpen={track} />
        </div>
      )}
      {store.description && (
        <p className="text-sm text-[#475569] leading-relaxed">
          {store.description}
        </p>
      )}
      <div className="card px-4">
        {store.address && (
          <Row icon={MapPin} testid="store-address">
            {store.address}
          </Row>
        )}
        {store.hours && <Row icon={Clock}>{store.hours}</Row>}
        {store.phone && (
          <Row
            icon={Phone}
            href={`tel:${store.phone}`}
            onClick={() => track?.("contact_open", { via: "phone" })}
            testid="store-phone"
          >
            {store.phone}
          </Row>
        )}
        {store.email && (
          <Row
            icon={Mail}
            href={`mailto:${store.email}`}
            onClick={() => track?.("contact_open", { via: "email" })}
            testid="store-email"
          >
            {store.email}
          </Row>
        )}
        {store.whatsapp && (
          <Row
            icon={WhatsAppIcon}
            href={`https://wa.me/${store.whatsapp.replace(/\D/g, "")}`}
            onClick={() => track?.("contact_open", { via: "whatsapp" })}
            testid="store-whatsapp"
          >
            WhatsApp {store.whatsapp}
          </Row>
        )}
        {store.website && (
          <Row icon={Globe} href={store.website} testid="store-website">
            {store.website.replace(/^https?:\/\//, "")}
          </Row>
        )}
        {!store.address && !store.phone && !store.email && (
          <p className="py-4 text-sm text-[#64748B]">{t("contactSoon")}</p>
        )}
      </div>
      {map.src && (
        <div className="card overflow-hidden bg-white" data-testid="store-location-map" style={{ colorScheme: "light" }}>
          <div className="px-4 py-3 flex items-center gap-2 text-sm font-bold text-[#0F172A] border-b border-[#EEF2F8]">
            <MapPin size={17} className="text-[var(--brand)]" /> Location
          </div>
          <iframe title={`${store.name || "Store"} location on Google Maps`} src={map.src} loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin" allowFullScreen
            className="block w-full h-64 sm:h-80 border-0 bg-[#F4F7FB]" />
        </div>
      )}
      {map.directions && (
        <a
          href={map.directions}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => track?.("directions_open")}
          data-testid="store-directions-btn"
          className="btn h-11 w-full bg-white border border-[#DFE7F2] text-[#0F172A] hover:border-[var(--brand)]"
        >
          <Navigation /> {t("directions")}
        </a>
      )}
    </section>
  );
}

export function MenuSection({ store, active, setActive, t }) {
  const menu = store.menu || { categories: [], items: [] };
  const items = menu.items.filter((i) => !active || i.category_id === active);
  return (
    <section className="px-4 fade-up" data-testid="store-menu-section">
      <h2 className="text-base font-bold text-[#0F172A] mb-3">
        {store.catalog_label || "Menu"}
      </h2>
      {menu.categories.length > 0 && (
        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-3 -mx-4 px-4">
          {[{ id: null, name: t("all") }, ...menu.categories].map((c) => (
            <button
              key={c.id || "all"}
              onClick={() => setActive(c.id)}
              data-testid={`menu-cat-${c.id || "all"}`}
              className={`h-9 px-3.5 rounded-[4px] text-xs font-semibold border whitespace-nowrap transition-colors ${active === c.id ? "bg-[var(--brand)] text-white border-transparent" : "bg-white border-[#DFE7F2] text-[#334155]"}`}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}
      {items.length === 0 ? (
        <div
          className="card p-6 text-center text-sm text-[#64748B]"
          data-testid="menu-empty"
        >
          {t("menuEmpty")}
        </div>
      ) : (
        <ul className="space-y-2.5">
          {items.map((it) => (
            <li
              key={it.id}
              className="card p-3 flex gap-3"
              data-testid={`menu-item-${it.id}`}
            >
              {it.image_url && (
                <img
                  src={it.image_url}
                  alt={it.name}
                  loading="lazy"
                  decoding="async"
                  width="72"
                  height="72"
                  className="h-[72px] w-[72px] rounded-[4px] object-cover shrink-0 bg-[#EEF2F8]"
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold text-sm text-[#0F172A]">
                    {it.name}
                  </p>
                  {it.price != null && (
                    <p className="text-sm font-bold text-[var(--brand)] whitespace-nowrap">
                      {money(store, it.price)}
                    </p>
                  )}
                </div>
                {it.description && (
                  <p className="text-xs text-[#64748B] mt-1 leading-relaxed line-clamp-2">
                    {it.description}
                  </p>
                )}
                {!it.available && (
                  <span className="badge bg-[#F1F5F9] text-[#64748B] mt-1.5">
                    {t("unavailable")}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function tabsFor(store, t) {
  const f = store.features || {};
  return [
    f.reviews && { key: "review", label: t("review"), icon: Star },
    f.menu_catalog && {
      key: "menu",
      label: store.catalog_label || "Menu",
      icon: BookOpen,
    },
    f.stamp_cards &&
      f.customer_auth && { key: "stamps", label: t("stamps"), icon: Stamp },
  ].filter(Boolean);
}

export function BottomNav({ tabs, tab, setTab, desktop }) {
  if (tabs.length < 2) return null;
  const base = desktop
    ? "sticky top-0 z-20 border-b"
    : "sticky bottom-0 z-20 border-t pb-[env(safe-area-inset-bottom)]";
  return (
    <nav
      className={`${base} glass border-[#DFE7F2]`}
      data-testid="store-bottom-nav"
    >
      <div className="flex">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            data-testid={`store-tab-${t.key}`}
            aria-current={tab === t.key}
            className={`flex-1 h-16 flex ${desktop ? "flex-row gap-2" : "flex-col gap-1"} items-center justify-center text-[11px] font-semibold transition-colors ${tab === t.key ? "text-[var(--brand)]" : "text-[#64748B]"}`}
          >
            <t.icon
              size={desktop ? 16 : 20}
              strokeWidth={tab === t.key ? 2.4 : 1.8}
            />
            <span className={desktop ? "text-sm" : ""}>{t.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
