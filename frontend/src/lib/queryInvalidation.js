import { api } from "./api";
import { clearPrivateQueries } from "./sessionCache";

export function installMutationInvalidation(queryClient) {
  // The event contains no identity, credentials or customer data. Other tabs
  // discard private state before resolving their own HttpOnly cookie session.
  const eventKey = "amp_session_changed";
  const synchronize = async (event) => {
    if (event.key !== eventKey) return;
    await queryClient.cancelQueries({ queryKey: ["me"] });
    queryClient.setQueryData(["me"], null);
    await clearPrivateQueries(queryClient);
    await queryClient.invalidateQueries({ queryKey: ["me"] });
  };
  const onStorage = (event) => { synchronize(event).catch(() => {}); };
  window.addEventListener("storage", onStorage);
  const interceptor = api.interceptors.response.use((response) => {
    const { method = "get", url = "" } = response.config || {};
    if (!["post", "put", "patch", "delete"].includes(method.toLowerCase())) return response;
    if (/^\/auth\/(login|register|google|logout)(\/|$)/.test(url)) {
      try { localStorage.setItem(eventKey, `${Date.now()}-${Math.random()}`); } catch { /* Session still works without cross-tab storage events. */ }
    }
    if (/^\/(stores|super\/stores)\//.test(url) || /^\/super\/topics/.test(url)) {
      queryClient.invalidateQueries({ queryKey: ["public-store"] });
      queryClient.invalidateQueries({ queryKey: ["public-feature"] });
      queryClient.invalidateQueries({ queryKey: ["resolve"] });
    }
    const customerStore = url.match(/^\/public\/stores\/([^/]+)\/(prefs|favorites|loyalty|offers|bookings|stamps|collections)(\/|$)/);
    if (customerStore) queryClient.invalidateQueries({ queryKey: ["customer-bootstrap", customerStore[1]] });
    return response;
  });
  return () => { api.interceptors.response.eject(interceptor); window.removeEventListener("storage", onStorage); };
}
