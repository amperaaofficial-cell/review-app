import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ReviewAnalytics from "./ReviewAnalytics";
import { get } from "@/lib/api";

jest.mock("react-router-dom", () => { global.TextEncoder = require("util").TextEncoder; return jest.requireActual("react-router"); });
jest.mock("@/lib/api", () => ({ get: jest.fn(), errMsg: (error) => error.response?.data?.detail || error.message }));
jest.mock("recharts", () => {
  const React = require("react");
  return Object.fromEntries(["ResponsiveContainer", "PieChart", "Pie", "Cell", "Tooltip", "Legend", "BarChart", "Bar", "XAxis", "YAxis", "CartesianGrid", "LineChart", "Line"].map((name) => [name, ({ children }) => <div>{children}</div>]));
});
const sid = "507f1f77bcf86cd799439011";
const language = (key, total, available, cooldown, uses, unique) => ({ language: key, total_templates: total, available, cooldown, total_uses: uses, unique_used: unique, usage_percentage: total ? unique/total*100 : 0, availability_percentage: total ? available/total*100 : 0, cooldown_percentage: total ? cooldown/total*100 : 0 });
const langs = [language("en",2,1,1,2,1),language("hi",1,1,0,1,1),language("gu",0,0,0,0,0),language("unknown",0,0,0,1,1)];
const row = { id: sid, name: "Alpha", industry: "salon", status: "active", total_templates: 3, available: 2, cooldown: 1, total_uses: 4, unique_used: 3, usage_percentage: 100, availability_percentage: 66.67, cooldown_percentage: 33.33, languages: langs, ratings: [{ rating: 5, total_templates: 3, available: 2, cooldown: 1, availability_percentage: 66.67, cooldown_percentage: 33.33 }] };
let container, root, client, errorPath, empty;
const text = () => container.textContent;
const byLabel = (label) => container.querySelector(`[aria-label="${label}"]`);
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); }); };
const click = async (element) => { await act(async () => { element.click(); }); await flush(); };
const button = (label) => Array.from(container.querySelectorAll("button")).find((element) => element.textContent.trim() === label);
const change = async (label, value) => {
  const element = byLabel(label);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(element.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype, "value").set;
    setter.call(element,value); element.dispatchEvent(new Event("input",{bubbles:true})); element.dispatchEvent(new Event("change",{bubbles:true}));
  });
  await flush();
};
function Location() { const loc = useLocation(); return <output data-testid="location">{loc.pathname}{loc.search}</output>; }
function response(path) {
  if (errorPath && path.endsWith(errorPath)) return Promise.reject({ response: { data: { detail: "Analytics unavailable" } } });
  if (path.endsWith("/options")) return Promise.resolve({ stores: [{ id: sid, name: "Alpha" }], store_total: 1, industries: ["salon"], statuses: ["active"] });
  if (path.endsWith("/overview")) return Promise.resolve({ summary: { ...row, total_stores: empty ? 0 : 1, distinct_templates: empty ? 0 : 3, ...(empty ? { total_templates:0,available:0,cooldown:0,total_uses:0,unique_used:0,usage_percentage:0 } : {}) },
    ratings: empty ? [] : row.ratings, languages: empty ? langs.map((r) => language(r.language,0,0,0,0,0)) : langs, comparisons: empty ? [] : [row], comparison: null,
    quality: { unassigned_store_uses:0,unclassified_language_uses:empty ? 0 : 1 }, range:{ as_of:"2026-11-27T00:00:00Z" } });
  if (path.endsWith("/stores")) return Promise.resolve({ items: empty ? [] : [row], total: empty ? 0 : 1 });
  if (path.endsWith("/inventory")) return Promise.resolve({ items: empty ? [] : [{store_id:sid,store_name:"Alpha",template_id:sid,text:"Complete unused five star review",rating:5,language:"en",tags:["service"],in_cooldown:false}], total:empty ? 0 : 1 });
  if (path.endsWith("/trends")) return Promise.resolve({ items: empty ? [] : [{ date:"2026-11",total:4,en:2,hi:1,gu:0,unknown:1 }], grain:"month" });
  if (path.endsWith("/usage-history")) return Promise.resolve({ items: empty ? [] : [{ id:"copy-1",store_name:"Alpha",template_id:sid,rating:5,language:"unknown",tags:[],text:null,usage_status:"successful",current_cooldown_status:"cleared",copied_at:"2026-11-27T00:00:00Z" }], total: empty ? 0 : 1 });
  throw new Error("Unexpected API "+path);
}
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true; errorPath = ""; empty = false; get.mockImplementation(response);
  client = new QueryClient({ defaultOptions: { queries: { retry:false,gcTime:0 } } });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
const render = async (entry = "/super/review-analytics?view=all") => {
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><Location /><Routes><Route path="/super/review-analytics" element={<ReviewAnalytics />} /><Route path="/super/review-analytics/stores/:storeId" element={<ReviewAnalytics />} /></Routes></MemoryRouter></QueryClientProvider>));
  await flush();
};

test("renders actual API metrics, all global charts, and explicit unclassified history", async () => {
  await render();
  for (const title of ["Review Analytics","Active review templates","Reviews available","Reviews in cooldown","Overall review usage","Review availability overview","Language distribution","Store usage comparison","Store cooldown comparison","Language usage across stores","Review usage trend"]) expect(text()).toContain(title);
  expect(text()).toContain("1 historical copies have no reliable language attribution");
  expect(text()).toContain("Historical text unavailable"); expect(text()).toContain("Successful");
  expect(container.querySelector(`[data-testid="analytics-store-${sid}"]`)).not.toBeNull();
});

test("language and status filters reach summary, table, trends, and history without route reload", async () => {
  await render(); await change("Language","gu"); await change("Store status","active");
  for (const path of ["overview","stores","trends","usage-history"]) expect(get).toHaveBeenCalledWith(`/super/review-analytics/${path}`, expect.objectContaining({ language:"gu",status:"active" }));
  expect(container.querySelector('[data-testid="location"]').textContent).toContain("language=gu");
  expect(text()).toContain("Review Analytics");
});

test("store detail navigation keeps filters, shows all language charts, and returns globally", async () => {
  await render("/super/review-analytics?view=all&language=hi");
  await click(button("Language breakdown")); expect(button("Language breakdown").getAttribute("aria-expanded")).toBe("true");
  await click(Array.from(container.querySelectorAll("a")).find((element) => element.textContent === "View Analytics"));
  expect(container.querySelector('[data-testid="location"]').textContent).toContain(`/stores/${sid}?view=all&language=hi`);
  for (const title of ["Alpha review analytics","Language availability","Language cooldown","Language usage percentage","Store review activity by language","Store language breakdown"]) expect(text()).toContain(title);
  expect(get).toHaveBeenCalledWith("/super/review-analytics/overview",expect.objectContaining({ store_id:sid,language:"hi" }));
  await click(Array.from(container.querySelectorAll("a")).find((element) => element.textContent.includes("Back to global analytics")));
  expect(container.querySelector('[data-testid="location"]').textContent).toBe("/super/review-analytics?view=all&language=hi");
});

test("custom ranges wait for both dates then reach every analytics query", async () => {
  await render(); await change("Date range","custom"); expect(text()).toContain("Select both dates");
  await change("Start date","2026-11-01"); await change("End date","2026-11-20");
  expect(get).toHaveBeenCalledWith("/super/review-analytics/overview",expect.objectContaining({ period:"custom",start:"2026-11-01",end:"2026-11-20" }));
});

test("history validates template IDs and forwards rating and cooldown status filters", async () => {
  await render(); await change("History template ID","bad-id"); await click(button("Apply template filter"));
  expect(text()).toContain("Enter a valid 24-character review template ID");
  await change("History template ID",sid); await click(button("Apply template filter")); await change("History rating","5"); await change("History status","cleared");
  expect(get).toHaveBeenCalledWith("/super/review-analytics/usage-history",expect.objectContaining({ template_id:sid,rating:"5",usage_status:"cleared" }));
});

test("empty database results show zero KPIs and empty states without fake chart slices", async () => {
  empty=true; await render(); expect(text()).toContain("No data in this scope"); expect(text()).toContain("No matching stores"); expect(text()).toContain("No successful copies match"); expect(text()).not.toContain("NaN");
});

test("API failures are visible and a retry can recover", async () => {
  errorPath="/overview"; await render(); expect(text()).toContain("Analytics unavailable");
  errorPath=""; await click(button("Retry")); expect(text()).toContain("Active review templates");
  const calls=get.mock.calls.length; await click(button("Refresh")); expect(get.mock.calls.length).toBeGreaterThan(calls);
});


test("opens with searchable store details before opting into all-store analytics", async () => {
  await render("/super/review-analytics");
  expect(text()).toContain("Store performance");
  expect(text()).toContain("5 star cooldown %");
  expect(text()).not.toContain("Review availability overview");
  expect(get.mock.calls.some(([path]) => path.endsWith("/inventory"))).toBe(false);
  await click(button("All store analytics"));
  expect(text()).toContain("Review inventory by star rating");
  expect(text()).toContain("Complete unused five star review");
  await change("Inventory rating", "5");
  await change("Inventory availability", "cooldown");
  expect(get).toHaveBeenCalledWith("/super/review-analytics/inventory", expect.objectContaining({rating:"5",availability:"cooldown"}));
});

test("store dropdown searches the server as characters change without applying a store-name filter", async () => {
  await render();
  await click(container.querySelector('button[aria-label="Store"]'));
  const search = document.querySelector('input[aria-label="Search Store"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(search,"Al");
    search.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await flush();
  expect(get).toHaveBeenCalledWith("/super/review-analytics/options",{q:"Al",page:1});
  expect(document.querySelector('[role="option"]').textContent).toContain("All stores");
});
