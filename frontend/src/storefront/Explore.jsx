import whatsAppLogo from "@/assets/whatsapp.svg";
import { useQuery } from "@tanstack/react-query";
import { get } from "@/lib/api";
import { useFeaturePages, pageItems } from "./featureQueries";
import { useState, useEffect, useMemo } from "react";
import {
  ArrowLeft,
  Share2,
  X,
  Search,
  Expand,
} from "lucide-react";
import { tr } from "@/storefront/i18n";
import { ItemCard } from "@/storefront/Home";
import { ItemServiceAction } from "@/storefront/Hospitality";
import {
  shareLink,
  storeUrl,
  waLink,
  pushRecent,
  money,
} from "@/storefront/hooks";

export function ExploreView({ store, t, lang, go, catalogId, track, preview }) {
  const [cat, setCat] = useState(null);
  const [q, setQ] = useState("");
  const catalogsQ = useFeaturePages(store, "catalogs");
  const categoriesQ = useFeaturePages(store, "categories");
  const cats = store.compact && catalogsQ.data ? pageItems(catalogsQ) : store.catalogs || [];
  const active = catalogId || (cats.length === 1 && !catalogsQ.hasNextPage ? cats[0].id : null);
  const itemsQ = useFeaturePages(store, "items", { catalog: active || "", category: cat || "", search: q });
  const menu = store.compact ? { categories: pageItems(categoriesQ), items: pageItems(itemsQ) } : store.menu || { categories: [], items: [] };
  useEffect(() => {
    if (active && !preview) track?.("catalog_view", { catalog_id: active });
  }, [active, preview, track]);
  const categories = menu.categories.filter(
    (c) => !active || !c.catalog_id || c.catalog_id === active,
  );
  const items = menu.items.filter(
    (i) =>
      (!active || i.catalog_id === active || !i.catalog_id) &&
      (!cat || i.category_id === cat) &&
      (!q || tr(i, "name", lang).toLowerCase().includes(q.toLowerCase())),
  );
  const catalog = cats.find((c) => c.id === active);
  return (
    <section className="space-y-4" data-testid="explore-section">
      {cats.length > 1 && (
        <div className="flex gap-2 overflow-x-auto no-scrollbar px-4">
          {[{ id: null, name: t("all") }, ...cats].map((c) => (
            <button
              key={c.id || "all"}
              onClick={() => go("explore", c.id)}
              data-testid={`catalog-pill-${c.id || "all"}`}
              className={`h-9 px-4 rounded-full text-xs font-bold whitespace-nowrap border transition-colors ${active === c.id ? "bg-[#0F172A] text-white border-transparent" : "bg-white border-[#E6ECF5] text-[#334155]"}`}
            >
              {c.id ? tr(c, "name", lang) : c.name}
            </button>
          ))}
        </div>
      )}
      <div className="px-4 flex items-center gap-2">
        <h2 className="text-lg font-extrabold tracking-tight flex-1">
          {catalog
            ? tr(catalog, "name", lang)
            : store.catalog_label || t("explore")}
        </h2>
        {catalog && (
          <button
            className="h-9 w-9 grid place-items-center rounded-full bg-white border border-[#E6ECF5]"
            aria-label={t("share")}
            data-testid="catalog-share-btn"
            onClick={() =>
              shareLink(
                storeUrl(store.slug, `catalog/${catalog.id}`),
                catalog.name,
                t,
                track,
              )
            }
          >
            <Share2 size={16} />
          </button>
        )}
      </div>
      <label className="mx-4 flex items-center gap-2 h-11 px-4 rounded-full bg-white border border-[#E6ECF5]">
        <Search size={16} className="text-[#94A3B8]" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("search")}
          className="flex-1 bg-transparent outline-none text-sm"
          data-testid="explore-search"
        />
      </label>
      {categories.length > 0 && (
        <div className="flex gap-2 overflow-x-auto no-scrollbar px-4">
          {[{ id: null, name: t("all") }, ...categories].map((c) => (
            <button
              key={c.id || "all"}
              onClick={() => setCat(c.id)}
              data-testid={`menu-cat-${c.id || "all"}`}
              className={`h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${cat === c.id ? "bg-[var(--brand)] text-white" : "bg-[#E9EEF6] text-[#334155]"}`}
            >
              {c.id ? tr(c, "name", lang) : c.name}
            </button>
          ))}
        </div>
      )}
      {store.compact && itemsQ.isPending ? <div className="mx-4 skel h-40" /> : itemsQ.isError ? <button className="btn-outline mx-4" onClick={() => itemsQ.refetch()}>Retry loading menu</button> : items.length === 0 ? (
        <div
          className="mx-4 card p-6 text-center text-sm text-[#64748B]"
          data-testid="menu-empty"
        >
          {t("menuEmpty")}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 px-4 stagger">
          {items.map((it) => (
            <ItemCard
              key={it.id}
              it={it}
              store={store}
              lang={lang}
              t={t}
              go={go}
            />
          ))}
        </div>
      )}
      {store.compact && [[itemsQ, "Load more items"], [catalogsQ, "Load more catalogs"], [categoriesQ, "Load more categories"]].map(([query, label]) => query.hasNextPage && <button key={label} className="btn-outline mx-4" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>{label}</button>)}
    </section>
  );
}

function Viewer({ images, index, onClose }) {
  const [i, setI] = useState(index);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    const h = (e) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight")
        setI((x) => Math.min(x + 1, images.length - 1));
      if (e.key === "ArrowLeft") setI((x) => Math.max(x - 1, 0));
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [images.length, onClose]);
  return (
    <div
      className="fixed inset-0 z-50 bg-black/95 flex flex-col"
      role="dialog"
      aria-modal="true"
      data-testid="image-viewer"
    >
      <div className="flex justify-between p-3 text-white text-sm">
        <span>
          {i + 1} / {images.length}
        </span>
        <button
          onClick={onClose}
          aria-label="Close"
          data-testid="image-viewer-close"
        >
          <X />
        </button>
      </div>
      <div
        className="flex-1 overflow-auto grid place-items-center"
        onClick={() => setZoom(!zoom)}
      >
        <img
          src={images[i].url}
          alt={images[i].alt || ""}
          className={`transition-transform duration-300 ${zoom ? "scale-[2] cursor-zoom-out" : "max-h-[80vh] max-w-full object-contain cursor-zoom-in"}`}
        />
      </div>
      <div className="flex gap-2 justify-center p-3 overflow-x-auto">
        {images.map((im, k) => (
          <button
            key={k}
            onClick={() => {
              setI(k);
              setZoom(false);
            }}
            className={`h-12 w-12 rounded-md overflow-hidden border-2 ${k === i ? "border-white" : "border-transparent opacity-60"}`}
          >
            <img src={im.url} alt="" className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
    </div>
  );
}

export function ItemView({ store, t, lang, go, itemId, track, preview }) {
  const itemQuery = useQuery({ queryKey: ["public-feature", store.slug, "item", itemId],
    enabled: !!store.compact && !!itemId, staleTime: 5 * 60_000,
    queryFn: ({ signal }) => get(`/public/stores/${store.slug}/items/${itemId}`, undefined, signal) });
  const it = itemQuery.data || (store.menu?.items || []).find((x) => x.id === itemId);
  const images = useMemo(
    () =>
      it?.images?.length
        ? it.images
        : it?.image_url
          ? [{ url: it.image_url }]
          : [],
    [it],
  );
  const [view, setView] = useState(null);
  useEffect(() => {
    if (it && !preview) {
      pushRecent(store.slug, it);
      track?.("item_view", { item_id: it.id });
    }
  }, [it, preview, store.slug, track]);
  if (store.compact && itemQuery.isPending) return <div className="mx-4 skel h-40" />;
  if (!it)
    return (
      <div
        className="mx-4 card p-6 text-center text-sm text-[#64748B]"
        data-testid="item-not-found"
      >
        {t("menuEmpty")}
      </div>
    );
  const url = storeUrl(store.slug, `item/${it.id}`);
  const name = tr(it, "name", lang);
  const List = ({ label, xs }) =>
    xs?.length > 0 && (
      <div>
        <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] mb-1.5">
          {label}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {xs.map((x, i) => (
            <span key={i} className="badge bg-[#EEF2F8] text-[#334155]">
              {x}
            </span>
          ))}
        </div>
      </div>
    );
  return (
    <article className="space-y-4" data-testid="item-detail">
      <button
        onClick={() => go("explore", it.catalog_id)}
        className="mx-4 btn-ghost btn-sm"
        data-testid="item-back-btn"
      >
        <ArrowLeft /> {t("back")}
      </button>
      {images.length > 0 && (
        <div className="relative">
          <div
            className="flex overflow-x-auto snap-x snap-mandatory no-scrollbar gap-2 px-4"
            data-testid="item-gallery"
          >
            {images.map((im, i) => (
              <button
                key={i}
                onClick={() => setView(i)}
                className="relative snap-center shrink-0 w-full aspect-[4/3] rounded-[22px] overflow-hidden bg-[#EEF2F8]"
                data-testid={`item-image-${i}`}
              >
                <img
                  src={im.url}
                  alt={im.alt || name}
                  loading={i ? "lazy" : "eager"}
                  className="h-full w-full object-cover"
                />
                <span className="absolute bottom-3 right-3 h-8 w-8 grid place-items-center rounded-full bg-black/45 text-white">
                  <Expand size={14} />
                </span>
              </button>
            ))}
          </div>
          {images.length > 1 && (
            <p className="text-center text-[11px] text-[#64748B] mt-1.5">
              {images.length} photos · swipe
            </p>
          )}
        </div>
      )}
      <div className="px-4 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h1 className="text-xl font-extrabold tracking-tight">{name}</h1>
            <p className="text-lg font-extrabold text-[var(--brand)] mt-1">
              {it.discount_price != null ? (
                <>
                  {money(store, it.discount_price)}{" "}
                  <s className="text-sm text-[#94A3B8]">
                    {money(store, it.price)}
                  </s>
                </>
              ) : (
                money(store, it.price)
              )}
            </p>
            {!it.available && (
              <span className="badge bg-[#F1F5F9] text-[#64748B] mt-1">
                {t("unavailable")}
              </span>
            )}
          </div>
        </div>
        {tr(it, "description", lang) && (
          <p className="text-sm text-[#475569] leading-relaxed whitespace-pre-line">
            {tr(it, "description", lang)}
          </p>
        )}
        {it.variants?.length > 0 && (
          <div className="card divide-y divide-[#EEF2F8]">
            {it.variants.map((v, i) => (
              <div key={i} className="flex justify-between px-4 py-2.5 text-sm">
                <span>{v.name}</span>
                <span className="font-bold">{money(store, v.price)}</span>
              </div>
            ))}
          </div>
        )}
        <List label={t("sizes")} xs={it.sizes} />
        <List label={t("colors")} xs={it.colors} />
        <List label={t("allergens")} xs={it.allergens} />
        {it.ingredients && (
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] mb-1">
              {t("ingredients")}
            </p>
            <p className="text-sm text-[#475569]">{it.ingredients}</p>
          </div>
        )}
        {it.duration && (
          <p className="text-sm">
            <b>{t("duration")}:</b> {it.duration}
          </p>
        )}
        {it.service_kind === "room" && <div className="text-sm"><p>Price per night | Maximum {it.max_guests || 2} guests</p>{it.facilities?.length > 0 && <p>Facilities: {it.facilities.join(", ")}</p>}<p className="hint">Availability is confirmed by the hotel after your request.</p></div>}

        <ItemServiceAction key={it.id} item={it} store={store} leadingActions={
          <div className="flex shrink-0 items-center gap-2" role="group" aria-label="Share this item">
          <button
            onClick={() => shareLink(url, name, t, track)}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#DFE7F2] bg-white text-[#0F172A] hover:border-[var(--brand)]"
            type="button"
            aria-label={t("share")}
            title={t("share")}
            data-testid="item-share-btn"
          >
            <Share2 size={18} aria-hidden="true" />
          </button>
          <a
            href={waLink(url, `${store.name} | ${name} | ${money(store, it.discount_price ?? it.price)}${it.service_kind === "room" ? " per night" : ""}\n${it.description || ""}\n`)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#16A34A] text-white"
            aria-label="Share on WhatsApp"
            title="Share on WhatsApp"
            data-testid="item-whatsapp-btn"
          >
            <img src={whatsAppLogo} width={20} height={20} alt="" aria-hidden="true" />
          </a>
        </div>
        } />
        {(store.menu?.items || []).some((x) => x.id !== it.id && x.available && x.active !== false && (x.service_kind === "room") === (it.service_kind === "room")) && <section className="space-y-3"><h2 className="font-bold">{it.service_kind === "room" ? "More rooms" : "You may also like"}</h2><div className="grid grid-cols-2 gap-3">{(store.menu?.items || []).filter((x) => x.id !== it.id && x.available && x.active !== false && (x.service_kind === "room") === (it.service_kind === "room") && x.service_kind !== "display").sort((a, b) => Number(b.category_id === it.category_id) - Number(a.category_id === it.category_id)).slice(0, 4).map((x) => <ItemCard key={x.id} it={x} store={store} t={t} lang={lang} go={go} />)}</div></section>}

      </div>
      {view !== null && (
        <Viewer images={images} index={view} onClose={() => setView(null)} />
      )}
    </article>
  );
}
