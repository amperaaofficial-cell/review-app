import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Crud, usePerms } from "./kitv3";
import { get, api } from "@/lib/api";

jest.mock("@/lib/api", () => ({ get: jest.fn(), api: { post: jest.fn(), patch: jest.fn() } }));
let root, container, client;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  get.mockReset(); api.post.mockReset(); api.patch.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
const render = async (children) => {
  await act(async () => root.render(<QueryClientProvider client={client}>{children}</QueryClientProvider>));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
};

test("View denial overrides stale action grants from a cached permissions response", async () => {
  get.mockResolvedValue({ perms: { catalogs: { view: false, edit: true, create: true } } });
  const Check = () => { const p = usePerms("store-a"); return <output>{String(p.can("catalogs", "edit"))}:{String(p.can("catalogs", "create"))}</output>; };
  await render(<Check />);
  expect(container.querySelector("output").textContent).toBe("false:false");
});

test("revoking create while a form is open blocks its save", async () => {
  get.mockResolvedValue([]);
  const form = (allowed) => <Crud title="Items" testid="items" qkey={["items"]} url="/items" canCreate={allowed} canEdit={false} canDelete={false} fields={[]} columns={[]} />;
  await render(form(true));
  await act(async () => container.querySelector('[data-testid="items-add"]').click());
  await render(form(false));
  const save = document.querySelector('[data-testid="items-save"]');
  expect(save.disabled).toBe(true);
  await act(async () => save.closest("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(api.post).not.toHaveBeenCalled();
});
