import { useEffect, useCallback } from "react";
import { useParams, useSearchParams, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Store } from "lucide-react";
import { get, api, sessionId, API_BASE } from "@/lib/api";
import { StoreView } from "@/storefront/StoreView";
import StoreSkeleton from "@/storefront/StoreSkeleton";

export default function StorePage({ byHost }) {
  const params = useParams();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const sub = params["*"] || "";
  const hostQ = useQuery({
    queryKey: ["resolve", window.location.hostname],
    queryFn: ({ signal }) => get("/public/bootstrap", { host: window.location.hostname }, signal),
    enabled: !!byHost,
    staleTime: 3600_000,
  });
  const slug = byHost ? hostQ.data?.slug : params.slug;
  const q = useQuery({
    queryKey: ["public-store", slug],
    queryFn: ({ signal }) => get(`/public/stores/${slug}/bootstrap`, undefined, signal),
    initialData: byHost ? hostQ.data : undefined,
    initialDataUpdatedAt: byHost ? hostQ.dataUpdatedAt : undefined,
    enabled: !!slug,
    staleTime: 5 * 60_000,
    gcTime: 15 * 60_000,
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

  if ((byHost && hostQ.isLoading) || q.isLoading) return <StoreSkeleton />;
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
