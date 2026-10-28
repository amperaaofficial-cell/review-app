import { useState, useEffect, useMemo, lazy, Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import { Hero, InfoSection, MenuSection, BottomNav, tabsFor } from "@/storefront/parts";
import { ReviewFlow } from "@/storefront/ReviewFlow";
import { LangPill, makeT } from "@/storefront/i18n";

const StampSection = lazy(() => import("@/storefront/StampSection").then((m) => ({ default: m.StampSection })));

function Attribution({ store }) {
  if (store.show_amperaa_branding === false) return null;
  return (
    <a href="https://amperaa.com" target="_blank" rel="noopener noreferrer" data-testid="amperaa-attribution"
      className="block text-center text-[11px] text-[#94A3B8] hover:text-[#64748B] py-4 transition-colors">
      Powered by <span className="font-semibold">Amperaa</span> — Technology Solutions
    </a>
  );
}

function useLang(store) {
  const langs = store.enabled_languages?.length ? store.enabled_languages : [store.default_language || "en"];
  const key = `amp_lang_${store.slug}`;
  const [lang, setLangState] = useState(() => {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    return langs.includes(saved) ? saved : langs.includes(store.default_language) ? store.default_language : langs[0];
  });
  const active = langs.includes(lang) ? lang : langs[0];
  const setLang = (l) => {
    localStorage.setItem(key, l);
    setLangState(l);
  };
  return { langs, lang: active, setLang };
}

// Shared by the live customer page and the admin live preview.
export function StoreView({ store, preview = false, desktop = false, track }) {
  const { langs, lang, setLang } = useLang(store);
  const t = useMemo(() => makeT(lang), [lang]);
  const tabs = tabsFor(store, t);
  const [tab, setTab] = useState(tabs[0]?.key || "info");
  const [cat, setCat] = useState(null);
  useEffect(() => {
    if (tab !== "info" && !tabs.find((x) => x.key === tab)) setTab(tabs[0]?.key || "info");
  }, [tabs, tab]);
  const brand = store.primary_color || "#2563EB";
  const style = { "--brand": brand, "--brand2": store.secondary_color || "#0F172A" };
  const lastTab = tabs[0]?.key || "info";
  const body = (
    <div className="pb-2 space-y-5" lang={lang}>
      {tab === "info" && tabs.length > 0 && (
        <button onClick={() => setTab(lastTab)} className="mx-4 btn-ghost btn-sm" data-testid="info-back-btn"><ArrowLeft /> {t("storeInfo")}</button>
      )}
      {tab === "review" && <ReviewFlow key={lang} store={store} preview={preview} track={track} t={t} lang={lang} />}
      {tab === "menu" && <MenuSection store={store} active={cat} setActive={setCat} t={t} />}
      {tab === "stamps" && <Suspense fallback={<div className="mx-4 skel h-40" />}><StampSection store={store} preview={preview} /></Suspense>}
      {tab === "info" && <InfoSection store={store} track={track} t={t} />}
      <Attribution store={store} />
    </div>
  );
  const hero = <Hero store={store} t={t} onInfo={() => setTab("info")} onReview={() => setTab("review")} langPill={<LangPill langs={langs} lang={lang} setLang={setLang} />} />;
  if (desktop) {
    return (
      <div style={style} className="min-h-full bg-[#F6F9FE]" data-testid="store-view-desktop">
        <div className="max-w-3xl mx-auto bg-white/60 min-h-full border-x border-[#DFE7F2]">
          {hero}
          <div className="mt-5"><BottomNav tabs={tabs} tab={tab} setTab={setTab} desktop /></div>
          <div className="pt-5">{body}</div>
        </div>
      </div>
    );
  }
  return (
    <div style={style} className="min-h-full flex flex-col bg-[#F6F9FE]" data-testid="store-view-mobile">
      <div className="flex-1">
        {hero}
        <div className="pt-5">{body}</div>
      </div>
      <BottomNav tabs={tabs} tab={tab} setTab={setTab} />
    </div>
  );
}
