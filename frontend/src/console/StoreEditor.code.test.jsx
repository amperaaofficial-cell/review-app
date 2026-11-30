import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StoreEditor from "./StoreEditor";
import { useStore } from "@/console/kit";
import { api, get } from "@/lib/api";

jest.mock("react-router-dom", () => ({ useNavigate: () => jest.fn() }));
jest.mock("@/lib/api", () => ({ api: { patch: jest.fn(), post: jest.fn() }, get: jest.fn(), errMsg: (e) => e.message }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("@/console/kit", () => ({ useStore: jest.fn(), Field: ({ label, children }) => <label>{label}{children}</label>, Toggle: () => null, Loading: () => null }));
jest.mock("@/console/MediaInput", () => ({ MediaInput: () => null }));
jest.mock("@/storefront/StoreView", () => ({ StoreView: () => null }));
jest.mock("@/storefront/parts", () => ({ SOCIAL_PLATFORMS: [] }));
let container, root, client;
const store = { id: "store-a", name: "Store A", slug: "store-a", store_code: 1001, features: {}, owner_permissions: { edit_profile: true } };
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  get.mockResolvedValue([]); api.patch.mockResolvedValue({ data: store }); useStore.mockReturnValue({ data: store });
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); jest.clearAllMocks(); });
const render = async (mode) => act(async () => root.render(<QueryClientProvider client={client}><StoreEditor storeId="store-a" mode={mode} /></QueryClientProvider>));

test("super admin sees and edits the store code, submitting it as a number", async () => {
  await render("super");
  const input = container.querySelector('[data-testid="store-code-input"]');
  expect(input.value).toBe("1001");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "2345");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(api.patch).toHaveBeenCalledWith("/stores/store-a", expect.objectContaining({ store_code: 2345 }));
});

test("store admins cannot see or submit the store code field", async () => {
  await render("owner");
  expect(container.querySelector('[data-testid="store-code-input"]')).toBeNull();
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(api.patch).toHaveBeenCalledTimes(1);
  expect(api.patch.mock.calls[0][1]).not.toHaveProperty("store_code");
});
