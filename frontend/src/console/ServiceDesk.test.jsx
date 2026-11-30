import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ServiceDesk from "./ServiceDesk";
import { get, api } from "@/lib/api";

jest.mock("@/lib/api", () => ({ get: jest.fn(), api: { patch: jest.fn() }, errMsg: (e) => e.message, fmtDateTime: () => "Today" }));
jest.mock("@/console/v3/kitv3", () => ({ Guard: ({ children }) => children({ can: () => true }) }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("react-router-dom", () => ({ useNavigate: () => jest.fn() }));
jest.mock("@/console/ServiceBilling", () => ({ __esModule: true, default: () => null, billingAmounts: (r) => ({ charge: r.total, paid: 0, due: r.total, refund: 0 }) }));
jest.mock("@/console/kit", () => ({ Stat: () => null, Empty: ({ title }) => <p>{title}</p>, Modal: ({ open, children }) => open ? <div data-testid="modal">{children}</div> : null }));
let container, root, client, requests;
const row = (id, status) => ({ id, number: id, kind: "order", status, version: 1, name: "Guest", phone: "1234567890", total: 100, items: [{ name: "Tea", quantity: 1 }] });
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); };
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  requests = [row("old-active", "preparing"), row("finished", "delivered")];
  get.mockImplementation(async (url, params) => {
    const matching = requests.filter((r) => params.group === "current" ? !["delivered", "completed", "cancelled", "declined"].includes(r.status) : ["delivered", "completed", "cancelled", "declined"].includes(r.status));
    return { items: matching.slice((params.page - 1) * params.size, params.page * params.size), matched: matching.length, stats: [], daily: [], transitions: { requested: ["confirmed"], confirmed: ["checked_in"], checked_in: ["completed"], completed: [], preparing: ["delivered", "cancelled"], delivered: [], cancelled: [] } };
  });
  api.patch.mockImplementation(async (url, data) => { requests = requests.map((r) => url.endsWith(r.id) ? { ...r, status: data.status, version: 2 } : r); });
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); jest.clearAllMocks(); });

test.each(["delivered", "cancelled"])("active order appears first and moves to history when %s", async (status) => {
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceDesk storeId="store" store={{ currency: "INR" }} /></QueryClientProvider>));
  await settle();
  const active = container.querySelector('[data-testid="service-current-order"]');
  const history = container.querySelector('[data-testid="service-history-order"]');
  expect(active.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(active.querySelector('[data-service-id="old-active"]').className).toContain("service-row-new");
  expect(history.querySelector('[data-service-id="finished"]')).not.toBeNull();
  await act(async () => active.querySelector("button").click());
  const label = status === "delivered" ? "Delivered to table" : "Cancel";
  await act(async () => [...container.querySelectorAll('[data-testid="modal"] button')].find((b) => b.textContent === label).click());
  await settle();
  expect(active.querySelector('[data-service-id="old-active"]')).toBeNull();
  expect(history.querySelector('[data-service-id="old-active"]')).not.toBeNull();
});

test("booking colors follow confirmation and check-in then return to normal in history", async () => {
  requests = [{ ...row("booking", "requested"), kind: "room", check_in: "2026-11-30", check_out: "2026-12-01", nights: 1, guests: 2 }];
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceDesk storeId="store" store={{ currency: "INR" }} kind="room" /></QueryClientProvider>));
  await settle();
  const active = container.querySelector('[data-testid="service-current-room"]');
  expect(active.querySelector("tbody tr").className).toContain("service-row-new");
  await act(async () => active.querySelector("button").click());
  for (const [label, tone] of [["Confirm booking", "confirmed"], ["Check in", "checked-in"], ["Complete stay", ""]]) {
    await act(async () => [...container.querySelectorAll('[data-testid="modal"] button')].find((b) => b.textContent === label).click());
    await settle();
    if (tone) expect(active.querySelector("tbody tr").className).toContain(`service-row-${tone}`);
    else {
      expect(active.querySelector("tbody tr")).toBeNull();
      expect(container.querySelector('[data-testid="service-history-room"] tbody tr').className).not.toContain("service-row-");
    }
  }
});

test("current and history pages load independently", async () => {
  requests = [...Array.from({ length: 21 }, (_, i) => row(`active-${i}`, "preparing")), ...Array.from({ length: 21 }, (_, i) => row(`past-${i}`, "delivered"))];
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceDesk storeId="store" store={{ currency: "INR" }} /></QueryClientProvider>));
  await settle();
  const active = container.querySelector('[data-testid="service-current-order"]');
  const history = container.querySelector('[data-testid="service-history-order"]');
  expect(active.querySelectorAll("tbody tr")).toHaveLength(20);
  expect(history.querySelectorAll("tbody tr")).toHaveLength(20);
  await act(async () => active.querySelector('[aria-label="Next page"]').click());
  await settle();
  expect(active.querySelector('[data-service-id="active-20"]')).not.toBeNull();
  expect(active.querySelector('[data-service-id="active-0"]')).toBeNull();
  expect(active.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(history.querySelectorAll("tbody tr")).toHaveLength(20);
});

test("opening an order is not undone by an unchanged search debounce", async () => {
  await act(async () => root.render(<QueryClientProvider client={client}><ServiceDesk storeId="store" store={{ currency: "INR" }} /></QueryClientProvider>));
  await settle();
  await act(async () => container.querySelector('[data-service-id="old-active"] button').click());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
  expect(container.querySelector('[data-testid="modal"]')).not.toBeNull();
});
