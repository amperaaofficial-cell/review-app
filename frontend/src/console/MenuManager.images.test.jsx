import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MenuManager from "./MenuManager";
import { api, get } from "@/lib/api";

jest.mock("@/lib/api", () => ({ api: { patch: jest.fn(), post: jest.fn() }, get: jest.fn(), errMsg: (e) => e.message }));
jest.mock("@/console/v3/kitv3", () => ({ usePerms: () => ({ ready: true, can: () => true }) }));
jest.mock("@/storefront/hooks", () => ({ money: () => "" }));
jest.mock("@/console/SearchableSelect", () => ({ __esModule: true, default: (props) => <select {...props} /> }));
jest.mock("@/console/MediaInput", () => ({ MediaInput: ({ value, onChange, testid }) => <input value={value || ""} onChange={(e) => onChange(e.target.value)} data-testid={testid} /> }));
jest.mock("@/console/kit", () => ({
  Loading: () => null, Empty: () => null, Badge: () => null,
  TableWrap: ({ children }) => <div>{children}</div>, Field: ({ children }) => <div>{children}</div>,
  Modal: ({ open, children }) => open ? <div>{children}</div> : null,
  Toggle: ({ checked, onChange }) => <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />,
}));

const old = "https://example.test/old.jpg", next = "https://example.test/new.jpg";
let container, root, client, items;
const node = (id) => container.querySelector(`[data-testid="${id}"]`);
const settle = async () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
const click = async (id) => { await act(async () => node(id).click()); await settle(); };
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  items = [0, 1].map((sort) => ({ id: `item-${sort}`, name: `Item ${sort}`, sort, available: true, active: true,
    image_url: "https://example.test/outdated-legacy.jpg", images: [{ url: old }, { url: "https://example.test/side.jpg" }] }));
  get.mockReset().mockImplementation(() => Promise.resolve({ categories: [], items }));
  api.patch.mockReset().mockImplementation(() => {
    items = [{ ...items[0], image_url: next, images: [{ url: next }, items[0].images[1]] }, items[1]];
    return Promise.resolve({ data: items[0] });
  });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
const render = async () => {
  await act(async () => root.render(<QueryClientProvider client={client}><MenuManager storeId="store-a" store={{ features: { menu_catalog: true } }} /></QueryClientProvider>));
  await settle();
};

test("editor uses the application cover, saves its replacement, and refreshes both catalog views", async () => {
  const invalidate = jest.spyOn(client, "invalidateQueries");
  await render();
  expect(node("menu-item-row-item-0").querySelector("img").getAttribute("src")).toBe(old);
  await click("menu-item-edit-item-0");
  const image = node("menu-item-image-input");
  expect(image.value).toBe(old);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(image, next);
    image.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => node("menu-item-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await settle();
  expect(api.patch).toHaveBeenCalledWith("/stores/store-a/menu/items/item-0", expect.objectContaining({ image_url: next }));
  expect(node("menu-item-row-item-0").querySelector("img").getAttribute("src")).toBe(next);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["menu", "store-a"] });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["menu-v3", "store-a"] });
});

test("moving items does not resubmit stale cover or gallery fields", async () => {
  await render();
  await click("menu-item-down-item-0");
  expect(api.patch).toHaveBeenCalledTimes(2);
  api.patch.mock.calls.forEach(([, body]) => {
    expect(Object.keys(body).sort()).toEqual(["name", "sort"]);
  });
});
