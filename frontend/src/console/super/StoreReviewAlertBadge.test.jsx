import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StoreReviewAlertBadge from "./StoreReviewAlertBadge";
import { get } from "@/lib/api";

jest.mock("@/lib/api", () => ({ get: jest.fn() }));
let container, root, client;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  container=document.createElement("div"); document.body.appendChild(container); root=createRoot(container);
  client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}}); get.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
const render=async (collapsed=false) => {
  await act(async () => root.render(<QueryClientProvider client={client}><StoreReviewAlertBadge collapsed={collapsed} /></QueryClientProvider>));
  await act(async () => { await new Promise(r=>setTimeout(r,20)); });
};
test.each([1,10])("shows the total %i in a red badge with white text",async count=>{
  get.mockResolvedValue({count,threshold_percentage:40}); await render();
  const badge=container.querySelector('[data-testid="store-review-alert-count"]');
  expect(badge.textContent).toBe(String(count));
  expect(badge.className).toContain("bg-[#DC2626]"); expect(badge.className).toContain("text-white");
  expect(badge.getAttribute("aria-label")).toContain("40% or less");
  expect(get).toHaveBeenCalledWith("/super/stores/review-alerts");
});
test("hides all badge markup at zero and refreshes after store invalidation",async()=>{
  get.mockResolvedValue({count:10}); await render();
  expect(container.textContent).toBe("10"); get.mockResolvedValue({count:0});
  await act(async()=>{await client.invalidateQueries({queryKey:["stores"]});});
  await act(async()=>{await new Promise(r=>setTimeout(r,20));});
  expect(container.innerHTML).toBe("");
});
test("does not show an invented count when the request fails",async()=>{
  get.mockRejectedValue(new Error("Offline")); await render(); expect(container.innerHTML).toBe("");
});
test("keeps the count available in the collapsed sidebar",async()=>{
  get.mockResolvedValue({count:10}); await render(true);
  expect(container.textContent).toBe("10"); expect(container.firstChild.className).toContain("absolute");
});
