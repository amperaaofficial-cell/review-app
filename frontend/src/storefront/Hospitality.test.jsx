import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, get } from "@/lib/api";
import { ServiceProvider, ServiceBar, ItemServiceAction, CatalogServiceAction, ServiceHistory } from "./Hospitality";
import { RequestTracker } from "./ServiceTracking";

let mockRefreshProfile;
let mockMeLoading = false;
let mockProfile = { id: "customer-a", role: "customer", name: "Guest A", phone: "1234567890", email: "a@example.com" };
jest.mock("@/storefront/hooks", () => ({
  money: (_, v) => `INR ${v}`,
  useMe: () => { const [, refresh] = require("react").useReducer((v) => v + 1, 0); return { data: mockProfile, isLoading: mockMeLoading, refetch: async (...args) => { const result = await mockRefreshProfile(...args); refresh(); return result; } }; },
  GoogleButton: ({ onDone }) => <button type="button" data-testid="google-login-btn" onClick={async () => { await require("@/lib/api").api.post("/auth/google", { credential: "verified-test-credential" }); await onDone?.(); }}>Sign in with Google</button>,
}));
jest.mock("@/lib/api", () => ({ api: { post: jest.fn(), patch: jest.fn() }, get: jest.fn(), errMsg: (e) => e.message, uid: () => Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2), API_BASE: "/api", fmtDateTime: (value) => value || "" }));
jest.mock("@/console/kit", () => ({ Modal: ({ open, title, children, onClose, testid }) => open ? <div role="dialog" data-testid={testid}><h2>{title}</h2>{testid === "checkout-signin-modal" && <button type="button" onClick={onClose}>Cancel sign-in</button>}{children}</div> : null }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
const item = { id: "tea", name: "Tea", available: true, price: 10, variants: [{ name: "Regular", price: 10 }, { name: "Large", price: 20 }] };
const store = { slug: "store-a", name: "Cafe A", menu: { items: [item] }, service_availability: { order: true, room: true } };
let root, container, client, requests;
beforeEach(() => {
  Object.defineProperty(global, "crypto", { configurable: true, value: require("crypto").webcrypto });
  global.IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear(); localStorage.clear(); requests = [];
  mockMeLoading = false;
  jest.spyOn(HTMLFormElement.prototype, "requestSubmit").mockImplementation(function () { if (this.checkValidity()) this.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  mockProfile = { id: "customer-a", role: "customer", name: "Guest A", phone: "1234567890", email: "a@example.com" };
  mockRefreshProfile = jest.fn(async () => ({ data: mockProfile }));
  get.mockImplementation((url) => Promise.resolve(url.includes("service-availability") ? { order: true, room: true } : url.includes("table-context") ? { code: "TABLE1", label: "Table 1" } : requests.find((r) => url.endsWith(r.receipt_token))));
  api.post.mockReset(); api.patch.mockReset();
  api.post.mockImplementation((url, body) => {
    if (url.startsWith("/auth/")) return Promise.resolve({ data: mockProfile });
    if (url.includes("service-tracking")) {
      const terminal = new Set(["delivered", "completed", "cancelled", "declined"]);
      const rows = requests.filter((r) => body.history ? terminal.has(r.status) : !terminal.has(r.status));
      return Promise.resolve({ data: { items: rows, total: rows.length } });
    }
    const record = { ...body, id: `id-${requests.length}`, number: `ORD-${requests.length + 1}`, receipt_token: `receipt-${requests.length}`, total: 10, status: "requested", version: 1, items: [{ name: "Tea", quantity: 1, subtotal: 10 }] };
    requests.push(record); return Promise.resolve({ data: record });
  });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); jest.restoreAllMocks(); });
const render = async (value = store) => { await act(async () => root.render(<QueryClientProvider client={client}><ServiceProvider store={value} qrCode="TABLE1"><ServiceBar /><ItemServiceAction item={item} store={value} /></ServiceProvider></QueryClientProvider>)); await act(async () => new Promise((r) => setTimeout(r, 5))); };
const button = (text) => Array.from(container.querySelectorAll("button")).find((b) => b.textContent.includes(text));
const click = async (element) => { expect(element).toBeTruthy(); await act(async () => element.click()); };

test("session loading keeps the centered store skeleton until the customer check finishes", async () => {
  mockMeLoading = true;
  await render();
  const skeleton = container.querySelector('[data-testid="store-loading"]');
  expect(skeleton).not.toBeNull();
  expect(skeleton.className).toContain("max-w-md");
  expect(skeleton.className).toContain("mx-auto");
  expect(skeleton.getAttribute("role")).toBe("status");
  expect(skeleton.querySelectorAll(".skel")).toHaveLength(6);
  expect(button("Add")).toBeUndefined();
  mockMeLoading = false;
  await render();
  expect(container.querySelector('[data-testid="store-loading"]')).toBeNull();
  expect(button("Add")).toBeTruthy();
});

test("catalog quantity controls separate variants and remove quantity one without checkout", async () => {
  await render(); await click(button("Add"));
  expect(container.querySelector('[aria-label="Tea quantity"]').textContent).toContain("1");
  await click(container.querySelector('[aria-label="Increase Tea"]'));
  expect(container.querySelector('[aria-label="Tea quantity"]').textContent).toContain("2");
  const select = container.querySelector("select");
  await act(async () => { select.value = "Large"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await click(button("Add"));
  expect(JSON.parse(sessionStorage.getItem("amp_cart_store-a_customer-a"))).toEqual(expect.arrayContaining([expect.objectContaining({ variant: "Regular", quantity: 2 }), expect.objectContaining({ variant: "Large", quantity: 1 })]));
  await click(container.querySelector('[aria-label="Reduce Tea"]'));
  expect(button("Add")).toBeTruthy();
  expect(JSON.parse(sessionStorage.getItem("amp_cart_store-a_customer-a"))).toHaveLength(1);
});

test("customers can submit separate orders with profile contacts and retain both receipts", async () => {
  await render();
  for (let i = 0; i < 2; i++) {
    await click(button("Add")); await click(button("View cart"));
    const nameInput = container.querySelector('input[maxlength="80"]');
    expect(nameInput).toBeNull();
    expect(container.querySelector('input[type="tel"]')).toBeNull();
    expect(container.querySelector('input[type="email"]')).toBeNull();
    await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(container.textContent).toContain(`ORD-${i + 1}`);
    await click(button("Continue ordering"));
  }
  const submissions = api.post.mock.calls.filter(([url]) => url.endsWith("service-requests"));
  expect(submissions).toHaveLength(2);
  expect(submissions[0][1].request_key).not.toBe(submissions[1][1].request_key);
  expect(submissions[0][1].visit_token).toBe(submissions[1][1].visit_token);
  expect(submissions[0][1]).toMatchObject({ name: "Guest A", phone: "1234567890", email: "a@example.com" });
  expect(JSON.parse(sessionStorage.getItem("amp_receipts_store-a_customer-a"))).toHaveLength(2);
});

test("cart and receipts remain isolated when the customer account changes", async () => {
  await render(); await click(button("Add"));
  mockProfile = { id: "customer-b", role: "customer", name: "Guest B", phone: "9999999999" }; await render();
  expect(button("View cart")).toBeUndefined();
  expect(JSON.parse(sessionStorage.getItem("amp_cart_store-a_customer-a"))).toHaveLength(1);
  expect(JSON.parse(sessionStorage.getItem("amp_cart_store-a_customer-b"))).toHaveLength(0);
});

test("guest contact details are not persisted by default", async () => {
  mockProfile = null; await render(); await click(button("Add")); await click(button("View cart"));
  expect(container.querySelector('input[maxlength="80"]')).not.toBeNull();
  expect(container.querySelector('input[type="tel"]')).not.toBeNull();
  expect(container.querySelector('input[type="email"]')).not.toBeNull();
  const checkbox = container.querySelector('input[type="checkbox"]'); expect(checkbox.checked).toBe(false);
  expect(localStorage.getItem("amp_contact_store-a_guest")).toBeNull();
});

test("customer cancellation uses the receipt and current version, with confirmation", async () => {
  jest.spyOn(window, "confirm").mockReturnValue(true);
  await act(async () => root.render(<RequestTracker store={store} request={{ kind: "room", status: "confirmed", receipt_token: "private-token", version: 4 }} />));
  await click(button("Cancel booking"));
  expect(api.post).toHaveBeenCalledWith("/public/stores/store-a/service-receipts/private-token/cancel", { version: 4 });
  await act(async () => root.render(<RequestTracker store={store} request={{ kind: "room", status: "checked_in", receipt_token: "private-token", version: 5 }} />));
  expect(button("Cancel booking")).toBeUndefined();
});


test("the first addition reveals a persistent cart and the discovery cue appears only once", async () => {
  await render();
  expect(container.querySelector('[data-testid="floating-service-cart"]')).toBeNull();
  await click(button("Add"));
  expect(container.querySelector('[data-testid="floating-service-cart"]')).not.toBeNull();
  expect(container.textContent).toContain("Added to your cart");
  expect(Array.from(container.querySelectorAll("button")).filter((b) => b.textContent.includes("View cart"))).toHaveLength(1);
  await click(container.querySelector('[aria-label="Dismiss cart tip"]'));
  await click(container.querySelector('[aria-label="Reduce Tea"]'));
  expect(container.querySelector('[data-testid="floating-service-cart"]')).toBeNull();
  await click(button("Add"));
  expect(container.querySelector('[data-testid="floating-service-cart"]')).not.toBeNull();
  expect(container.textContent).not.toContain("Added to your cart");
});

test("a catalog action opens variant choices without silently adding a default option", async () => {
  const go = jest.fn();
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceProvider store={store} qrCode="TABLE1"><CatalogServiceAction item={item} store={store} go={go} /></ServiceProvider></QueryClientProvider>));
  await act(async () => new Promise((r) => setTimeout(r, 5)));
  await click(container.querySelector('[aria-label="Choose options for Tea"]'));
  expect(go).toHaveBeenCalledWith("item", "tea");
  expect(JSON.parse(sessionStorage.getItem("amp_cart_store-a_customer-a"))).toHaveLength(0);
});


test("outer card controls add, increase, and remove an item", async () => {
  const plain = { ...item, variants: [] };
  const value = { ...store, menu: { items: [plain] } };
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceProvider store={value} qrCode="TABLE1"><CatalogServiceAction item={plain} store={value} go={jest.fn()} /></ServiceProvider></QueryClientProvider>));
  await act(async () => new Promise((r) => setTimeout(r, 5)));
  const count = () => container.querySelector('[aria-label="Tea quantity"] span').textContent;
  const reduce = () => container.querySelector('[aria-label="Reduce Tea"]');
  expect(container.querySelector('[aria-label="Tea quantity"]')).toBeNull();
  expect(reduce()).toBeNull();
  expect(container.querySelector('[aria-label="Add Tea to cart"]').classList.contains("catalog-service-button")).toBe(true);
  expect(container.querySelector('[aria-label="Add Tea to cart"]').textContent).toBe("Add");
  expect(container.querySelector('[aria-label="Add Tea to cart"] svg')).toBeNull();
  await click(container.querySelector('[aria-label="Add Tea to cart"]'));
  expect(count()).toBe("1");
  expect(reduce().disabled).toBe(false);
  await click(container.querySelector('[aria-label="Add Tea to cart"]'));
  expect(count()).toBe("2");
  await click(reduce()); await click(reduce());
  expect(container.querySelector('[aria-label="Tea quantity"]')).toBeNull();
  expect(reduce()).toBeNull();
  expect(container.querySelector('[aria-label="Add Tea to cart"]').classList.contains("catalog-service-button")).toBe(true);
  expect(container.querySelector('[aria-label="Add Tea to cart"]').textContent).toBe("Add");
  expect(container.querySelector('[aria-label="Add Tea to cart"] svg')).toBeNull();
  expect(JSON.parse(sessionStorage.getItem("amp_cart_store-a_customer-a"))).toEqual([]);
});

test("saved guest contacts stay available while final submission requires sign-in", async () => {
  mockProfile = null;
  localStorage.setItem("amp_contact_store-a_guest", JSON.stringify({ name: "Saved guest", phone: "1234567890", email: "guest@example.com" }));
  await render(); await click(button("Add")); await click(button("View cart"));
  expect(container.querySelector('input[type="tel"]')).toBeNull();
  expect(container.querySelector('input[type="checkbox"]')).toBeNull();
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(api.post.mock.calls.filter(([url]) => url.endsWith("service-requests"))).toHaveLength(0);
  expect(container.querySelector('[data-testid="customer-auth-form"]')).not.toBeNull();
});

test("an incomplete customer profile keeps contact fields visible", async () => {
  mockProfile = { ...mockProfile, phone: "" };
  await render(); await click(button("Add")); await click(button("View cart"));
  expect(container.querySelector('input[maxlength="80"]').value).toBe("Guest A");
  expect(container.querySelector('input[type="tel"]').required).toBe(true);
});


test("room cards show Book without an icon and open the booking form", async () => {
  const room = { ...item, id: "room", name: "Deluxe Room", service_kind: "room", variants: [] };
  const value = { ...store, menu: { items: [room] } };
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceProvider store={value}><CatalogServiceAction item={room} store={value} go={jest.fn()} /></ServiceProvider></QueryClientProvider>));
  await act(async () => new Promise((r) => setTimeout(r, 5)));
  const book = container.querySelector('[aria-label="Request booking for Deluxe Room"]');
  expect(book.textContent).toBe("Book");
  expect(book.querySelector("svg")).toBeNull();
  await click(book);
  expect(container.querySelector('[role="dialog"]').textContent).toContain("Send booking request");
});


test("cart uses compact quantity controls and removes the item at zero", async () => {
  await render(); await click(button("Add")); await click(button("View cart"));
  const dialog = container.querySelector('[role="dialog"]');
  const control = () => dialog.querySelector('[aria-label="Tea quantity"]');
  expect(control().classList.contains("catalog-quantity-control")).toBe(true);
  expect(control().querySelector("span").textContent).toBe("1");
  await click(dialog.querySelector('[aria-label="Increase Tea"]'));
  expect(control().querySelector("span").textContent).toBe("2");
  await click(dialog.querySelector('[aria-label="Reduce Tea"]'));
  await click(dialog.querySelector('[aria-label="Reduce Tea"]'));
  expect(control()).toBeNull();
  expect(dialog.querySelector('[aria-label="Remove Tea"]')).toBeNull();
  expect(JSON.parse(sessionStorage.getItem("amp_cart_store-a_customer-a"))).toEqual([]);
  expect(dialog.textContent).toContain("Your cart is empty");
  expect(dialog.querySelector("form")).toBeNull();
  expect(button("Place order")).toBeUndefined();
  expect(dialog.textContent).not.toContain("Total");
  expect(dialog.textContent).not.toContain(store.name);
});


test("clearing the cart replaces checkout details with the empty message", async () => {
  jest.spyOn(window, "confirm").mockReturnValue(true);
  await render(); await click(button("Add")); await click(button("View cart"));
  await click(button("Clear cart"));
  const dialog = container.querySelector('[role="dialog"]');
  expect(dialog.textContent).toBe("Your cart is empty");
  expect(dialog.querySelector("form")).toBeNull();
  expect(dialog.querySelector("textarea")).toBeNull();
  expect(button("Clear cart")).toBeUndefined();
  expect(button("Place order")).toBeUndefined();
});


test("pausing hides order and booking actions while keeping tracking available", async () => {
  const room = { ...item, id: "room", name: "Room", service_kind: "room", variants: [] };
  const value = { ...store, menu: { items: [item, room] } };
  client.setQueryData(["service-availability", store.slug, "TABLE1"], { order: false, room: false });
  get.mockImplementation((url) => Promise.resolve(url.includes("service-availability") ? { order: false, room: false } : { code: "TABLE1", label: "Table 1" }));
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceProvider store={value} qrCode="TABLE1"><ServiceBar /><CatalogServiceAction item={item} store={value} go={jest.fn()} /><CatalogServiceAction item={room} store={value} go={jest.fn()} /><ItemServiceAction item={item} store={value} /><ItemServiceAction item={room} store={value} /></ServiceProvider></QueryClientProvider>));
  await act(async () => new Promise((r) => setTimeout(r, 5)));
  expect(container.querySelector('[aria-label="Choose options for Tea"]')).toBeNull();
  expect(container.querySelector('[aria-label="Request booking for Room"]')).toBeNull();
  expect(container.querySelector('[data-testid="item-service-action"]')).toBeNull();
  expect(container.textContent).not.toContain("Scan your table");
  expect(button("My orders")).toBeUndefined();
});

test("pausing an open checkout removes submission controls and preserves its cart for reopening", async () => {
  await render(); await click(button("Add")); await click(button("View cart"));
  await act(async () => client.setQueryData(["service-availability", store.slug, "TABLE1"], { order: false, room: false }));
  await act(async () => new Promise((r) => setTimeout(r, 5)));
  expect(container.querySelector('form')).toBeNull();
  expect(button("Place order")).toBeUndefined();
  expect(container.textContent).toContain("New requests are currently paused");
  expect(JSON.parse(sessionStorage.getItem("amp_cart_store-a_customer-a"))[0].quantity).toBe(1);
  await act(async () => client.setQueryData(["service-availability", store.slug, "TABLE1"], { order: true, room: true }));
  await act(async () => new Promise((r) => setTimeout(r, 5)));
  expect(button("Place order").disabled).toBe(false);
  expect(container.querySelector('[role="dialog"] [aria-label="Tea quantity"] span').textContent).toBe("1");
});

test("checkout rechecks availability before posting even if the page has stale enabled state", async () => {
  await render(); await click(button("Add")); await click(button("View cart"));
  get.mockImplementation((url) => Promise.resolve(url.includes("service-availability") ? { order: false, room: false } : { code: "TABLE1", label: "Table 1" }));
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(api.post.mock.calls.filter(([url]) => url.endsWith("service-requests"))).toHaveLength(0);
});

test("a public link keeps the scan-table prompt only while ordering is open", async () => {
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceProvider store={store}><ItemServiceAction item={item} store={store} /></ServiceProvider></QueryClientProvider>));
  await act(async () => new Promise((r) => setTimeout(r, 5)));
  expect(container.textContent).toContain("Scan your table");
  expect(button("Add").disabled).toBe(true);
  await act(async () => client.setQueryData(["service-availability", store.slug, ""], { order: false, room: false }));
  await act(async () => new Promise((r) => setTimeout(r, 5)));
  expect(container.textContent).not.toContain("Scan your table");
  expect(button("Add")).toBeUndefined();
});

test("an availability fetch failure hides request actions instead of falling back to stale store flags", async () => {
  get.mockRejectedValue(new Error("Offline"));
  await render();
  expect(button("Add")).toBeUndefined();
  expect(container.querySelector('[data-testid="item-service-action"]')).toBeNull();
});


const setField = async (element, value) => {
  const proto = element.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, "value").set.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); });
};
const settle = async () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
const customer = { id: "customer-a", role: "customer", name: "Customer A", phone: "1234567890", email: "a@example.com" };

test.each(["email", "google"])("guest cart and notes survive %s sign-in and the order is sent once", async (method) => {
  mockProfile = null; await render(); await click(button("Add"));
  await click(container.querySelector('[aria-label="Increase Tea"]'));
  await click(button("View cart"));
  await setField(container.querySelector("textarea"), "No onions, please");
  await click(button("Place order"));
  expect(container.querySelector('[data-testid="checkout-signin-modal"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="google-login-btn"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="customer-email-input"]')).not.toBeNull();
  expect(api.post.mock.calls.filter(([url]) => url.endsWith("service-requests"))).toHaveLength(0);
  mockRefreshProfile.mockImplementation(async () => { mockProfile = customer; return { data: customer }; });
  if (method === "google") await click(container.querySelector('[data-testid="google-login-btn"]'));
  else {
    await setField(container.querySelector('[data-testid="customer-email-input"]'), "a@example.com");
    await setField(container.querySelector('[data-testid="customer-password-input"]'), "password123");
    await click(container.querySelector('[data-testid="customer-auth-submit"]'));
  }
  await settle();
  const sent = api.post.mock.calls.filter(([url]) => url.endsWith("service-requests"));
  expect(sent).toHaveLength(1);
  expect(sent[0][1]).toMatchObject({ name: "Customer A", phone: "1234567890", notes: "No onions, please", items: [{ item_id: "tea", variant: "Regular", quantity: 2 }] });
  expect(container.querySelector('[data-testid="checkout-signin-modal"]')).toBeNull();
  expect(container.textContent).toContain("ORD-1");
  expect(sessionStorage.getItem("amp_cart_store-a_guest")).toBeNull();
});

test("guest room dates, guests and notes survive sign-in and submit the same booking", async () => {
  mockProfile = null;
  const room = { ...item, id: "room", name: "Deluxe Room", service_kind: "room", variants: [], max_guests: 4 };
  const value = { ...store, menu: { items: [room] } };
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceProvider store={value} qrCode="TABLE1"><ItemServiceAction item={room} store={value} /></ServiceProvider></QueryClientProvider>));
  await settle(); await click(button("Request booking"));
  const dates = container.querySelectorAll('input[type="date"]');
  await setField(dates[0], "2030-04-10"); await setField(dates[1], "2030-04-12");
  await setField(container.querySelector('input[type="number"]'), "3");
  await setField(container.querySelector("textarea"), "Late check-in");
  await click(button("Send booking request"));
  mockRefreshProfile.mockImplementation(async () => { mockProfile = customer; return { data: customer }; });
  await click(container.querySelector('[data-testid="google-login-btn"]')); await settle();
  const sent = api.post.mock.calls.filter(([url]) => url.endsWith("service-requests"));
  expect(sent).toHaveLength(1);
  expect(sent[0][1]).toMatchObject({ kind: "room", check_in: "2030-04-10", check_out: "2030-04-12", guests: 3, notes: "Late check-in", items: [{ item_id: "room", variant: "", quantity: 1 }] });
});

test("cancelling sign-in leaves the exact cart and notes open without submitting", async () => {
  mockProfile = null; await render(); await click(button("Add")); await click(button("View cart"));
  await setField(container.querySelector("textarea"), "Keep this draft");
  await click(button("Place order")); await click(button("Cancel sign-in"));
  expect(container.querySelector('[data-testid="checkout-signin-modal"]')).toBeNull();
  expect(container.querySelector("textarea").value).toBe("Keep this draft");
  expect(container.querySelector('[role="dialog"] [aria-label="Tea quantity"] span').textContent).toBe("1");
  expect(api.post.mock.calls.filter(([url]) => url.endsWith("service-requests"))).toHaveLength(0);
});

test("an incomplete signed-in profile keeps checkout open to collect the missing phone", async () => {
  mockProfile = null; await render(); await click(button("Add")); await click(button("View cart"));
  await click(button("Place order"));
  mockRefreshProfile.mockImplementation(async () => { mockProfile = { ...customer, phone: "" }; return { data: mockProfile }; });
  await click(container.querySelector('[data-testid="google-login-btn"]')); await settle();
  expect(container.querySelector('[data-testid="checkout-signin-modal"]')).toBeNull();
  expect(container.querySelector('input[type="tel"]').value).toBe("");
  expect(api.post.mock.calls.filter(([url]) => url.endsWith("service-requests"))).toHaveLength(0);
  await setField(container.querySelector('input[type="tel"]'), "9876543210");
  await click(button("Place order")); await settle();
  expect(api.post.mock.calls.filter(([url]) => url.endsWith("service-requests"))).toHaveLength(1);
});

test("guest cart transfers into the account cart and logout rotates private visit ownership", async () => {
  mockProfile = null; await render(); await click(button("Add"));
  const guestVisit = sessionStorage.getItem("amp_visit_store-a_guest");
  sessionStorage.setItem("amp_cart_store-a_customer-a", JSON.stringify([{ key: "tea:Large", item_id: "tea", variant: "Large", quantity: 2 }]));
  mockProfile = customer; await render();
  expect(JSON.parse(sessionStorage.getItem("amp_cart_store-a_customer-a"))).toEqual(expect.arrayContaining([expect.objectContaining({ variant: "Regular", quantity: 1 }), expect.objectContaining({ variant: "Large", quantity: 2 })]));
  expect(sessionStorage.getItem("amp_visit_store-a_customer-a")).toBe(guestVisit);
  expect(sessionStorage.getItem("amp_visit_store-a_guest")).toBeNull();
  mockProfile = null; await render();
  expect(button("View cart")).toBeUndefined();
  expect(sessionStorage.getItem("amp_visit_store-a_guest")).not.toBe(guestVisit);
});

test("My orders appears only for active requests and disappears once they finish", async () => {
  await render(); expect(button("My orders")).toBeUndefined();
  requests.push({ id: "active-order", kind: "order", status: "requested", items: [] });
  await act(async () => client.invalidateQueries({ queryKey: ["service-tracking", store.slug] })); await settle();
  expect(button("My orders")).toBeTruthy();
  requests[0].status = "delivered";
  await act(async () => client.invalidateQueries({ queryKey: ["service-tracking", store.slug] })); await settle();
  expect(button("My orders")).toBeUndefined();
});

test("Account history lists completed requests without opening a history tab in active tracking", async () => {
  requests.push({ id: "past-order", number: "ORD-PAST", receipt_token: "past", kind: "order", status: "delivered", items: [{ name: "Tea", quantity: 1 }], total: 10 });
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceProvider store={store}><ServiceHistory /></ServiceProvider></QueryClientProvider>));
  await settle();
  expect(container.querySelector('[data-testid="account-service-history"]')).not.toBeNull();
  expect(container.textContent).toContain("Previous orders and bookings");
  expect(container.textContent).not.toContain("Tea");
  expect(container.querySelector('[data-testid="account-history-toggle"]').getAttribute("aria-haspopup")).toBe("dialog");
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  await click(container.querySelector('[data-testid="account-history-toggle"]'));
  expect(container.querySelector('[data-testid="history-group-order"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="history-group-room"]')).toBeNull();
  expect(container.textContent).toContain("Tea");
  expect(container.textContent).toContain("Delivered");
  expect(container.textContent).toContain("INR 10");
  expect(container.querySelector('[aria-label="Order progress"]')).toBeNull();
  expect(api.post.mock.calls.some(([url, body]) => url.endsWith("service-tracking") && body.history === true)).toBe(true);
  expect(container.textContent).not.toContain("Current visit");
});


test("Account hides the entire history box when no past requests exist", async () => {
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceProvider store={store}><ServiceHistory /></ServiceProvider></QueryClientProvider>));
  await settle();
  expect(container.querySelector('[data-testid="account-service-history"]')).toBeNull();
  expect(container.textContent).not.toContain("Previous orders and bookings");
});

test("history rows show only name, price and status and open the selected request details", async () => {
  requests.push(
    { id: "past-order", number: "ORD-PAST", receipt_token: "food-receipt-a", kind: "order", status: "delivered", created_at: "2030-04-10T12:00:00Z", updated_at: "2030-04-10T13:00:00Z", name: "Customer A", phone: "1234567890", email: "a@example.com", notes: "No onions", table: "Table 1", items: [{ name: "Tea", variant: "Large", quantity: 2, unit_price: 10, subtotal: 20 }], total: 20 },
    { id: "past-room", number: "ROOM-PAST", receipt_token: "room-receipt-b", kind: "room", status: "cancelled", created_at: "2030-04-11T12:00:00Z", check_in: "2030-04-15", check_out: "2030-04-17", guests: 2, nights: 2, items: [{ name: "Deluxe Room", quantity: 1, subtotal: 7500 }], total: 7500 }
  );
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceProvider store={store}><ServiceHistory /></ServiceProvider></QueryClientProvider>));
  await settle();
  expect(container.querySelector('[data-testid="history-request-past-order"]')).toBeNull();
  await click(container.querySelector('[data-testid="account-history-toggle"]'));
  expect(container.querySelector('[data-testid="history-group-order"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="history-group-room"]')).not.toBeNull();
  const order = container.querySelector('[data-testid="history-request-past-order"]');
  expect(order.textContent).toBe("TeaINR 20Delivered");
  expect(container.querySelector('[data-testid="history-request-past-room"]').textContent).toBe("Deluxe RoomINR 7500Cancelled");
  expect(container.querySelector('[data-testid="account-history-dialog"]')).not.toBeNull();
  expect(container.textContent).not.toContain("No onions");
  await click(order); await settle();
  expect(container.querySelector('[data-testid="account-history-dialog"]')).toBeNull();
  let dialog = container.querySelector('[role="dialog"]');
  expect(dialog.textContent).toContain("ORD-PAST");
  expect(dialog.textContent).toContain("2030-04-10T12:00:00Z");
  expect(dialog.textContent).toContain("Customer A");
  expect(dialog.textContent).toContain("No onions");
  expect(dialog.textContent).toContain("Large");
  expect(dialog.textContent).not.toContain("ROOM-PAST");
  await click(button("Continue ordering"));
  await click(container.querySelector('[data-testid="account-history-toggle"]'));
  await click(container.querySelector('[data-testid="history-request-past-room"]')); await settle();
  dialog = container.querySelector('[role="dialog"]');
  expect(dialog.textContent).toContain("ROOM-PAST");
  expect(dialog.textContent).toContain("2030-04-15");
  expect(dialog.textContent).toContain("2030-04-17");
  expect(dialog.textContent).toContain("2 guests");
  expect(dialog.textContent).not.toContain("ORD-PAST");
});
