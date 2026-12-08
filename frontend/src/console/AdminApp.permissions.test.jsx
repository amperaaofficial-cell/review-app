import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { Inner } from "./AdminApp";
import { STORE_TABS, tabLabel } from "./permissions";

jest.mock("react-router-dom", () => { global.TextEncoder = require("util").TextEncoder; return jest.requireActual("react-router"); });
jest.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { stores: [{ id: "store-a" }] } }) }));
jest.mock("@/lib/api", () => ({ fmtDate: () => "" }));
jest.mock("@/console/kit", () => ({
  useStore: () => ({ data: mockStore }),
  PageHeader: ({ title }) => <h1>{title}</h1>, Badge: () => null, Loading: () => <div>Loading</div>, Empty: () => null,
}));
jest.mock("@/console/Shell", () => ({ Shell: ({ items, children }) => <><nav>{items.map((item) => <a key={item.id} href={item.to}>{item.label}</a>)}</nav>{children}</> }));
jest.mock("@/console/v3/kitv3", () => ({ usePerms: () => mockPerms }));
jest.mock("@/console/ServiceCountBadge", () => () => null);
jest.mock("@/console/BookingCountBadge", () => () => null);
jest.mock("@/console/Analytics", () => ({ StoreAnalytics: () => <div data-testid="analytics" /> }));
jest.mock("@/console/StoreEditor", () => () => <div data-testid="protected-page" />);
jest.mock("@/console/MenuManager", () => () => <div data-testid="protected-page" />);
jest.mock("@/console/QrCodes", () => () => <div data-testid="protected-page" />);
jest.mock("@/console/StampsManager", () => () => <div data-testid="protected-page" />);
jest.mock("@/console/StoreReviews", () => () => <div data-testid="protected-page" />);
jest.mock("@/console/Account", () => () => null);
jest.mock("@/console/Customers", () => () => <div data-testid="protected-page" />);
jest.mock("@/console/OrderingControls", () => () => <div data-testid="protected-page" />);
jest.mock("@/console/ServiceDesk", () => ({ __esModule: true, default: () => <div data-testid="protected-page" />, LiveServiceNotifications: () => null }));
jest.mock("@/console/v3/Catalogs", () => () => <div data-testid="protected-page" />);
jest.mock("@/console/v3/Engage", () => Object.fromEntries(["FeedbackInbox", "Offers", "Campaigns", "Bookings"].map((key) => [key, () => <div data-testid="protected-page" />])));
jest.mock("@/console/v3/Setup", () => Object.fromEntries(["AiSettings", "HomepageBuilder", "DynamicQr", "Billing", "GoogleBusiness", "Team", "AnalyticsPro"].map((key) => [key, () => <div data-testid="protected-page" />])));

let mockStore, mockPerms, denied, container, root;
const Location = () => <output data-testid="location">{useLocation().pathname}</output>;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  denied = [];
  mockStore = { id: "store-a", name: "A", catalog_label: "Services", features: Object.fromEntries(Object.values(STORE_TABS).filter((tab) => tab.feature).map((tab) => [tab.feature, true])) };
  mockPerms = { ready: true, data: { role: "owner" }, can: (module) => !denied.includes(module) };
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const render = async (id) => act(async () => root.render(<MemoryRouter initialEntries={[`/admin/${id}`]}><Location /><Routes><Route path="/admin/*" element={<Inner />} /></Routes></MemoryRouter>));

test.each(Object.keys(STORE_TABS))("%s disappears and redirects direct URLs when View is denied", async (id) => {
  denied = [...STORE_TABS[id].modules];
  await render(id);
  expect(container.querySelector(`nav a[href="/admin/${id}"]`)).toBeNull();
  expect(container.querySelector('[data-testid="protected-page"]')).toBeNull();
  expect(container.querySelector('[data-testid="location"]').textContent).toBe("/admin");
});

test("revoking View removes an already open page and its navigation entry", async () => {
  await render("catalogs");
  expect(container.querySelector('[data-testid="protected-page"]')).not.toBeNull();
  denied = ["catalogs"];
  await render("catalogs");
  expect(container.querySelector('nav a[href="/admin/catalogs"]')).toBeNull();
  expect(container.querySelector('[data-testid="location"]').textContent).toBe("/admin");
  expect(container.querySelector('[data-testid="protected-page"]')).toBeNull();
});

test("every allowed tab uses the same name as the permission matrix", async () => {
  await render("profile");
  Object.keys(STORE_TABS).forEach((id) => expect(container.querySelector(`nav a[href="/admin/${id}"]`).textContent).toBe(tabLabel(id, mockStore)));
});
