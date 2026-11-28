import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ServiceBilling, { billingAmounts } from "./ServiceBilling";
import { api } from "@/lib/api";

jest.mock("@/lib/api", () => ({ api: { patch: jest.fn() }, errMsg: (e) => e.message }));
jest.mock("sonner", () => ({ toast: { error: jest.fn() } }));
let container, root;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  api.patch.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const room = { id: "room-a", kind: "room", status: "confirmed", total: 15000, original_total: 18000, paid_amount: 2000, version: 3 };
const render = async (r = room, saved = jest.fn()) => {
  await act(async () => root.render(<ServiceBilling request={r} storeId="store-a" store={{ currency: "INR" }} onSaved={saved} onBusy={jest.fn()} />));
};
const input = async (label, value) => {
  const el = container.querySelector(`[aria-label="${label}"]`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
test("room billing submits agreed charge and cumulative payment with concurrency version", async () => {
  api.patch.mockResolvedValue({}); const saved = jest.fn(); await render(room, saved);
  await input("Agreed room charge", "12500.50"); await input("Net amount paid", "10000"); await input("Billing reason", "Cash payment and discount agreed");
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(api.patch).toHaveBeenCalledWith("/stores/store-a/service-requests/room-a/billing", {
    version: 3, total: "12500.50", paid_amount: "10000", note: "Cash payment and discount agreed",
  });
  expect(saved).toHaveBeenCalled();
});
test("food order only exposes payment recording", async () => {
  await render({ ...room, kind: "order", status: "accepted" });
  expect(container.querySelector('[aria-label="Agreed room charge"]')).toBeNull();
  expect(container.querySelector('[aria-label="Net amount paid"]')).not.toBeNull();
});
test("cancelled room exposes refund recording without charge edits", async () => {
  await render({ ...room, status: "cancelled" });
  expect(container.querySelector('[aria-label="Agreed room charge"]')).toBeNull();
  expect(billingAmounts({ ...room, status: "cancelled" })).toEqual({ charge: 0, paid: 2000, due: 0, refund: 2000 });
});
test("partial payments and overpayments keep due and refund separate", () => {
  expect(billingAmounts(room)).toEqual({ charge: 15000, paid: 2000, due: 13000, refund: 0 });
  expect(billingAmounts({ ...room, paid_amount: 16000 })).toEqual({ charge: 15000, paid: 16000, due: 0, refund: 1000 });
});
test("failed save retains the entered values and reports the server error", async () => {
  api.patch.mockRejectedValue(new Error("Another team member updated this request")); await render();
  await input("Agreed room charge", "14000"); await input("Billing reason", "Rate agreed");
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(container.querySelector('[role="alert"]').textContent).toContain("Another team member");
  expect(container.querySelector('[aria-label="Agreed room charge"]').value).toBe("14000");
});
