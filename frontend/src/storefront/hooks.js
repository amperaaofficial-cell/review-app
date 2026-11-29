import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GoogleOAuthProvider, GoogleLogin } from "@react-oauth/google";
import { toast } from "sonner";
import { api, get, errMsg, PUBLIC_ORIGIN } from "@/lib/api";
import { copyText } from "@/lib/clipboard";

export function useMe(enabled = true) {
  return useQuery({
    queryKey: ["me"], enabled, retry: false, staleTime: 60_000,
    queryFn: () => api.get("/auth/me").then((r) => r.data).catch((e) => { if (e?.response?.status === 401) return null; throw e; }),
  });
}

const CUSTOMER_QUERIES = new Set(["prefs", "favs", "notifs", "my-fb", "passport", "loyalty-me", "stamps-me", "my-bookings", "service-tracking", "service-receipt"]);

export async function signOutCustomer(queryClient) {
  await api.post("/auth/logout");
  // Keep the mounted me query intact so every observer sees sign-out immediately.
  // Cancel old requests first so a late response cannot restore the old account.
  await queryClient.cancelQueries({ predicate: (query) => query.queryKey[0] === "me" || CUSTOMER_QUERIES.has(query.queryKey[0]) });
  queryClient.setQueryData(["me"], null);
  queryClient.removeQueries({ predicate: (query) => CUSTOMER_QUERIES.has(query.queryKey[0]) });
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
