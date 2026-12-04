import axios from "axios";
import { resolveBackendUrl } from "./backendUrl";

const PLATFORM = resolveBackendUrl(process.env.REACT_APP_BACKEND_URL || window.location.origin, window.location.hostname, process.env.NODE_ENV === "development");
const platformHost = new URL(PLATFORM).hostname;

export const isPlatformHost = () => ["localhost", "127.0.0.1", platformHost].includes(window.location.hostname);
export const API_BASE = isPlatformHost() ? `${PLATFORM}/api` : `${window.location.origin}/api`;
// Customer pages and QR codes belong to the frontend, independent of the API port.
export const PUBLIC_ORIGIN = window.location.origin;

export const api = axios.create({ baseURL: API_BASE, withCredentials: true });

let refreshing = null;
async function renewSession() {
  const renew = async () => {
    try {
      const session = await api.get("/auth/session", { skipAuthRefresh: true });
      if (session.data) return; // Another tab already renewed the cookies.
      throw new Error("No authenticated session");
    } catch (error) {
      if (error.response?.status !== 401) throw error;
    }
    for (let attempt = 0; ; attempt += 1) {
      try { await api.post("/auth/refresh"); return; }
      catch (error) {
        if (error.response?.status !== 409 || attempt >= 3) throw error;
        await new Promise(resolve => setTimeout(resolve, 100 * (2 ** attempt)));
      }
    }
  };
  // Cookie rotation is serialized across tabs where Web Locks is available.
  return navigator.locks?.request ? navigator.locks.request("amperaa-session-refresh", renew) : renew();
}

api.interceptors.response.use(
  (r) => r,
  async (err) => {
    const cfg = err.config || {};
    const skip = cfg.skipAuthRefresh || ["/auth/login", "/auth/refresh", "/auth/register", "/auth/forgot", "/auth/reset", "/auth/google"].includes((cfg.url || "").split("?")[0]);
    if (err.response?.status === 401 && !cfg._retry && !skip) {
      cfg._retry = true;
      refreshing = refreshing || renewSession().finally(() => { refreshing = null; });
      try {
        await refreshing;
        return api(cfg);
      } catch {
        /* fall through */
      }
    }
    return Promise.reject(err);
  },
);

export function errMsg(e, fallback = "Something went wrong. Please try again.") {
  const d = e?.response?.data?.detail;
  if (!d) return e?.message || fallback;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return d.map((x) => x?.msg?.replace("Value error, ", "") || JSON.stringify(x)).join(" ");
  if (d.message) return d.message;
  return fallback;
}

export const get = (url, params, signal) => api.get(url, { params, signal }).then((r) => r.data);

export function sessionId() {
  let s = localStorage.getItem("amp_sid");
  if (!s) {
    s = (crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`).replace(/[^a-z0-9-]/gi, "").slice(0, 36);
    localStorage.setItem("amp_sid", s);
  }
  return s;
}

export const uid = () => (crypto.randomUUID?.() || `${Date.now()}${Math.random()}`).replace(/[^a-z0-9]/gi, "").slice(0, 32);

export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");
export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
