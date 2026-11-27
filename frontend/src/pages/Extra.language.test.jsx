import React, { act } from "react";
import { createRoot } from "react-dom/client";
import Embed from "./Extra";
import { useParams } from "react-router-dom";
jest.mock("react-router-dom", () => ({ useParams: jest.fn(), useSearchParams: () => [new URLSearchParams("lang=gu")], Link: ({ children }) => children }));
jest.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: {
  name: "Store", default_language: "gu", features: { widgets: true },
  menu: { items: [{ id: "1", name: "English service", price: 10, translations: { gu: { name: "ગુજરાતી સેવા" } } }] },
  offers: [{ id: "offer", title: "English offer", description: "English description", translations: { gu: { title: "ગુજરાતી ઓફર", description: "ગુજરાતી વર્ણન" } } }],
} }) }));
jest.mock("@/lib/api", () => ({ api: {}, get: jest.fn(), PUBLIC_ORIGIN: "https://store.example.test" }));
jest.mock("@/storefront/hooks", () => ({ money: (_, value) => value }));
let container, root;
beforeEach(() => { global.IS_REACT_ACT_ENVIRONMENT = true; container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
test.each([["menu", "English service"], ["offers", "English offer"], ["contact", "Write a review"]])("%s widget stays English despite query and store language", async (module, text) => {
  useParams.mockReturnValue({ slug: "store", module });
  await act(async () => root.render(<Embed />));
  expect(container.textContent).toContain(text);
  expect(container.textContent).not.toMatch(/[\u0900-\u097f\u0a80-\u0aff]/);
  expect(container.querySelector('[data-testid="customer-lang-pill"]')).toBeNull();
});
