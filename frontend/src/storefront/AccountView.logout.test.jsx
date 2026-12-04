import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AccountView from "./AccountView";
import { StampSection } from "./StampSection";
import { makeT } from "./i18n";
import { api } from "@/lib/api";
import { toast } from "sonner";

jest.mock("@/lib/api", () => ({ api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn() }, get: (...args) => require("@/lib/api").api.get(...args).then((r) => r.data), errMsg: (error) => error.message, PUBLIC_ORIGIN: "http://localhost", fmtDateTime: (value) => value || "" }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("./Hospitality", () => ({ ServiceHistory: () => null }));
jest.mock("./Rewards", () => ({ Passport: () => null }));
jest.mock("./Feedback", () => ({ Ticket: () => null }));

const customer = { id: "customer-a", role: "customer", name: "Customer A", email: "a@example.com", google_linked: true };
const store = { slug: "demo", features: { notifications: false }, stamp_program: { active: true, target: 5, reward_description: "Reward" } };
let container, root, client, serverUser;
const node = (id) => container.querySelector(`[data-testid="${id}"]`);
const settle = async () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
const render = async (content = <AccountView store={store} t={makeT("en")} />) => { await act(async () => root.render(<QueryClientProvider client={client}>{content}</QueryClientProvider>)); await settle(); };
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true; serverUser = customer;
  api.get.mockReset(); api.post.mockReset(); toast.error.mockClear();
  api.get.mockImplementation((url) => {
    if (url === "/auth/session") return serverUser ? Promise.resolve({ data: serverUser }) : Promise.reject({ response: { status: 401 } });
    if (url.endsWith("/prefs")) return Promise.resolve({ data: { consent: false, marketing: {} } });
    if (url.endsWith("/stamps/me")) return Promise.resolve({ data: { user: customer, card: null, request: null } });
    if (url === "/auth/config") return Promise.resolve({ data: { google_client_id: null } });
    return Promise.resolve({ data: {} });
  });
  api.post.mockImplementation((url) => { if (url === "/auth/logout") serverUser = null; return Promise.resolve({ data: {} }); });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryData(["me"], customer);
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });

test("Account logout immediately replaces the signed-in page without refreshing or disconnecting me", async () => {
  client.setQueryData(["favs", store.slug], { favorites: [{ id: "private" }] });
  client.setQueryData(["public-store", store.slug], { name: "Demo" });
  const meQuery = client.getQueryCache().find({ queryKey: ["me"], exact: true });
  await render();
  expect(node("account-profile")).not.toBeNull();
  await act(async () => node("customer-logout-btn").click()); await settle();
  expect(api.post).toHaveBeenCalledWith("/auth/logout");
  expect(node("account-signin")).not.toBeNull();
  expect(node("account-profile")).toBeNull();
  expect(node("customer-logout-btn")).toBeNull();
  expect(client.getQueryData(["me"])).toBeNull();
  expect(client.getQueryCache().find({ queryKey: ["me"], exact: true })).toBe(meQuery);
  expect(client.getQueryData(["favs", store.slug])).toBeUndefined();
  expect(client.getQueryData(["public-store", store.slug])).toEqual({ name: "Demo" });
});

test("a late pre-logout session fetch cannot restore the old customer", async () => {
  await render();
  let resolveOld;
  let oldFetch;
  await act(async () => { oldFetch = client.fetchQuery({ queryKey: ["me"], queryFn: () => new Promise((resolve) => { resolveOld = resolve; }) }).catch(() => {}); });
  await act(async () => node("customer-logout-btn").click()); await settle();
  await act(async () => { resolveOld(customer); await oldFetch; }); await settle();
  expect(node("account-signin")).not.toBeNull();
  expect(client.getQueryData(["me"])).toBeNull();
});

test("failed server logout keeps the session visible and reports the failure", async () => {
  await render(); api.post.mockRejectedValue(new Error("Could not sign out"));
  await act(async () => node("customer-logout-btn").click()); await settle();
  expect(node("account-profile")).not.toBeNull();
  expect(node("customer-logout-btn").disabled).toBe(false);
  expect(client.getQueryData(["me"])).toEqual(customer);
  expect(toast.error).toHaveBeenCalledWith("Could not sign out");
});

test("preferences retain Save but have no delete-data control", async () => {
  await render();
  expect(node("prefs-save-btn")).not.toBeNull();
  expect(node("prefs-delete-btn")).toBeNull();
  expect(container.textContent).not.toContain("Delete my data");
});

test("Rewards stamp section has no sign-out button", async () => {
  await render(<StampSection store={store} t={makeT("en")} />);
  expect(node("stamp-enroll-btn")).not.toBeNull();
  expect(node("customer-logout-btn")).toBeNull();
  expect(container.textContent).not.toContain("Sign out");
});


test("another customer cannot observe the previous customer's fresh private query", async () => {
  client.setQueryData(["prefs", store.slug, customer.id, store.slug], { consent: true, favorite_note: "PRIVATE A", marketing: {} });
  await render();
  serverUser = { ...customer, id: "customer-b", name: "Customer B", email: "b@example.com" };
  await act(async () => { client.setQueryData(["me"], serverUser); });
  await settle();
  expect(container.textContent).not.toContain("PRIVATE A");
  expect(node("account-email").textContent).toBe("b@example.com");
});

test("anonymous loyalty shows sign-in without making a protected stamps request", async () => {
  serverUser = null;
  client.setQueryData(["me"], null);
  await render(<StampSection store={store} t={makeT("en")} />);
  expect(api.get.mock.calls.some(([url]) => url.endsWith("/stamps/me"))).toBe(false);
  expect(node("stamp-section")).not.toBeNull();
});
