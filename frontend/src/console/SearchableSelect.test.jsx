import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import SearchableSelect from "./SearchableSelect";
let container, root;
function Filter() {
  const [value, setValue] = useState("");
  return <SearchableSelect aria-label="Test store" value={value} onChange={(e) => setValue(e.target.value)}>
    <option value="">All stores</option><option value="alpha">Alpha Clinic</option><option value="beta">Beta Cafe</option><option value="disabled" disabled>Disabled store</option>
  </SearchableSelect>;
}
beforeEach(async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  await act(async () => root.render(<Filter />));
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const open = async () => act(async () => container.querySelector("button").click());
const type = async (value) => act(async () => {
  const input = document.querySelector('[role="combobox"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input,value);
  input.dispatchEvent(new Event("input",{bubbles:true}));
});
test("filters immediately, selects by click, and retains the selection when reopened", async () => {
  await open(); await type("bet");
  expect([...document.querySelectorAll('[role="option"]')].map(e=>e.textContent)).toEqual(["All stores","Beta Cafe"]);
  await act(async () => document.querySelectorAll('[role="option"]')[1].click());
  expect(container.querySelector("button").textContent).toContain("Beta Cafe");
  expect(container.querySelector("select").value).toBe("beta");
  await open();
  expect(document.querySelector('[role="option"][aria-selected="true"]').textContent).toBe("Beta Cafe");
});
test("supports keyboard selection and reports no matches while keeping All stores available", async () => {
  await open(); await type("unknown");
  expect(document.body.textContent).toContain("No matching options");
  await type("alpha");
  const input = document.querySelector('[role="combobox"]');
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true})));
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})));
  expect(container.querySelector("select").value).toBe("alpha");
});
