import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StoreView, navFor } from "./StoreView";
import { api, get } from "@/lib/api";
import { useReviewDictation } from "./useReviewDictation";

jest.mock("framer-motion", () => {
  const React = require("react");
  return { AnimatePresence: ({ children }) => children, useReducedMotion: () => false,
    motion: { div: React.forwardRef(({ initial, animate, exit, transition, ...props }, ref) => <div ref={ref} {...props} />) } };
});
jest.mock("@/lib/api", () => ({ api: { post: jest.fn() }, get: jest.fn(), errMsg: (e) => e.message, sessionId: () => "unchanged-session", fmtDate: (d) => d }));
jest.mock("sonner", () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock("./useReviewDictation", () => {
  const stop = jest.fn();
  return { useReviewDictation: jest.fn(() => ({ stop, toggle: jest.fn(), listening: false })) };
});
jest.mock("./Hospitality", () => ({ ServiceProvider: ({ children }) => children, ServiceBar: () => <div data-testid="service-bar">My orders</div>, ItemServiceAction: () => null, CatalogServiceAction: () => null }));
jest.mock("./hooks", () => ({ getRecent: () => [], money: (_, value) => `₹${value}`, shareLink: jest.fn(), storeUrl: () => "/store", waLink: () => "https://wa.me/", pushRecent: jest.fn(), useMe: () => ({ data: null }) }));
jest.mock("./AccountView", () => ({ __esModule: true, default: ({ t, lang }) => <div data-testid="account-view" lang={lang}>{t("account")} {t("notifications")}</div> }));
jest.mock("./Rewards", () => ({ __esModule: true, default: ({ t, lang }) => <div data-testid="rewards-view" lang={lang}>{t("rewards")} {t("offers")}</div> }));
const store = { id: "salon-id", slug: "salon", name: "Salon", default_language: "gu", enabled_languages: ["en", "hi", "gu"],
  description: "Store information in English", maps_url: "https://maps.example.test", home_sections: [{ key: "featured", visible: true }],
  features: { reviews: true, menu_catalog: true, customer_auth: true, offers: true, review_voice_input: true },
  topics: [{ id: "h", key: "haircut", labels: { en: "Haircut" } }, { id: "s", key: "staff", labels: { en: "Staff" } }],
  menu: { categories: [], items: [{ id: "service", name: "Hair treatment", featured: true, price: 100, translations: { gu: { name: "ગુજરાતી સેવા" }, hi: { name: "हिंदी सेवा" } } }] },
};
const texts = { en: "A great haircut", hi: "बहुत अच्छा हेयरकट।", gu: "ખૂબ સારો હેરકટ." };
let container, root, onPath, queryClient;
const stopDictation = jest.fn();
const node = (id) => container.querySelector(`[data-testid="${id}"]`);
const openLanguages = async () => { if (node("customer-lang-trigger")?.getAttribute("aria-expanded") !== "true") await act(async () => { node("customer-lang-trigger").click(); }); };
const click = async (id) => {
  if (/^customer-lang-(en|hi|gu)$/.test(id)) await openLanguages();
  await act(async () => { node(id).click(); });
};
const finish = async () => { await act(async () => { await Promise.resolve(); jest.advanceTimersByTime(2000); }); };
const render = async (path = "", nextStore = store) => { await act(async () => root.render(<QueryClientProvider client={queryClient}><StoreView store={nextStore} path={path} onPath={onPath} /></QueryClientProvider>)); };
const response = (lang) => ({ data: { items: [{ id: `template-${lang}`, text: texts[lang] }], cycled: false } });
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true; jest.useFakeTimers("legacy"); jest.clearAllMocks(); localStorage.clear(); sessionStorage.clear();
  window.scrollTo = jest.fn(); onPath = jest.fn();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  useReviewDictation.mockImplementation(() => ({ stop: stopDictation, toggle: jest.fn(), listening: false }));
  api.post.mockImplementation((_, body) => Promise.resolve(response(body.language)));
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); queryClient.clear(); container.remove(); jest.useRealTimers(); });

test("payment is hidden without permission or an image and opens the current QR above the review", async () => {
  const oldUrl = "https://media.example.test/old.webp";
  const currentUrl = "https://media.example.test/current.webp";
  const enabled = { ...store, features: { ...store.features, payment_qr: true } };
  await render("review", { ...store, payment_qr_url: oldUrl });
  expect(node("store-payment-button")).toBeNull();
  await render("review", enabled);
  expect(node("store-payment-button")).toBeNull();

  get.mockResolvedValueOnce({ url: currentUrl });
  await render("review", { ...enabled, payment_qr_url: oldUrl });
  expect(node("store-payment-button").compareDocumentPosition(node("review-section")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(get).not.toHaveBeenCalled();
  await click("store-payment-button");
  await finish();
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog.textContent).toContain("Pay Salon");
  expect(dialog.querySelector("img").getAttribute("src")).toBe(currentUrl);
  expect(dialog.querySelector("img").getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(get).toHaveBeenCalledWith("/public/stores/salon/payment-qr", undefined, expect.anything());
  await act(async () => dialog.querySelector("img").dispatchEvent(new Event("error")));
  expect(dialog.textContent).toContain("The payment QR is currently unavailable.");
});

test("a QR disabled while the storefront was open is unavailable when clicked", async () => {
  const enabled = { ...store, features: { ...store.features, payment_qr: true }, payment_qr_url: "https://media.example.test/old.webp" };
  get.mockResolvedValueOnce({ url: null });
  await render("", enabled);
  await click("store-payment-button");
  await finish();
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog.textContent).toContain("Payment options are currently unavailable.");
  expect(dialog.querySelector("img")).toBeNull();
});

test.each([
  ["Android", ["PhonePe", "Google Pay", "Paytm", "BHIM", "Navi", "super.money", "FamApp"]],
  ["iPhone", ["PhonePe", "Google Pay", "Paytm", "BHIM", "Navi", "super.money"]],
])("an enabled UPI-only store opens the current payment destination on %s", async (device, apps) => {
  const userAgent = jest.spyOn(navigator, "userAgent", "get").mockReturnValue(device);
  try {
    const enabled = { ...store, features: { ...store.features, payment_qr: true }, payment_upi_id: "old@test" };
    get.mockResolvedValueOnce({ url: null, upi_id: "new@test", payee_name: "New & verified" });
    await render("review", enabled);
    await click("store-payment-button");
    await finish();
    const dialog = document.querySelector('[role="dialog"]');
    const links = Array.from(dialog.querySelectorAll("a"));
    expect(dialog.textContent).toContain("new@test");
    expect(dialog.textContent).not.toContain("old@test");
    expect(links.map((link) => link.textContent.trim())).toEqual(device === "Android" ? ["Pay with any UPI app", ...apps] : apps);
    const upiQuery = "pa=new%40test&pn=New%20%26%20verified&cu=INR";
    for (const link of links) expect(link.getAttribute("href")).toContain(upiQuery);
    expect(links.find((link) => link.textContent === "Google Pay").getAttribute("href")).toBe(device === "Android"
      ? `intent://pay?${upiQuery}#Intent;scheme=upi;package=com.google.android.apps.nbu.paisa.user;end`
      : `gpay://upi/pay?${upiQuery}`);
    expect(dialog.querySelector("img")).toBeNull();
  } finally {
    userAgent.mockRestore();
  }
});

test("old saved global language and a Gujarati store default cannot translate the application", async () => {
  localStorage.setItem("amp_lang_salon", "gu");
  await render();
  expect(node("store-view").lang).toBe("en"); expect(node("customer-lang-pill")).toBeNull();
  expect(node("store-tab-home").textContent).toBe("Home");
  expect(node("item-card-service").textContent).toContain("Hair treatment");
  await click("store-tab-review");
  await openLanguages();
  expect(node("customer-lang-en").getAttribute("aria-checked")).toBe("true");
  expect(container.textContent).toContain("How was your experience?");
  expect(api.post).not.toHaveBeenCalled();
});

test("Gujarati, Hindi, English and regeneration change only tags and review content", async () => {
  await render("review"); await click("customer-star-5"); await click("topic-chip-haircut"); await click("topic-chip-staff");
  await click("customer-lang-gu");
  expect(node("topic-chip-haircut").textContent).toContain("હેરકટ");
  expect(node("topic-chip-staff").textContent).toContain("સ્ટાફ");
  expect(node("generate-review-btn").textContent).toContain("Generate Review");
  await click("generate-review-btn"); await finish();
  expect(api.post).toHaveBeenLastCalledWith("/public/stores/salon/suggestions", expect.objectContaining({ rating: 5, language: "gu", topics: ["haircut", "staff"], session_id: "unchanged-session" }));
  expect(node("suggested-review-text-0").textContent).toBe(texts.gu);
  expect(node("suggested-review-text-0").lang).toBe("gu");
  expect(node("regenerate-review-btn").textContent).toContain("Regenerate");
  expect(node("write-own-review-btn").textContent).toContain("Write my own review");
  expect(node("rating-label").textContent).toBe("Excellent");
  await click("regenerate-review-btn"); await finish();
  expect(api.post).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ language: "gu", topics: ["haircut", "staff"], regenerate: true }));
  await click("customer-lang-hi"); await finish();
  expect(node("topic-chip-haircut").textContent).toContain("हेयरकट");
  expect(node("topic-chip-haircut").getAttribute("aria-pressed")).toBe("true");
  expect(node("customer-star-5").getAttribute("aria-checked")).toBe("true");
  expect(node("suggested-review-text-0").textContent).toBe(texts.hi);
  await click("customer-lang-en"); await finish();
  expect(node("suggested-review-text-0").textContent).toBe(texts.en);
  expect(node("topic-chip-haircut").textContent).toContain("Haircut");
  expect(node("store-view").lang).toBe("en"); expect(onPath).not.toHaveBeenCalled();
  expect(useReviewDictation.mock.calls.at(-1)[0].t("voiceDenied")).toMatch(/^Microphone access/);
});

test("other storefront pages stay English and have no review language selector", async () => {
  await render("review"); await click("customer-lang-gu");
  expect(node("service-bar")).toBeNull();
  await click("store-tab-home");
  expect(node("service-bar")).not.toBeNull();
  expect(node("customer-lang-pill")).toBeNull(); expect(node("item-card-service").textContent).toContain("Hair treatment");
  await click("store-tab-explore");
  expect(node("explore-search").placeholder).toBe("Search"); expect(node("item-card-service").textContent).toContain("Hair treatment"); expect(node("customer-lang-pill")).toBeNull();
  await click("store-tab-account"); expect(node("service-bar")).toBeNull(); expect(node("account-view").textContent).toBe("Account Notifications"); expect(node("account-view").lang).toBe("en");
  await click("store-tab-rewards"); expect(node("service-bar")).toBeNull(); expect(node("rewards-view").textContent).toBe("Rewards Offers"); expect(node("rewards-view").lang).toBe("en");
  await click("header-info-btn"); expect(node("store-directions-btn").textContent).toContain("Get directions"); expect(node("customer-lang-pill")).toBeNull();
  await click("store-tab-review"); await openLanguages(); expect(node("customer-lang-gu").getAttribute("aria-checked")).toBe("true");
});

test("information-only Home shows poster, socials, details and a light map while preserving enabled tabs", async () => {
  const next = { ...store, information_home: true, address: "Clinic, Surat", phone: "+919999999999",
    information_poster_url: "https://example.test/poster.jpg",
    maps_url: "https://www.google.com/maps/search/?api=1&query=Clinic+Surat",
    features: { ...store.features, social_links: true }, social_links: [{ platform: "instagram", url: "https://instagram.com/example" }] };
  await render("", next);
  expect(node("home-hero")).toBeNull(); expect(node("item-card-service")).toBeNull();
  expect(node("service-bar")).toBeNull(); expect(node("header-info-btn")).toBeNull();
  const poster = node("store-information-poster"), socials = node("store-social-links"), address = node("store-address");
  expect(poster.querySelector("img").src).toBe(next.information_poster_url);
  expect(poster.compareDocumentPosition(socials) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(socials.compareDocumentPosition(address) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(node("store-location-map").style.colorScheme).toBe("light");
  expect(node("store-location-map").querySelector("iframe").src).toContain("q=Clinic+Surat");
  expect(node("store-directions-btn").href).toBe(next.maps_url);
  await click("store-tab-review"); expect(node("header-info-btn")).toBeNull();
  expect(node("customer-star-5")).not.toBeNull();
  await click("store-tab-explore"); expect(node("item-card-service")).not.toBeNull();
  await render("", { ...next, information_home: false });
  await click("store-tab-home");
  expect(node("home-hero")).not.toBeNull(); expect(node("header-info-btn")).not.toBeNull();
  await click("header-info-btn"); expect(node("store-info-section")).not.toBeNull();
});

test("information page hides the poster section when no poster image is uploaded", async () => {
  await render("info", { ...store, welcome_message: "Welcome to our clinic" });
  expect(node("store-information-poster")).toBeNull();
  expect(node("store-info-section").textContent).not.toContain("Welcome to our clinic");
});

test("review-only language survives refresh while interface remains English and store-specific", async () => {
  await render("review"); await click("customer-lang-hi");
  await act(async () => root.unmount()); root = createRoot(container); await render("review");
  await openLanguages();
  expect(node("customer-lang-hi").getAttribute("aria-checked")).toBe("true"); expect(container.textContent).toContain("How was your experience?");
  expect(localStorage.getItem("amp_lang_salon")).toBeNull();
  await render("review", { ...store, id: "different-store", slug: "different" });
  await openLanguages();
  expect(node("customer-lang-en").getAttribute("aria-checked")).toBe("true");
});

test("a late previous-language response cannot replace current-language suggestions", async () => {
  let resolveEnglish;
  api.post.mockImplementation((_, body) => body.language === "en" ? new Promise((resolve) => { resolveEnglish = resolve; }) : Promise.resolve(response(body.language)));
  await render("review"); await click("customer-star-5"); await click("topic-chip-haircut"); await click("generate-review-btn");
  await click("customer-lang-gu"); await finish();
  expect(node("suggested-review-text-0").textContent).toBe(texts.gu);
  await act(async () => { resolveEnglish(response("en")); }); await finish();
  expect(node("suggested-review-text-0").textContent).toBe(texts.gu);
  expect(container.textContent).not.toContain(texts.en);
});

test("changing review language keeps a manually written review and English editing controls", async () => {
  await render("review"); await click("customer-star-5"); await click("topic-chip-haircut"); await click("generate-review-btn"); await finish();
  await click("write-own-review-btn");
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
    setter.call(node("review-draft"), "My own experience stays exactly as I wrote it.");
    node("review-draft").dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("customer-lang-gu"); await finish();
  expect(node("review-draft").value).toBe("My own experience stays exactly as I wrote it.");
  expect(node("review-draft").placeholder).toMatch(/^Write your review here/);
  expect(node("customer-star-5").getAttribute("aria-checked")).toBe("true");
  expect(node("topic-chip-haircut").getAttribute("aria-pressed")).toBe("true");
  expect(node("topic-chip-haircut").textContent).toContain("હેરકટ");
});


test("storefront pages and item details open at the top without smooth scrolling", async () => {
  await render();
  window.scrollTo.mockClear();
  await click("store-tab-explore");
  expect(node("store-view-explore")).not.toBeNull();
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0, left: 0, behavior: "instant" });
  window.scrollTo.mockClear();
  await click("item-card-service");
  expect(node("store-view-item")).not.toBeNull();
  expect(window.scrollTo).toHaveBeenCalledTimes(1);
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0, left: 0, behavior: "instant" });
  window.scrollTo.mockClear();
  await render("info");
  expect(node("store-view-info")).not.toBeNull();
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0, left: 0, behavior: "instant" });
});


test("storefront attribution uses powered-by wording and gallery photos open and close", async () => {
  await render("", {...store, gallery:["https://example.test/clinic.jpg"], home_sections:[{key:"gallery",visible:true}]});
  expect(node("amperaa-attribution").textContent.trim()).toBe("Powered by Amperaa Technology and Brand Solutions");
  await click("gallery-photo-0");
  const viewer=document.querySelector('[data-testid="gallery-viewer"]');
  expect(viewer).not.toBeNull();
  expect(viewer.querySelector("img").getAttribute("src")).toBe("https://example.test/clinic.jpg");
  await act(async()=>viewer.querySelector("button").click());
  expect(document.querySelector('[data-testid="gallery-viewer"]')).toBeNull();
});


test.each([
 [{reviews:true}, ["home","review"]],
 [{reviews:true,menu_catalog:true}, ["home","review","explore"]],
 [{reviews:true,menu_catalog:true,customer_auth:true}, ["home","review","explore","account"]],
 [{reviews:true,menu_catalog:true,offers:true}, ["home","review","explore","rewards"]],
 [{reviews:true,menu_catalog:true,offers:true,customer_auth:true}, ["home","explore","review","rewards","account"]],
 [{menu_catalog:true,customer_auth:true}, ["home","explore","account"]],
])("Review position follows the global tab-count rule", (features, expected)=>{
 const tabs=navFor({features,nav_order:["review","account","home"]},key=>key);
 expect(tabs.map(tab=>tab.key)).toEqual(expected);
});
