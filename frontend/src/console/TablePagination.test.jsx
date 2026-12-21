import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TableWrap, Pager, usePagedTableQuery } from "./TablePagination";
import { get } from "@/lib/api";

jest.mock("@/lib/api", () => ({ get: jest.fn(), errMsg: (e) => e.message }));
let container, root, client;
const settle = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
const click = async (selector) => { await act(async () => container.querySelector(selector).click()); await settle(); };
const rows = (start, length) => Array.from({ length }, (_, i) => <tr key={start + i}><td>Record {start + i}</td></tr>);
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); jest.clearAllMocks(); });

test("local table pages replace rows, preserve the heading and keep navigation outside the scroll area", async () => {
  await act(async () => root.render(<TableWrap><h2>Configuration</h2><table><thead><tr><th>Name</th></tr></thead><tbody>{rows(1, 45)}</tbody></table></TableWrap>));
  expect(container.querySelectorAll("tbody tr")).toHaveLength(20);
  expect(container.querySelector(".table-viewport nav")).toBeNull();
  await click('[aria-label="Next page"]');
  expect(container.querySelector("tbody").textContent).toContain("Record 21");
  expect(container.querySelector("tbody").textContent).not.toContain("Record 1Record");
  expect(container.querySelector('[role="status"]').textContent).toBe("21–40 of 45 items");
  const select = container.querySelector('[aria-label="Rows per page"]');
  await act(async () => { select.value = "10"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(container.querySelectorAll("tbody tr")).toHaveLength(10);
  expect(container.querySelector('[aria-current="page"]').textContent).toBe("1");
});

test("millions of records produce a bounded page strip and support jumping to the last page", async () => {
  const setPage = jest.fn();
  await act(async () => root.render(<Pager page={25000} size={20} total={1000001} setPage={setPage} />));
  expect(container.querySelectorAll("button").length).toBeLessThanOrEqual(9);
  const expectedRange = `${(499981).toLocaleString()}–${(500000).toLocaleString()} of ${(1000001).toLocaleString()} items`;
  expect(container.querySelector('[role="status"]').textContent).toBe(expectedRange);
  await click('[aria-label="Page 50001"]');
  expect(setPage).toHaveBeenLastCalledWith(50001);
});

test("unknown totals during a request do not reset the selected page", async () => {
  const setPage = jest.fn();
  await act(async () => root.render(<Pager page={3} size={20} total={undefined} setPage={setPage} />));
  expect(setPage).not.toHaveBeenCalled();
  await act(async () => root.render(<Pager page={3} size={20} total={21} setPage={setPage} />));
  expect(setPage).toHaveBeenCalledWith(2);
});

function RemoteTable() {
  const [filter, setFilter] = useState("");
  const q = usePagedTableQuery({ queryKey: ["records", filter], url: "/records", params: { filter } });
  return <><button onClick={() => setFilter("filtered")}>Filter</button><TableWrap pagination={q.paging}><table><tbody>{(q.data || []).map((r) => <tr key={r.id}><td>{r.id}</td></tr>)}</tbody></table></TableWrap></>;
}
test("remote pages send page and size, replace rows, and reset after filtering without fetching the whole collection", async () => {
  get.mockImplementation(async (_, { page, size }) => ({ items: [{ id: `page-${page}-size-${size}` }], total: 1000000 }));
  await act(async () => root.render(<QueryClientProvider client={client}><RemoteTable /></QueryClientProvider>)); await settle();
  await click('[aria-label="Next page"]');
  expect(get).toHaveBeenLastCalledWith("/records", { filter: "", page: 2, size: 20 });
  expect(container.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(container.querySelector("tbody").textContent).toBe("page-2-size-20");
  await click("button");
  expect(get).toHaveBeenLastCalledWith("/records", { filter: "filtered", page: 1, size: 20 });
});

test("a failed page request stays on that page and can be retried", async () => {
  let fail = true;
  get.mockImplementation(async (_, { page }) => {
    if (page === 2 && fail) throw new Error("Connection interrupted");
    return { items: [{ id: `page-${page}` }], total: 40 };
  });
  await act(async () => root.render(<QueryClientProvider client={client}><RemoteTable /></QueryClientProvider>)); await settle();
  await click('[aria-label="Next page"]');
  expect(container.querySelector('[role="alert"]').textContent).toContain("Connection interrupted");
  expect(get).toHaveBeenLastCalledWith("/records", { filter: "", page: 2, size: 20 });
  fail = false;
  const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry");
  await act(async () => retry.click()); await settle();
  expect(container.querySelector("tbody").textContent).toBe("page-2");
});
