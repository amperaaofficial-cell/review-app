import { useState, useEffect, lazy, Suspense } from "react";
import { Hero, InfoSection, MenuSection, BottomNav, tabsFor } from "@/storefront/parts";
import { ReviewFlow } from "@/storefront/ReviewFlow";

const StampSection = lazy(() => import("@/storefront/StampSection").then((m) => ({ default: m.StampSection })));

// Shared by the live customer page and the admin live preview.
export function StoreView({ store, preview = false, desktop = false, track }) {
  const tabs = tabsFor(store);
  const [tab, setTab] = useState(tabs[0].key);
  const [cat, setCat] = useState(null);
  useEffect(() => {
    if (!tabs.find((t) => t.key === tab)) setTab(tabs[0].key);
  }, [tabs, tab]);
  const brand = store.primary_color || "#2563EB";
  const style = { "--brand": brand, "--brand2": store.secondary_color || "#0F172A" };
  const body = (
    <div className="pb-6 space-y-5">
      {tab === "review" && <ReviewFlow store={store} preview={preview} track={track} />}
      {tab === "menu" && <MenuSection store={store} active={cat} setActive={setCat} />}
      {tab === "stamps" && <Suspense fallback={<div className="mx-4 skel h-40" />}><StampSection store={store} preview={preview} /></Suspense>}
      {tab === "info" && <InfoSection store={store} track={track} />}
    </div>
  );
  if (desktop) {
    return (
      <div style={style} className="min-h-full bg-[#F6F9FE]" data-testid="store-view-desktop">
        <div className="max-w-3xl mx-auto bg-white/60 min-h-full border-x border-[#DFE7F2]">
          <Hero store={store} />
          <div className="mt-5"><BottomNav tabs={tabs} tab={tab} setTab={setTab} desktop /></div>
          <div className="pt-5">{body}</div>
        </div>
      </div>
    );
  }
  return (
    <div style={style} className="min-h-full flex flex-col bg-[#F6F9FE]" data-testid="store-view-mobile">
      <div className="flex-1">
        <Hero store={store} />
        <div className="pt-5">{body}</div>
      </div>
      <BottomNav tabs={tabs} tab={tab} setTab={setTab} />
    </div>
  );
}
