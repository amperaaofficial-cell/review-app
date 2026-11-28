import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LiveServiceNotifications } from "./ServiceDesk";

jest.mock("@/lib/api", () => ({ api: { get: jest.fn() }, get: jest.fn(), API_BASE: "/api", errMsg: (e) => e.message }));
jest.mock("@/console/v3/kitv3", () => ({ usePerms: () => ({ can: () => true }) }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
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
  sources = []; tracks = []; global.Audio = MockAudio; global.EventSource = MockSource;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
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
const order = (id = "a", status = "requested") => ({ id, number: `ORD-${id}`, status, table: "Table 1", currency: "INR", total: 100, items: [] });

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
  await emit([order("a", "cancelled")]);
  expect(tracks[0].src).toContain("order_cancel_audio.wav"); expect(tracks[0].loop).toBe(true);
  expect(document.querySelector('[data-testid="service-sound-alert"]').textContent).toContain("2 unacknowledged alerts");
  await click("stop-service-sound"); const calls = tracks[0].play.mock.calls.length;
  await emit([order("a", "cancelled")]); expect(tracks[0].play.mock.calls.length).toBe(calls);
});

test("room booking cancellations also ring, including requests first seen already cancelled", async () => {
  await render(); await emit([]); await click("enable-service-sound");
  await emit([], [order("room-a", "cancelled")]);
  expect(tracks[0].src).toContain("order_cancel_audio.wav");
  expect(document.querySelector('[data-testid="service-sound-alert"]').textContent).toContain("cancellation");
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
  await emit([]); await click("enable-service-sound"); await emit([order("b")]);
  await act(async () => sources[1].listeners.revoked());
  expect(tracks[1].pause).toHaveBeenCalled(); expect(document.querySelector('[data-testid="service-sound-alert"]')).toBeNull();
});
