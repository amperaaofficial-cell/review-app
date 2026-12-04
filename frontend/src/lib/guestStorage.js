// Upgrade legacy remember-on-device data to the current tab without losing an
// in-progress guest conversation. Public recent-item preferences stay untouched.
export function migrateGuestStorage() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key !== "amp_tickets" && !key.startsWith("amp_contact_")) continue;
      const legacy = localStorage.getItem(key);
      if (key === "amp_tickets") {
        const existing = JSON.parse(sessionStorage.getItem(key) || "{}");
        sessionStorage.setItem(key, JSON.stringify({ ...JSON.parse(legacy || "{}"), ...existing }));
      } else if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, legacy);
      }
      localStorage.removeItem(key);
    }
  } catch { /* Storage is optional; the in-memory visit remains usable. */ }
}
