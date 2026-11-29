import { currencySymbol, money } from "./hooks";

test("INR prices use the rupee sign and Indian digit grouping", () => {
  expect(money({ currency: "INR" }, 14500)).toBe("\u20b914,500");
  expect(money({ currency: "inr" }, 125000)).toBe("\u20b91,25,000");
  expect(money({ currency: "\u20b9" }, 950)).toBe("\u20b9950");
  expect(currencySymbol({})).toBe("\u20b9");
});

test("other store currencies and unavailable prices remain distinct", () => {
  expect(money({ currency: "USD" }, 20)).toBe("USD20");
  expect(money({ currency: "INR" }, null)).toBe("");
});
