import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OrderingControls from "./OrderingControls";
import { api, get } from "@/lib/api";
import { toast } from "sonner";

let mockView = true, mockManage = true;
jest.mock("@/console/v3/kitv3", () => ({ usePerms: () => ({ can: (_, action) => action === "view" ? mockView : mockManage }) }));
jest.mock("@/lib/api", () => ({ get: jest.fn(), api: { patch: jest.fn() }, errMsg: (error) => error.message }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
let container, root, client, state;
const node = (id) => container.querySelector(`[data-testid="${id}"]`);
const settle = async () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
const render = async (storeId = "store-a") => { await act(async () => root.render(<QueryClientProvider client={client}><OrderingControls storeId={storeId} /></QueryClientProvider>)); await settle(); };
const click = async (id) => { await act(async () => node(id).click()); await settle(); };
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true; mockView = true; mockManage = true;
  state = { ordering_enabled: true, availability: { order: true, room: true }, tables: [{ id: "table-a", label: "Table 1", code: "TABLE1", active: true, ordering_enabled: true }, { id: "table-b", label: "Table 2", code: "TABLE2", active: true, ordering_enabled: false }] };
  get.mockReset(); api.patch.mockReset(); toast.error.mockClear();
  get.mockImplementation(() => Promise.resolve(JSON.parse(JSON.stringify(state))));
  api.patch.mockImplementation((url, body) => { if (url.includes("/tables/")) state.tables.find((table) => url.endsWith(table.id)).ordering_enabled = body.enabled; else state.ordering_enabled = body.enabled; return Promise.resolve({ data: { ordering_enabled: body.enabled } }); });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });

test("global pause and reopen keep each table setting", async () => {
  await render(); await click("store-ordering-switch");
  expect(api.patch).toHaveBeenLastCalledWith("/stores/store-a/ordering-controls", { enabled: false });
  expect(node("store-ordering-switch").getAttribute("aria-checked")).toBe("false");
  expect(node("table-ordering-table-a").getAttribute("aria-checked")).toBe("true");
  expect(node("table-ordering-table-b").getAttribute("aria-checked")).toBe("false");
  await click("store-ordering-switch");
  expect(node("store-ordering-switch").getAttribute("aria-checked")).toBe("true");
  expect(node("table-ordering-table-b").getAttribute("aria-checked")).toBe("false");
});

test("each table switch is scoped to its store and QR", async () => {
  await render(); await click("table-ordering-table-a");
  expect(api.patch).toHaveBeenCalledWith("/stores/store-a/ordering-controls/tables/table-a", { enabled: false });
  expect(state.ordering_enabled).toBe(true);
  expect(node("table-ordering-table-a").getAttribute("aria-checked")).toBe("false");
});

test("staff without view permission do not fetch or see controls", async () => {
  mockView = false; mockManage = false; await render();
  expect(get).not.toHaveBeenCalled(); expect(node("ordering-controls")).toBeNull();
});

test("view-only permission disables every switch", async () => {
  mockManage = false; await render();
  expect(node("store-ordering-switch").disabled).toBe(true);
  expect(node("table-ordering-table-a").disabled).toBe(true);
  await click("store-ordering-switch"); expect(api.patch).not.toHaveBeenCalled();
});

test("failed updates keep the actual setting and show the server error", async () => {
  await render(); api.patch.mockRejectedValue(new Error("Permission revoked")); await click("store-ordering-switch");
  expect(node("store-ordering-switch").getAttribute("aria-checked")).toBe("true");
  expect(toast.error).toHaveBeenCalledWith("Permission revoked");
});

test("switching stores fetches and updates the selected store only", async () => {
  await render(); await render("store-b"); await click("store-ordering-switch");
  expect(get).toHaveBeenLastCalledWith("/stores/store-b/ordering-controls");
  expect(api.patch).toHaveBeenLastCalledWith("/stores/store-b/ordering-controls", { enabled: false });
});
