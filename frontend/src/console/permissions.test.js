import { STORE_TABS, canViewTab, permissionRows, tabLabel } from "./permissions";

const store = { catalog_label: "Services", features: Object.fromEntries(Object.values(STORE_TABS).filter((tab) => tab.feature).map((tab) => [tab.feature, true])) };
const access = (denied = [], role = "owner") => ({ ready: true, data: { role }, can: (module) => !denied.includes(module) });

test.each(Object.keys(STORE_TABS))("%s hides whenever its View permission or feature is off", (id) => {
  const tab = STORE_TABS[id];
  expect(canViewTab(access(), id, store)).toBe(true);
  tab.modules.forEach((module) => expect(canViewTab(access([module]), id, store)).toBe(false));
  if (tab.feature) expect(canViewTab(access(), id, { features: {} })).toBe(false);
  expect(canViewTab({ ...access(), ready: false }, id, store)).toBe(false);
  expect(canViewTab(access([], "staff"), id, store)).toBe(!!tab.staff);
});

test("matrix labels match every tab, combine profile/branding, and identify functionality permissions", () => {
  const modules = Object.fromEntries([...new Set(Object.values(STORE_TABS).flatMap((tab) => tab.modules)), "languages", "points", "rewards", "domains", "notifications", "sharing", "widgets"].map((module) => [module, null]));
  const rows = permissionRows({ modules }, store);
  Object.keys(STORE_TABS).forEach((id) => expect(rows.find((row) => row.id === id).label).toBe(tabLabel(id, store)));
  expect(rows.find((row) => row.id === "profile").modules).toEqual(["profile", "branding"]);
  expect(rows.some((row) => row.id === "branding")).toBe(false);
  expect(rows.find((row) => row.id === "menu").label).toBe("Services");
  rows.filter((row) => !STORE_TABS[row.id]).forEach((row) => expect(row.label).toMatch(/\(not tab permission\)$/));
  expect(new Set(rows.flatMap((row) => row.modules))).toEqual(new Set(Object.keys(modules)));
});
