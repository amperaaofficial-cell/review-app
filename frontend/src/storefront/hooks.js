import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GoogleOAuthProvider, GoogleLogin } from "@react-oauth/google";
import { toast } from "sonner";
import { api, get, errMsg, PUBLIC_ORIGIN } from "@/lib/api";
import { copyText } from "@/lib/clipboard";

import { clearPrivateQueries } from "@/lib/sessionCache";
export { clearPrivateQueries, isPrivateQuery } from "@/lib/sessionCache";

export function useMe(enabled = true) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["me"], enabled, retry: false, staleTime: 60_000, gcTime: 10 * 60_000,
    queryFn: async ({ signal }) => {
      let user;
      try { user = (await api.get("/auth/session", { signal })).data; }
      catch (e) { if (e?.response?.status !== 401) throw e; user = null; }
      if ((qc.getQueryData(["me"])?.id || null) !== (user?.id || null)) await clearPrivateQueries(qc);
      return user;
    },
  });
}

export function usePrivateQuery({ storeId = "global", compact = false, ...options }) {
  const me = useMe(false);
  const id = me.data?.role === "customer" ? me.data.id : null;
  const shared = compact && ["prefs", "loyalty-me"].includes(options.queryKey[0]);
  const query = useQuery({ staleTime: 60_000, gcTime: 5 * 60_000, retry: false, ...options,
    ...(shared ? {
      queryFn: ({ signal }) => get(`/customer/stores/${options.queryKey[1]}/bootstrap`, undefined, signal),
      select: (data) => options.queryKey[0] === "prefs" ? data.preferences : { account: data.loyalty, offer_codes: data.offer_codes },
    } : {}),
    queryKey: [...(shared ? ["customer-bootstrap", options.queryKey[1]] : options.queryKey), id, storeId], enabled: !!id && options.enabled !== false });
  return { ...query, authenticated: !!id };
}

export async function signOutCustomer(queryClient) {
  // Only clear the UI after the server confirms revocation.
  await api.post("/auth/logout");
  await queryClient.cancelQueries({ queryKey: ["me"] });
  queryClient.setQueryData(["me"], null);
  await clearPrivateQueries(queryClient);
}

export const useAuthConfig = () => useQuery({ queryKey: ["auth-config"], queryFn: () => get("/auth/config"), staleTime: 3600_000 });

// REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR REDIRECT URLS, THIS BREAKS THE AUTH
export function GoogleButton({ mode = "login", t, onDone }) {
  const cfg = useAuthConfig();
  const qc = useQueryClient();
  if (cfg.isLoading) return <div className="skel h-10" />;
  if (!cfg.data?.google_client_id) return <p className="text-[11px] text-center text-[#94A3B8]" data-testid="google-not-configured">{t ? t("googleOff") : "Google sign-in is not configured yet."}</p>;
  const ok = async (res) => {
    try {
      await api.post(mode === "link" ? "/auth/google/link" : "/auth/google", { credential: res.credential });
      await qc.invalidateQueries({ queryKey: ["me"] });
      onDone?.();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <GoogleOAuthProvider clientId={cfg.data.google_client_id}>
      <div className="flex justify-center" data-testid={`google-${mode}-btn`}>
        <GoogleLogin onSuccess={ok} onError={() => toast.error("Google sign-in was cancelled")} text={mode === "link" ? "continue_with" : "signin_with"} shape="pill" />
      </div>
    </GoogleOAuthProvider>
  );
}

export const storeUrl = (slug, path = "") => `${PUBLIC_ORIGIN}/s/${slug}${path ? `/${path}` : ""}`;

export async function shareLink(url, title, t, track) {
  track?.("share", { url: url.slice(-60) });
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return;
    } catch {
      /* user cancelled */
    }
  }
  if (await copyText(url)) toast.success(t("linkCopied"));
}

export const waLink = (url, title) => `https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`;

export function pushRecent(slug, item) {
  const k = `amp_recent_${slug}`;
  const xs = JSON.parse(localStorage.getItem(k) || "[]").filter((x) => x !== item.id);
  localStorage.setItem(k, JSON.stringify([item.id, ...xs].slice(0, 8)));
}
export const getRecent = (slug) => JSON.parse(localStorage.getItem(`amp_recent_${slug}`) || "[]");

export const currencySymbol = (store) => {
  const currency = (store?.currency || "INR").trim();
  return currency.toUpperCase() === "INR" || currency === "\u20b9" ? "\u20b9" : currency;
};
export const money = (store, v) => {
  if (v == null) return "";
  const symbol = currencySymbol(store);
  return `${symbol}${Number(v).toLocaleString(symbol === "\u20b9" ? "en-IN" : undefined, { maximumFractionDigits: 2 })}`;
};
