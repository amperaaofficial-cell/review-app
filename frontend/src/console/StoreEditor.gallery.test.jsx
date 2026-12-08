import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StoreEditor from "./StoreEditor";
import { api, get } from "@/lib/api";

jest.mock("react-router-dom", () => ({ useNavigate: () => jest.fn() }));
jest.mock("@/lib/api", () => ({ api: { patch: jest.fn() }, get: jest.fn(), errMsg: (e) => e.message }));
jest.mock("@/storefront/parts", () => ({ SOCIAL_PLATFORMS: [] }));
jest.mock("@/storefront/StoreView", () => ({ StoreView: ({ store }) => <output data-testid="preview-gallery">{JSON.stringify(store.gallery)}</output> }));
jest.mock("@/console/kit", () => ({ useStore: () => ({ data: mockStore }), Field: ({ children }) => <div>{children}</div>, Toggle: () => null, Loading: () => null }));
jest.mock("@/console/v3/kitv3", () => ({ usePerms: () => ({ can: () => mockAllowed, ready: true }) }));
jest.mock("@/console/MediaInput", () => ({ MediaInput: ({ value, onChange, testid, disabled, kind, storeId, onBusyChange }) => {
  if (kind === "gallery") mockUploads[testid] = onBusyChange;
  return <input value={value || ""} disabled={disabled} data-kind={kind} data-store={storeId} onChange={(event) => onChange(event.target.value)} data-testid={testid} />;
} }));

let mockStore, mockAllowed, mockUploads, container, root, client;
const first = "https://example.test/first.jpg", second = "https://example.test/second.jpg", next = "https://example.test/new.jpg";
const node = (id) => container.querySelector(`[data-testid="${id}"]`);
const click = async (id) => act(async () => node(id).click());
const change = async (id, value) => act(async () => {
  const input = node(id);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const save = async () => act(async () => node("store-editor-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
const render = async (mode) => act(async () => root.render(<QueryClientProvider client={client}><StoreEditor storeId="store-a" mode={mode} /></QueryClientProvider>));
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  mockAllowed = true; mockUploads = {};
  mockStore = { id: "store-a", name: "Store A", slug: "store-a", features: {}, owner_permissions: { edit_profile: true, edit_branding: true }, gallery: [first, second] };
  get.mockReset().mockResolvedValue([]); api.patch.mockReset().mockResolvedValue({ data: {} });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });

test.each(["super", "owner"])("%s can replace, reorder, add and save homepage photos with live preview", async (mode) => {
  await render(mode);
  expect(container.textContent).toContain("Homepage gallery");
  expect(node("homepage-gallery-photo-0").value).toBe(first);
  expect(node("homepage-gallery-photo-0").getAttribute("data-kind")).toBe("gallery");
  expect(node("homepage-gallery-photo-0").getAttribute("data-store")).toBe("store-a");
  await change("homepage-gallery-photo-0", next);
  await click("gallery-down-0");
  await click("homepage-gallery-add");
  await change("homepage-gallery-photo-2", " https://example.test/third.jpg ");
  await click("homepage-gallery-add");
  const expected = [second, next, "https://example.test/third.jpg"];
  expect(JSON.parse(node("preview-gallery").textContent)).toEqual(expected);
  await save();
  expect(api.patch).toHaveBeenCalledWith("/stores/store-a", expect.objectContaining({ gallery: expected }));
});

test.each(["super", "owner"])("%s can remove every gallery photo", async (mode) => {
  await render(mode);
  await click("gallery-remove-0"); await click("gallery-remove-0");
  expect(JSON.parse(node("preview-gallery").textContent)).toEqual([]);
  await save();
  expect(api.patch).toHaveBeenCalledWith("/stores/store-a", expect.objectContaining({ gallery: [] }));
});

test("locked branding disables gallery controls and excludes gallery from owner saves", async () => {
  mockStore.owner_permissions.edit_branding = false;
  await render("owner");
  ["homepage-gallery-photo-0", "gallery-up-1", "gallery-down-0", "gallery-remove-0", "homepage-gallery-add"].forEach((id) => expect(node(id).disabled).toBe(true));
  await save();
  expect(api.patch.mock.calls[0][1]).not.toHaveProperty("gallery");
});

test("matrix lock also disables gallery editing while super admin keeps access", async () => {
  mockAllowed = false;
  await render("owner");
  expect(node("homepage-gallery-add").disabled).toBe(true);
  await render("super");
  expect(node("homepage-gallery-add").disabled).toBe(false);
});

test("uploads block saving and reordering until the selected photo finishes uploading", async () => {
  await render("owner");
  const onBusyChange = mockUploads["homepage-gallery-photo-0"];
  await act(async () => onBusyChange(true));
  expect(node("store-save-btn").disabled).toBe(true);
  expect(node("gallery-down-0").disabled).toBe(true);
  await save(); expect(api.patch).not.toHaveBeenCalled();
  await act(async () => onBusyChange(false));
  expect(node("store-save-btn").disabled).toBe(false);
});

test("photo count is limited to the API maximum and hidden galleries are explained", async () => {
  mockStore.gallery = Array(20).fill(first);
  mockStore.home_sections = [{ key: "gallery", visible: false }];
  await render("owner");
  expect(node("homepage-gallery-add").disabled).toBe(true);
  expect(container.textContent).toContain("This gallery is hidden on the homepage");
});
