import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { Permissions } from "./V3";
import { api } from "@/lib/api";

jest.mock("@/lib/api", () => ({ api: { patch: jest.fn(), put: jest.fn() } }));
jest.mock("@/console/OrderingControls", () => () => null);
jest.mock("@/console/ServiceDesk", () => ({ __esModule: true, default: () => null, LiveServiceNotifications: () => null }));
jest.mock("@/console/v3/Catalogs", () => () => null);
jest.mock("@/console/v3/Engage", () => ({}));
jest.mock("@/console/v3/Setup", () => ({}));

const actions = ["view", "create", "edit", "delete", "publish", "unpublish", "import", "export", "share", "configure", "manage"];
const schema = { features: ["reviews"], modules: { profile: {}, branding: {}, reviews: {} }, actions };
let container, root, onSaved, store;
const node = (id) => container.querySelector(`[data-testid="${id}"]`);
const checked = (module, action) => node(`perm-${module}-${action}`).getAttribute("aria-checked") === "true";
const click = async (id) => act(async () => node(id).click());

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  onSaved = jest.fn();
  store = { id: "store-a", features: { reviews: true }, action_permissions: { profile: { delete: false }, reviews: { edit: false } } };
  api.patch.mockReset().mockResolvedValue({ data: {} });
  api.put.mockReset().mockResolvedValue({ data: {} });
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const render = async () => act(async () => root.render(<Permissions store={store} schema={schema} onSaved={onSaved} />));

test("View switches the entire module off and on, preserving other modules and features", async () => {
  const original = JSON.parse(JSON.stringify(store));
  await render();
  expect(node("perm-profile-view").getAttribute("role")).toBe("switch");
  expect(container.querySelector('input[type="checkbox"]')).toBeNull();
  expect(checked("profile", "delete")).toBe(false);
  await click("perm-profile-view");
  actions.forEach((action) => expect(checked("profile", action)).toBe(false));
  expect(checked("reviews", "view")).toBe(true);
  expect(checked("reviews", "edit")).toBe(false);
  expect(node("feat-reviews").getAttribute("aria-checked")).toBe("true");
  await click("perm-save");
  expect(api.put).toHaveBeenLastCalledWith("/super/stores/store-a/permissions", {
    action_permissions: { profile: Object.fromEntries(actions.map((action) => [action, false])), branding: Object.fromEntries(actions.map((action) => [action, false])), reviews: { edit: false } },
  });
  await click("perm-profile-view");
  actions.forEach((action) => expect(checked("profile", action)).toBe(true));
  await click("perm-save");
  expect(api.put).toHaveBeenLastCalledWith("/super/stores/store-a/permissions", {
    action_permissions: { profile: {}, branding: {}, reviews: { edit: false } },
  });
  expect(api.patch).toHaveBeenLastCalledWith("/stores/store-a", { features: { reviews: true } });
  expect(onSaved).toHaveBeenCalledTimes(2);
  expect(store).toEqual(original);
});

test.each(actions.filter((action) => action !== "view"))("%s changes only its own permission", async (action) => {
  store.action_permissions = {};
  await render();
  await click(`perm-profile-${action}`);
  actions.forEach((other) => expect(checked("profile", other)).toBe(other !== action));
  actions.forEach((other) => expect(checked("reviews", other)).toBe(true));
  await click("perm-save");
  expect(api.put).toHaveBeenLastCalledWith("/super/stores/store-a/permissions", {
    action_permissions: { profile: { [action]: false }, branding: { [action]: false } },
  });
  await click(`perm-profile-${action}`);
  actions.forEach((other) => expect(checked("profile", other)).toBe(true));
});

test("existing branding locks are visible in the combined row and are updated together", async () => {
  store.action_permissions = { branding: { view: false, edit: false } };
  await render();
  expect(container.textContent).toContain("Profile & branding");
  expect(node("perm-branding-view")).toBeNull();
  expect(checked("profile", "view")).toBe(false);
  await click("perm-profile-view");
  await click("perm-save");
  expect(api.put).toHaveBeenLastCalledWith("/super/stores/store-a/permissions", { action_permissions: { profile: {}, branding: {} } });
});
