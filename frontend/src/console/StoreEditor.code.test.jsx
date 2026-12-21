import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StoreEditor from "./StoreEditor";
import { useStore } from "@/console/kit";
import { api, get } from "@/lib/api";

jest.mock("react-router-dom", () => ({ useNavigate: () => jest.fn() }));
jest.mock("@/lib/api", () => ({ api: { patch: jest.fn(), post: jest.fn() }, get: jest.fn(), errMsg: (e) => e.message }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("@/console/kit", () => ({ useStore: jest.fn(), Field: ({ label, children }) => <label>{label}{children}</label>, Toggle: ({ checked, onChange, testid }) => <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} data-testid={testid} />, Loading: () => null }));
jest.mock("@/console/MediaInput", () => ({ MediaInput: ({ value, onChange, testid }) => <input value={value || ""} onChange={(e) => onChange(e.target.value)} data-testid={testid} /> }));
jest.mock("@/storefront/StoreView", () => ({ StoreView: () => null }));
jest.mock("@/storefront/parts", () => ({ SOCIAL_PLATFORMS: [] }));
let mockAccess = true;
jest.mock("@/console/v3/kitv3", () => ({ usePerms: () => ({ can: () => mockAccess, ready: true }) }));
let container, root, client;
const store = { id: "store-a", name: "Store A", slug: "store-a", store_code: 1001, features: {}, owner_permissions: { edit_profile: true } };
beforeEach(() => {
  mockAccess = true;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  get.mockResolvedValue([]); api.patch.mockResolvedValue({ data: store }); useStore.mockReturnValue({ data: store });
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); jest.clearAllMocks(); });
const render = async (mode) => act(async () => root.render(<QueryClientProvider client={client}><StoreEditor storeId="store-a" mode={mode} /></QueryClientProvider>));

test("matrix edit denial disables profile fields and prevents a stale form submission", async () => {
  mockAccess = false;
  await render("owner");
  expect(container.querySelector('[data-testid="store-name-input"]').disabled).toBe(true);
  expect(container.querySelector('[data-testid="store-save-btn"]').disabled).toBe(true);
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(api.patch).not.toHaveBeenCalled();
});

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

test("only Super Admin can enable Payment QR, while an enabled store can save its image link", async () => {
  await render("owner");
  expect(container.querySelector('[data-testid="feature-toggle-payment_qr"]')).toBeNull();
  expect(container.querySelector('[data-testid="store-payment-qr"]')).toBeNull();
  useStore.mockReturnValue({ data: { ...store, features: { payment_qr: true }, owner_permissions: { edit_branding: true } } });
  await render("owner");
  const field = container.querySelector('[data-testid="store-payment-qr"]');
  expect(field.type).toBe("url");
  expect(container.querySelector('[data-testid="store-payment-qr-upload"]')).toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, "https://media.example.test/qr.webp");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    const upi = container.querySelector('[data-testid="store-payment-upi-id"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(upi, "salon@test");
    upi.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(api.patch.mock.calls.at(-1)[1]).toHaveProperty("payment_qr_url", "https://media.example.test/qr.webp");
  expect(api.patch.mock.calls.at(-1)[1]).toHaveProperty("payment_upi_id", "salon@test");
  expect(api.patch.mock.calls.at(-1)[1]).not.toHaveProperty("features");

  await render("super");
  const toggle = container.querySelector('[data-testid="feature-toggle-payment_qr"]');
  expect(toggle.checked).toBe(true);
  await act(async () => toggle.click());
  expect(container.querySelector('[data-testid="store-payment-qr"]')).toBeNull();
});

test("super admin can save information-only Home, a precise map and an information poster", async () => {
  await render("super");
  await act(async () => container.querySelector('[data-testid="store-information-home"]').click());
  for (const [id, value] of [["store-map-embed-input", "https://www.google.com/maps/embed?pb=branch"], ["store-information-poster-input", "https://example.test/poster.jpg"]]) {
    await act(async () => {
      const field = container.querySelector(`[data-testid="${id}"]`);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(api.patch).toHaveBeenCalledWith("/stores/store-a", expect.objectContaining({
    information_home: true, map_embed_url: "https://www.google.com/maps/embed?pb=branch", information_poster_url: "https://example.test/poster.jpg",
  }));
});

test("the paid layout switch stays under super admin control", async () => {
  await render("owner");
  expect(container.querySelector('[data-testid="store-information-home"]')).toBeNull();
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(api.patch.mock.calls[0][1]).not.toHaveProperty("information_home");
});
