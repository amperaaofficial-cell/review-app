import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReviewRemaining, StoresList } from "./Stores";
import { get, api } from "@/lib/api";

jest.mock("react-router-dom", () => { global.TextEncoder = require("util").TextEncoder; return jest.requireActual("react-router"); });
jest.mock("@/lib/api", () => ({ get: jest.fn(), api: { patch: jest.fn() }, fmtDate: () => "—", errMsg: (e) => e.message }));
jest.mock("@/console/StoreEditor", () => () => null);
jest.mock("@/console/Analytics", () => ({ StoreAnalytics: () => null }));
jest.mock("@/console/MenuManager", () => () => null);
jest.mock("@/console/QrCodes", () => () => null);
jest.mock("@/console/StampsManager", () => () => null);
jest.mock("@/console/StoreReviews", () => () => null);

let container, root, client;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  get.mockReset();
  api.patch.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
const render = async (children) => {
  await act(async () => { root.render(<QueryClientProvider client={client}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider>); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
};

test.each([[100,100,"#059669"],[50,100,"#CA8A04"],[20,100,"#DC2626"],[0,100,"#DC2626"],[0,0,"#DC2626"]])("shows %i of %i available with the correct remaining ring and color", async (available,total,color) => {
  await render(<ReviewRemaining store={{ id: "alpha", name: "Alpha", review_available: available, review_total: total }} />);
  const percentage = total ? available/total*100 : 0;
  expect(container.textContent).toContain(`${percentage}% remaining`);
  const ring = container.querySelectorAll("circle")[1];
  expect(ring.getAttribute("stroke")).toBe(color);
  expect(ring.getAttribute("stroke-dasharray")).toBe(`${percentage} 100`);
  expect(container.querySelector("a").getAttribute("href")).toBe("/super/review-analytics/stores/alpha");
  if (!total) expect(container.textContent).toContain("No eligible reviews");
});

test("Stores toggles low-review sorting in place, preserves filters and resets pagination", async () => {
  get.mockResolvedValue({ items: [{ id:"empty", name:"Empty", slug:"empty", status:"active", review_total:0, review_available:0 }], total:41 });
  await render(<StoresList />);
  expect(container.textContent).toContain("Reviews remaining");
  expect(container.textContent).toContain("No eligible reviews");
  const input = container.querySelector('[data-testid="stores-search"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"empty");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve,20)); });
  await act(async () => container.querySelector('[data-testid="pager-next"]').click());
  expect(get).toHaveBeenLastCalledWith("/super/stores", { q:"empty",status:"active",page:2,size:20,sort:"newest" });
  const toggle = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Low reviews first");
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  expect(get).toHaveBeenLastCalledWith("/super/stores", { q:"empty",status:"active",page:1,size:20,sort:"reviews_remaining" });
  expect(container.querySelector('[data-testid="page-title"]').textContent).toBe("Stores");
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
  expect(get).toHaveBeenLastCalledWith("/super/stores", { q:"empty",status:"active",page:1,size:20,sort:"newest" });
  expect(container.querySelector('a[href="/super/templates"]')).toBeNull();
  expect(container.querySelector('[data-testid="stores-status-view-toggle"]').textContent).toBe("Suspended stores");
});

test("regular stores retain newest-first order and offer an in-place low-review button", async () => {
  get.mockResolvedValue({ items:[], total:0 });
  await render(<StoresList />);
  expect(get).toHaveBeenCalledWith("/super/stores", { q:"",status:"active",page:1,size:20,sort:"newest" });
  expect(container.querySelector('a[href*="low-review-stores"]')).toBeNull();
  expect(Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Low reviews first").getAttribute("aria-pressed")).toBe("false");
});

test("Stores displays the four-digit code and accepts it in the existing search", async () => {
  get.mockResolvedValue({ items: [{ id: "coded", name: "Coded store", slug: "coded", store_code: 1001, status: "active", review_total: 0, review_available: 0 }], total: 1 });
  await render(<StoresList />);
  expect(container.querySelector('[data-testid="store-code-coded"]').textContent).toBe("1001");
  const input = container.querySelector('[data-testid="stores-search"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "1001");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(get).toHaveBeenLastCalledWith("/super/stores", { q: "1001", status: "active", page: 1, size: 20, sort: "newest" });
});


test("active and suspended views stay separate and switching resets pagination", async () => {
  const stores = [
    { id:"alpha", name:"Active shop", slug:"alpha", status:"active", review_total:0, review_available:0 },
    { id:"beta", name:"Suspended shop", slug:"beta", status:"suspended", review_total:0, review_available:0 },
  ];
  get.mockImplementation(async (url, params) => ({ items:stores.filter(s => s.status === params.status), total:41 }));
  await render(<StoresList />);
  expect(container.querySelector('[data-testid="store-row-alpha"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="store-row-beta"]')).toBeNull();
  await act(async () => container.querySelector('[data-testid="pager-next"]').click());
  expect(get).toHaveBeenLastCalledWith("/super/stores", expect.objectContaining({status:"active",page:2}));
  await act(async () => container.querySelector('[data-testid="stores-status-view-toggle"]').click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve,20)); });
  expect(get).toHaveBeenLastCalledWith("/super/stores", expect.objectContaining({status:"suspended",page:1}));
  expect(container.querySelector('[data-testid="page-title"]').textContent).toBe("Suspended stores");
  expect(container.querySelector('[data-testid="store-row-alpha"]')).toBeNull();
  expect(container.querySelector('[data-testid="store-row-beta"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="store-toggle-status-beta"]').textContent).toBe("Activate");
  await act(async () => container.querySelector('[data-testid="stores-status-view-toggle"]').click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve,20)); });
  expect(get).toHaveBeenLastCalledWith("/super/stores", expect.objectContaining({status:"active",page:1}));
  expect(container.querySelector('[data-testid="store-row-beta"]')).toBeNull();
});

test("suspending and activating moves a store out of the current status view", async () => {
  const store = { id:"alpha", name:"Alpha", slug:"alpha", status:"active", review_total:0, review_available:0 };
  get.mockImplementation(async (url, params) => {
    const items = store.status === params.status ? [{...store}] : [];
    return {items,total:items.length};
  });
  api.patch.mockImplementation(async (url, body) => { store.status = body.status; return {data:{...store}}; });
  await render(<StoresList />);
  await act(async () => container.querySelector('[data-testid="store-toggle-status-alpha"]').click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve,20)); });
  expect(api.patch).toHaveBeenLastCalledWith("/stores/alpha",{status:"suspended"});
  expect(container.querySelector('[data-testid="store-row-alpha"]')).toBeNull();
  await act(async () => container.querySelector('[data-testid="stores-status-view-toggle"]').click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve,20)); });
  expect(container.querySelector('[data-testid="store-toggle-status-alpha"]').textContent).toBe("Activate");
  await act(async () => container.querySelector('[data-testid="store-toggle-status-alpha"]').click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve,20)); });
  expect(api.patch).toHaveBeenLastCalledWith("/stores/alpha",{status:"active"});
  expect(container.querySelector('[data-testid="store-row-alpha"]')).toBeNull();
  await act(async () => container.querySelector('[data-testid="stores-status-view-toggle"]').click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve,20)); });
  expect(container.querySelector('[data-testid="store-row-alpha"]')).not.toBeNull();
});
