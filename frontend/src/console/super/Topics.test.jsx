import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Topics } from "./V3";
import { get, api } from "@/lib/api";

jest.mock("@/lib/api", () => ({ get: jest.fn(), api: { patch: jest.fn(), post: jest.fn() }, errMsg: (e) => e.message }));
jest.mock("@/console/ServiceDesk", () => ({ __esModule: true, default: () => null, LiveServiceNotifications: () => null }));
jest.mock("@/console/v3/Catalogs", () => () => null);
jest.mock("@/console/v3/Engage", () => ({}));
jest.mock("@/console/v3/Setup", () => ({}));

let container, root, client;
const settle = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
beforeEach(async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.clearAllMocks();
  get.mockImplementation(async (url, params) => {
    if (url === "/super/stores/all") return [{ id: "clinic", name: "Arya Clinic" }];
    return { items: [{ id: "staff", key: params.store_id ? "clinic_staff" : "staff", labels: { en: "Staff" }, active: true }], total: 41 };
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  await act(async () => root.render(<QueryClientProvider client={client}><Topics /></QueryClientProvider>));
  await settle();
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });

test("store filter sends the store to the server, resets pagination, and restores all stores", async () => {
  await act(async () => container.querySelector('[aria-label="Next page"]').click());
  await settle();
  expect(get).toHaveBeenCalledWith("/super/topics", { page: 2, size: 20 });
  const filter = container.querySelector('[data-testid="topics-store-filter"]');
  expect(filter.textContent).toContain("Arya Clinic");
  await act(async () => { filter.value = "clinic"; filter.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(get).toHaveBeenLastCalledWith("/super/topics", { store_id: "clinic", page: 1, size: 20 });
  expect(container.querySelector("tbody").textContent).toContain("clinic_staff");
  await act(async () => { filter.value = ""; filter.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(container.querySelector("tbody").textContent).not.toContain("clinic_staff");
  expect(container.querySelector('[aria-current="page"]').textContent).toBe("1");
});

const input = async (id, value) => act(async () => {
  const field = document.querySelector(`[data-testid="topics-f-${id}"]`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});

test("editing prefills nested details, preserves assignments, and allows clearing translations and prompts", async () => {
  const row = { id: "care", key: "care", industry: "medical-clinic", store_ids: ["clinic"],
    labels: { en: "Care experience", hi: "देखभाल", gu: "સંભાળ" },
    prompts: { en: "Tell us about your care", hi: "Hindi prompt", gu: "Gujarati prompt" },
    ai_context: "Clinic care", ratings: [2, 4, 5], active: true };
  client.setQueryData(["topics", {}, 1, 20], { items: [row], total: 1 });
  await settle();
  await act(async () => container.querySelector('[data-testid="topics-edit-care"]').click());
  for (const [key, value] of Object.entries({ en: row.labels.en, hi: row.labels.hi, gu: row.labels.gu,
    p_en: row.prompts.en, p_hi: row.prompts.hi, p_gu: row.prompts.gu, ratings_csv: "2,4,5", ai_context: "Clinic care" })) {
    expect(document.querySelector(`[data-testid="topics-f-${key}"]`).value).toBe(value);
  }
  await input("hi", ""); await input("p_en", ""); await input("ratings_csv", "4,5");
  api.patch.mockResolvedValue({ data: row });
  await act(async () => document.querySelector('[data-testid="topics-modal"] form').dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(api.patch).toHaveBeenCalledWith("/super/topics/care", expect.objectContaining({
    labels: { en: row.labels.en, hi: "", gu: row.labels.gu },
    prompts: { en: "", hi: row.prompts.hi, gu: row.prompts.gu },
    store_ids: ["clinic"], ratings: [4, 5], active: true,
  }));
});
