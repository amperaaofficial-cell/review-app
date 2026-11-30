import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { LiveServiceNotifications } from "./ServiceDesk";

jest.mock("@/lib/api", () => ({ api: { get: jest.fn() }, get: jest.fn(), API_BASE: "/api", errMsg: (e) => e.message }));
jest.mock("@/console/v3/kitv3", () => ({ usePerms: () => ({ can: () => true }) }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
const mockNavigate = jest.fn();
jest.mock("react-router-dom", () => ({ useNavigate: () => mockNavigate }));
let container, root, client, sources, tracks, originalAudio, originalSource;
class MockSource {
  constructor() { this.listeners = {}; this.close = jest.fn(); sources.push(this); }
  addEventListener(name, callback) { this.listeners[name] = callback; }
}
class MockAudio {
  constructor(src) { this.src = src; this.currentTime = 0; this.pause = jest.fn(); this.play = jest.fn().mockResolvedValue(); tracks.push(this); }
}
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  originalAudio = global.Audio; originalSource = global.EventSource;
  localStorage.clear(); sessionStorage.clear(); api.get.mockReset();
  mockNavigate.mockReset();
  sources = []; tracks = []; global.Audio = MockAudio; global.EventSource = MockSource;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryData(["me"], { id: "operator" });
});
afterEach(async () => {
  await act(async () => root.unmount()); client.clear(); container.remove();
  global.Audio = originalAudio; global.EventSource = originalSource;
});
const render = async (storeId = "store-a") => {
  await act(async () => root.render(<QueryClientProvider client={client}><LiveServiceNotifications storeId={storeId} /></QueryClientProvider>));
};
const emit = async (orders = [], rooms = []) => {
  await act(async () => sources[sources.length - 1].onmessage({ data: JSON.stringify({ order: { items: orders, stats: [] }, room: { items: rooms, stats: [] } }) }));
};
const click = async (testid) => { await act(async () => document.querySelector(`[data-testid="${testid}"]`).click()); };
const order = (id = "a", status = "requested") => ({ id, number: `ORD-${id}`, status, cancelled_by: status === "cancelled" ? "customer" : undefined, table: "Table 1", currency: "INR", total: 100, items: [] });

test("initial history stays silent; new order loops until explicitly acknowledged", async () => {
  await render(); await emit([order("old")]);
  expect(tracks[0].play).not.toHaveBeenCalled();
  await click("enable-service-sound"); const calls = tracks[0].play.mock.calls.length;
  await emit([order("old"), order()]);
  expect(tracks[0].loop).toBe(true); expect(tracks[0].src).toContain("order_place_audio.wav");
  expect(tracks[0].play.mock.calls.length).toBeGreaterThan(calls);
  expect(document.querySelector('[data-testid="service-sound-alert"]').textContent).toContain("1 unacknowledged alert");
  await emit([order("old"), order("a", "accepted")]);
  expect(document.querySelector('[data-testid="stop-service-sound"]')).not.toBeNull();
  await click("stop-service-sound");
  expect(tracks[0].pause).toHaveBeenCalled(); expect(tracks[0].currentTime).toBe(0);
  expect(document.querySelector('[data-testid="service-sound-alert"]')).toBeNull();
  const stoppedCalls = tracks[0].play.mock.calls.length; await emit([order("old"), order("a", "accepted")]);
  expect(tracks[0].play.mock.calls.length).toBe(stoppedCalls);
  await emit([order("old"), order("a", "accepted"), order("b")]);
  expect(tracks[0].play.mock.calls.length).toBeGreaterThan(stoppedCalls);
});

test("cancellation replaces the placement sound and repeating snapshots do not repeat acknowledged alerts", async () => {
  await render(); await emit([]); await click("enable-service-sound"); await emit([order()]);
  const cancellationCalls = tracks[1].play.mock.calls.length;
  await emit([order("a", "cancelled")]);
  expect(tracks[1].src).toContain("order_cancel_audio.wav"); expect(tracks[0].loop).toBe(true);
  expect(tracks[1].play.mock.calls.length).toBeGreaterThan(cancellationCalls);
  expect(document.querySelector('[data-testid="stop-service-sound"]').textContent).toBe("Mark as read & view");
  expect(document.querySelector('[data-testid="service-sound-alert"]').textContent).toContain("2 unacknowledged alerts");
  await click("stop-service-sound"); const calls = tracks[0].play.mock.calls.length;
  await emit([order("a", "cancelled")]); expect(tracks[0].play.mock.calls.length).toBe(calls);
});

test("room booking cancellations also ring, including requests first seen already cancelled", async () => {
  await render(); await emit([]); await click("enable-service-sound");
  await emit([], [order("room-a", "cancelled")]);
  expect(tracks[1].src).toContain("order_cancel_audio.wav");
  expect(document.querySelector('[data-testid="service-sound-alert"]').textContent).toContain("cancellation");
});

test.each(["operator", undefined])("staff/admin and unknown cancellations stay silent (%s)", async (actor) => {
  await render(); await emit([order("existing", "accepted")]); await click("enable-service-sound");
  const calls = tracks[1].play.mock.calls.length;
  await emit([{ ...order("existing", "cancelled"), cancelled_by: actor }]);
  expect(tracks[1].play.mock.calls.length).toBe(calls);
  expect(document.querySelector('[data-testid="service-sound-alert"]')).toBeNull();
});

test("global booking popup shows details, can be silenced, and rings again for the next request", async () => {
  await render(); await emit([]); await click("enable-service-sound");
  await emit([], [{ ...order("room-a"), table: null, name: "Guest One", items: [{ name: "Deluxe room", quantity: 1 }], check_in: "2026-12-01", check_out: "2026-12-02", guests: 2 }]);
  const popup = document.querySelector('[data-testid="service-sound-alert"]');
  expect(popup.getAttribute("role")).toBe("dialog");
  expect(popup.textContent).toContain("New room booking");
  expect(popup.textContent).toContain("Guest One");
  expect(popup.textContent).toContain("2026-12-01 to 2026-12-02");
  await click("silence-service-sound");
  expect(popup.textContent).toContain("Sound is silent");
  expect(tracks[0].pause).toHaveBeenCalled();
  const calls = tracks[0].play.mock.calls.length;
  await emit([order("next")], [{ ...order("room-a"), table: null }]);
  expect(tracks[0].play.mock.calls.length).toBeGreaterThan(calls);
  await click("stop-service-sound");
  expect(document.querySelector('[data-testid="service-sound-alert"]')).toBeNull();
  expect(mockNavigate).toHaveBeenCalledWith("/admin/orders");
});

test("popup shows catalog images without payment details and requires explicit acknowledgement", async () => {
  await render(); await emit([]);
  await emit([{ ...order(), version: 3, items: [{ name: "Tea", quantity: 2, image_url: "https://example.com/tea.jpg" }] }]);
  const popup = document.querySelector('[data-testid="service-sound-alert"]');
  expect(popup.querySelector('img').getAttribute("src")).toBe("https://example.com/tea.jpg");
  expect(popup.textContent).not.toContain("₹");
  expect(popup.querySelectorAll("input")).toHaveLength(1);
  await act(async () => popup.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(document.querySelector('[data-testid="service-sound-alert"]')).not.toBeNull();
  const overlay = document.querySelector('[data-state="open"].backdrop-blur-sm');
  await act(async () => overlay?.dispatchEvent(new Event("pointerdown", { bubbles: true })));
  expect(document.querySelector('[data-testid="service-sound-alert"]')).not.toBeNull();
  await click("stop-service-sound");
  expect(mockNavigate).toHaveBeenCalledWith("/admin/orders");
});

test.each([["order", "accepted", "Accept order"], ["room", "confirmed", "Confirm booking"], ["order", "cancelled", "Cancel"]])("%s popup submits %s using the live version", async (kind, next, label) => {
  api.patch = jest.fn().mockResolvedValue({});
  await render(); await emit([]);
  const request = { ...order(), version: 4 };
  await emit(kind === "order" ? [request] : [], kind === "room" ? [request] : []);
  const popup = document.querySelector('[data-testid="service-sound-alert"]');
  await act(async () => [...popup.querySelectorAll("button")].find((button) => button.textContent === label).click());
  expect(api.patch).toHaveBeenCalledWith("/stores/store-a/service-requests/a", { status: next, version: 4, note: "" });
  expect(document.querySelector('[data-testid="service-sound-alert"]')).toBeNull();
});

test("blocked playback preserves the alert and lets the operator resume sound", async () => {
  await render(); await emit([]); await click("enable-service-sound");
  tracks[0].play.mockRejectedValueOnce(new Error("Autoplay blocked")); await emit([order()]);
  expect(document.querySelector('[data-testid="enable-service-sound"]').textContent).toContain("Resume sound");
  expect(document.querySelector('[data-testid="stop-service-sound"]')).not.toBeNull();
  await click("enable-service-sound"); expect(document.querySelector('[data-testid="enable-service-sound"]')).toBeNull();
});

test("store switching and access revocation stop audio and clear pending alerts", async () => {
  await render(); await emit([]); await click("enable-service-sound"); await emit([order()]);
  await render("store-b"); expect(tracks[0].pause).toHaveBeenCalled(); expect(sources[0].close).toHaveBeenCalled();
  expect(document.querySelector('[data-testid="service-sound-alert"]')).toBeNull();
  expect(document.querySelector('[data-testid="enable-service-sound"]')).not.toBeNull();
  await click("enable-service-sound");
  await emit([]); await emit([order("b")]);
  await act(async () => sources[1].listeners.revoked());
  expect(tracks[2].pause).toHaveBeenCalled(); expect(document.querySelector('[data-testid="service-sound-alert"]')).toBeNull();
});


test("sound preference and unacknowledged alarms restore after a console reload", async () => {
  await render(); await emit([]); await click("enable-service-sound"); await emit([order()]);
  expect(JSON.parse(localStorage.getItem("amp_service_sound_operator:store-a"))).toBe("enabled");
  await act(async () => root.unmount()); root = createRoot(container); await render();
  expect(tracks[2].muted).toBe(false);
  expect(tracks[2].play).toHaveBeenCalled();
  expect(document.querySelector('[data-testid="service-sound-alert"]')).not.toBeNull();
  expect(document.querySelector('[data-testid="enable-service-sound"]')).toBeNull();
});

test("orders received while hidden ring without returning to the console tab", async () => {
  await render(); await emit([]); await click("enable-service-sound");
  const visibility = jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const calls = tracks[0].play.mock.calls.length; await emit([order()]);
  expect(tracks[0].play.mock.calls.length).toBeGreaterThan(calls);
  expect(tracks[0].src).toContain("order_place_audio.wav");
  await emit([order("a", "cancelled")]); expect(tracks[1].src).toContain("order_cancel_audio.wav");
  visibility.mockRestore();
});

test("explicit mute is remembered and does not automatically enable on a store change", async () => {
  await render(); await emit([]); await click("enable-service-sound"); await click("disable-service-sound");
  expect(JSON.parse(localStorage.getItem("amp_service_sound_operator:store-a"))).toBe("disabled");
  await render("store-b"); expect(tracks[2].play).not.toHaveBeenCalled();
  await emit([]); await emit([order("b")]); expect(tracks[2].play).not.toHaveBeenCalled();
});

test("new operators must explicitly enable sound; unrelated gestures do not opt them in", async () => {
  const listen = jest.spyOn(document, "addEventListener"); await render();
  const unlock = listen.mock.calls.find(([name]) => name === "pointerdown")[1];
  await act(async () => unlock({ isTrusted: true, target: document.body }));
  expect(tracks[0].play).not.toHaveBeenCalled();
  expect(document.querySelector('[data-testid="enable-service-sound"]')).not.toBeNull(); listen.mockRestore();
});

test("stream disconnect uses background polling and the same alarm acknowledgement", async () => {
  await render(); await emit([]); await click("enable-service-sound");
  api.get.mockImplementation((url, config) => Promise.resolve({ data: { items: config.params.kind === "order" ? [order()] : [], stats: [] } }));
  await act(async () => sources[0].onerror());
  expect(api.get).toHaveBeenCalledWith("/stores/store-a/service-requests", { params: { kind: "order", live: true } });
  expect(document.querySelector('[data-testid="service-sound-alert"]')).not.toBeNull();
  expect(tracks[0].src).toContain("order_place_audio.wav");
});


test("explicit sound setup requests notification permission without delaying audible activation", async () => {
  const original = global.Notification;
  global.Notification = { permission: "default", requestPermission: jest.fn().mockResolvedValue("granted") };
  try {
    await render(); expect(global.Notification.requestPermission).not.toHaveBeenCalled();
    await click("enable-service-sound");
    expect(global.Notification.requestPermission).toHaveBeenCalledTimes(1);
    expect(tracks[0].muted).toBe(false);
    expect(document.querySelector('[data-testid="disable-service-sound"]')).not.toBeNull();
  } finally { global.Notification = original; }
});
