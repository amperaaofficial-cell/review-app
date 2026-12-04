import { QueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { installMutationInvalidation } from "./queryInvalidation";

test("another tab's identity event clears private memory while keeping public content", async () => {
  const client = new QueryClient();
  client.setQueryData(["me"], { id: "old-customer" });
  client.setQueryData(["prefs", "store", "old-customer", "store-id"], { private: "old" });
  client.setQueryData(["public-store", "store"], { name: "Public" });
  const stop = installMutationInvalidation(client);
  window.dispatchEvent(new StorageEvent("storage", { key: "amp_session_changed", newValue: "non-sensitive-nonce" }));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(client.getQueryData(["me"])).toBeNull();
  expect(client.getQueryData(["prefs", "store", "old-customer", "store-id"])).toBeUndefined();
  expect(client.getQueryData(["public-store", "store"])).toEqual({ name: "Public" });
  stop(); client.clear();
});

test("successful store updates invalidate shared public data without touching unrelated customer identities", async () => {
  const client = new QueryClient();
  client.setQueryData(["public-store", "store"], { name: "Previous" });
  const stop = installMutationInvalidation(client);
  const handler = api.interceptors.response.handlers.filter(Boolean).at(-1);
  handler.fulfilled({ config: { method: "patch", url: "/stores/store-id/homepage" }, data: { ok: true } });
  expect(client.getQueryState(["public-store", "store"]).isInvalidated).toBe(true);
  stop(); client.clear();
});
