import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ServiceCountBadge from "./ServiceCountBadge";
import { get } from "@/lib/api";
jest.mock("@/lib/api", () => ({ get: jest.fn() }));
let container, root, client;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true; container = document.createElement("div"); document.body.appendChild(container);
  root = createRoot(container); client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }); get.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
const render = async (kind, storeId = "store-a", collapsed = false) => {
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceCountBadge storeId={storeId} kind={kind} collapsed={collapsed} /></QueryClientProvider>));
  await act(async () => { await new Promise(r => setTimeout(r, 20)); });
};
test.each(["order", "room"])("%s badge counts all active requests and follows live cache changes", async kind => {
  get.mockResolvedValue({ stats: [{ _id: "requested", count: 4 }, { _id: "confirmed", count: 9 }, { _id: "cancelled", count: 20 }, { _id: "delivered", count: 3 }] }); await render(kind);
  expect(container.textContent).toBe("13"); expect(container.firstChild.dataset.serviceTone).toBe("new");
  await act(async () => client.setQueryData(["services", "store-a", kind], { stats: [{ _id: "confirmed", count: 13 }] }));
  await act(async () => { await new Promise(r => setTimeout(r, 20)); });
  expect(container.textContent).toBe("13"); expect(container.firstChild.dataset.serviceTone).toBe(kind === "room" ? "confirmed" : "new");
  await act(async () => client.setQueryData(["services", "store-a", kind], { stats: [{ _id: "completed", count: 13 }] }));
  await act(async () => { await new Promise(r => setTimeout(r, 20)); });
  expect(container.innerHTML).toBe("");
});
test("room highlight follows requested, confirmed, checked-in, and completed lifecycle", async () => {
  get.mockResolvedValue({ stats: [{ _id: "requested", count: 1 }, { _id: "checked_in", count: 2 }] }); await render("room");
  expect(container.firstChild.dataset.serviceTone).toBe("new");
  for (const [status, tone] of [["confirmed", "confirmed"], ["checked_in", "checked-in"]]) {
    await act(async () => client.setQueryData(["services", "store-a", "room"], { stats: [{ _id: status, count: 1 }] }));
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(container.firstChild.dataset.serviceTone).toBe(tone);
  }
});
test("switching stores never displays the previous store count", async () => {
  get.mockImplementation(url => Promise.resolve({ stats: [{ _id: "requested", count: url.includes("store-b") ? 2 : 8 }] }));
  await render("room"); expect(container.textContent).toBe("8"); await render("room", "store-b", true);
  expect(container.textContent).toBe("2"); expect(container.firstChild.className).toContain("absolute");
});
test("errors do not invent a count", async () => { get.mockRejectedValue(new Error("No access")); await render("order"); expect(container.innerHTML).toBe(""); });
