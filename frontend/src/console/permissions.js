// Keep navigation, route access and the Super Admin matrix on the same names.
export const STORE_TABS = {
  profile: { label: "Profile & branding", modules: ["profile", "branding"] },
  menu: { label: "Catalog", modules: ["menu"], feature: "menu_catalog" },
  qr: { label: "QR codes", modules: ["qr"], feature: "qr_codes" },
  stamps: { label: "Stamps & rewards", modules: ["loyalty"], feature: "stamp_cards", staff: true },
  reviews: { label: "Review templates", modules: ["reviews"], feature: "reviews" },
  "ordering-controls": { label: "Ordering availability", modules: ["ordering_controls"], feature: "menu_catalog", staff: true },
  customers: { label: "Customers", modules: ["customers"], staff: true },
  orders: { label: "Table orders", modules: ["orders"], feature: "ordering", staff: true },
  "room-bookings": { label: "Room bookings", modules: ["room_bookings"], feature: "room_bookings", staff: true },
  catalogs: { label: "Catalogs & galleries", modules: ["catalogs"], feature: "menu_catalog" },
  insights: { label: "Advanced analytics", modules: ["analytics"], feature: "analytics" },
  ai: { label: "AI & review topics", modules: ["ai"], feature: "ai_assist" },
  feedback: { label: "Feedback & complaints", modules: ["feedback"], feature: "feedback", staff: true },
  offers: { label: "Offers & points", modules: ["offers"], feature: "offers", staff: true },
  campaigns: { label: "Revisit journeys", modules: ["marketing"], feature: "campaigns" },
  bookings: { label: "Bookings", modules: ["bookings"], feature: "bookings", staff: true },
  "dynamic-qr": { label: "Dynamic QR", modules: ["qr"], feature: "qr_codes" },
  homepage: { label: "Homepage & sharing", modules: ["homepage"] },
  "google-business": { label: "Google Business", modules: ["business_profile"], feature: "google_business" },
  team: { label: "Team", modules: ["team"] },
  billing: { label: "Plan & billing", modules: ["subscription"] },
};

export const tabLabel = (id, store) => id === "menu" ? store?.catalog_label || STORE_TABS.menu.label : STORE_TABS[id]?.label;

export function canViewTab(perms, id, store) {
  if (["dashboard", "account"].includes(id)) return true;
  const tab = STORE_TABS[id];
  if (!tab || !perms.ready || (tab.feature && !store?.features?.[tab.feature])) return false;
  if (perms.data?.role === "staff" && !tab.staff) return false;
  // A previously split Profile/branding lock must never be silently relaxed.
  return tab.modules.every((module) => perms.can(module, "view"));
}

const FUNCTION_LABELS = {
  languages: "Languages", points: "Points", rewards: "Rewards", domains: "Custom domains",
  notifications: "Notifications", sharing: "Sharing", widgets: "Widgets",
};

export function permissionRows(schema, store) {
  const modules = Object.keys(schema.modules);
  const rows = Object.entries(STORE_TABS)
    .filter(([, tab]) => tab.modules.some((module) => modules.includes(module)))
    .map(([id, tab]) => ({ id, label: tabLabel(id, store), modules: tab.modules.filter((module) => modules.includes(module)),
      ...(id === "qr" || id === "dynamic-qr" ? { note: "QR codes and Dynamic QR share these permissions." } : {}) }));
  const mapped = new Set(rows.flatMap((row) => row.modules));
  return [...rows, ...modules.filter((module) => !mapped.has(module)).map((module) => ({
    id: module, modules: [module], label: `${FUNCTION_LABELS[module] || module.replace(/_/g, " ")} (not tab permission)`,
  }))];
}
