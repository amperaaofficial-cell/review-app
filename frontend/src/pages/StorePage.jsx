import { useEffect, useCallback } from "react";
import { useParams, useSearchParams, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Store } from "lucide-react";
import { get, api, sessionId, API_BASE } from "@/lib/api";
import { StoreView } from "@/storefront/StoreView";

function Skeleton() {
  return (
    <div className="max-w-md mx-auto" data-testid="store-loading">
      <div className="skel h-40 rounded-none" />
      <div className="px-4 -mt-8 flex gap-3 items-end">
        <div className="skel h-20 w-20 border-4 border-white" />
        <div className="skel h-6 w-40" />
      </div>
      <div className="px-4 mt-6 space-y-3">
        <div className="skel h-32" />
        <div className="skel h-12" />
        <div className="skel h-12" />
      </div>
    </div>
  );
}

export default function StorePage({ byHost }) {
  const params = useParams();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const sub = params["*"] || "";
  const hostQ = useQuery({
    queryKey: ["resolve", window.location.hostname],
    queryFn: () => get("/public/resolve", { host: window.location.hostname }),
    enabled: !!byHost,
    staleTime: 3600_000,
  });
  const slug = byHost ? hostQ.data?.slug : params.slug;
  const q = useQuery({
    queryKey: ["public-store", slug],
    queryFn: () => get(`/public/stores/${slug}`),
    enabled: !!slug,
    staleTime: 60_000,
    retry: 1,
  });
  const store = q.data;

  const track = useCallback(
    (type, meta = {}, rating) => {
      if (!slug) return;
      api
        .post(`/public/stores/${slug}/events`, {
          type,
          session_id: sessionId(),
          meta,
          rating,
          source: sp.get("src") || undefined,
        })
        .catch(() => {});
    },
    [slug, sp],
  );

  useEffect(() => {
    if (!store) return;
    document.title = store.name;
    if (store.favicon_url || store.logo_url) {
      let l = document.querySelector("link[rel='icon']");
      if (!l) {
        l = document.createElement("link");
        l.rel = "icon";
        document.head.appendChild(l);
      }
      l.href = store.favicon_url || store.logo_url;
    }
    const k = `amp_pv_${store.slug}`;
    let m = document.querySelector("link[rel='manifest']");
    if (!m) {
      m = document.createElement("link");
      m.rel = "manifest";
      document.head.appendChild(m);
    }
    m.href = `${API_BASE}/public/stores/${store.slug}/manifest.json`;
    if (store.features?.pwa && "serviceWorker" in navigator)
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    if (!sessionStorage.getItem(k)) {
      sessionStorage.setItem(k, "1");
      track("page_view");
      if (sp.get("src") === "qr") track("qr_visit");
    }
  }, [store, sp, track]);

  if ((byHost && hostQ.isLoading) || q.isLoading) return <Skeleton />;
  if (!store) {
    return (
      <div
        className="min-h-screen grid place-items-center p-6 text-center"
        data-testid="store-not-found"
      >
        <div>
          <Store className="mx-auto text-[#94A3B8]" size={40} />
          <h1 className="mt-4 text-lg font-bold">This page is not available</h1>
          <p className="text-sm text-[#64748B] mt-1">
            The business may be inactive or the link is incorrect.
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="min-h-[100dvh]">
      <StoreView
        store={store}
        track={track}
        path={sub}
        qrCode={sp.get("qr")}
        onPath={(p) =>
          nav(
            (byHost ? `/${p}` : `/s/${slug}${p ? `/${p}` : ""}`) +
              (sp.toString() ? `?${sp.toString()}` : ""),
          )
        }
      />
    </div>
  );
}
