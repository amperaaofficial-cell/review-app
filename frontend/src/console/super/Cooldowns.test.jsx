import React, { act } from "react";
import { createRoot } from "react-dom/client";
import Cooldowns from "./Cooldowns";
import { api } from "@/lib/api";
jest.mock("@/lib/api", () => ({
  api: { post: jest.fn() },
  get: jest.fn(),
  errMsg: (e) => e.message,
  fmtDateTime: (d) => d,
}));
jest.mock("sonner", () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}));
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
  useQuery: ({ queryKey }) => {
    if (queryKey[0] === "stores-all")
      return {
        data: [
          { id: "store-a", name: "Store A" },
          { id: "store-b", name: "Store B" },
        ],
      };
    if (queryKey[0] === "cooldowns")
      return {
        data: {
          total: 2,
          items: ["a", "b"].map((id) => ({
            id,
            store_id: `store-${id}`,
            store_name: `Store ${id}`,
            review_template_id: "template-1",
            text: "Example review",
            rating: 5,
            tags: ["staff"],
            cooldown_status: "active",
            remaining_seconds: 300,
          })),
        },
      };
    return { data: { items: [], total: 0 } };
  },
}));
jest.mock("@/console/kit", () => ({
  PageHeader: ({ title }) => <h1>{title}</h1>,
  TableWrap: ({ children }) => <div>{children}</div>,
  Pager: () => null,
  Modal: ({ open, title, desc, children }) =>
    open ? (
      <div role="dialog">
        <h2>{title}</h2>
        <p>{desc}</p>
        {children}
      </div>
    ) : null,
  Badge: ({ s }) => <span>{s}</span>,
  Loading: () => null,
  Empty: ({ title }) => <p>{title}</p>,
  Field: ({ label, children }) => (
    <label>
      {label}
      {children}
    </label>
  ),
}));
let container, root;
const button = (text) =>
  Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === text,
  );
const click = async (element) => {
  await act(async () => {
    element.click();
  });
};
beforeEach(async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.clearAllMocks();
  api.post.mockResolvedValue({
    data: {
      operation_id: "preview-id",
      affected: 2,
      store_scope: ["store-a", "store-b"],
    },
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<Cooldowns />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
test("global clear previews affected count and waits for explicit confirmation", async () => {
  await click(button("Clear All Store Cooldowns"));
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith("/super/cooldowns/operations/preview", {
    action: "remove",
    scope: "global",
  });
  expect(container.querySelector('[role="dialog"]').textContent).toContain(
    "2 records will be affected",
  );
  expect(container.querySelector('[role="dialog"]').textContent).toContain(
    "Are you sure you want to remove all active review cooldowns across all stores?",
  );
  api.post.mockResolvedValue({ data: { message: "Updated 2 cooldowns" } });
  await click(button("Confirm"));
  expect(api.post).toHaveBeenLastCalledWith(
    "/super/cooldowns/operations/preview-id/confirm",
    { confirmed: true },
  );
});
test("single removal targets the exact store/template record and can be canceled", async () => {
  await click(button("Remove"));
  expect(api.post).toHaveBeenCalledWith("/super/cooldowns/operations/preview", {
    action: "remove",
    scope: "single",
    record_ids: ["a"],
  });
  await click(button("Cancel"));
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[role="dialog"]')).toBeNull();
});
