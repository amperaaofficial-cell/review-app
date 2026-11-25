import { beginGoogleReview } from "./reviewHandoff";
import { copyText } from "../lib/clipboard";

jest.mock("../lib/clipboard", () => ({ copyText: jest.fn() }));
const url = "https://search.google.com/local/writereview?placeid=example";
let tab;
beforeEach(() => {
  jest.clearAllMocks();
  tab = { opener: window };
  window.open = jest.fn(() => tab);
  copyText.mockResolvedValue(true);
});

test("starts copying before opening Google, while both still have the tap gesture", async () => {
  const sequence = [];
  let finishCopy;
  copyText.mockImplementation(() => { sequence.push("copy"); return new Promise(resolve => { finishCopy = resolve; }); });
  window.open.mockImplementation(() => { sequence.push("open"); return tab; });
  const result = beginGoogleReview("My own experience", url);
  expect(sequence).toEqual(["copy", "open"]);
  expect(window.open).toHaveBeenCalledWith(url, "_blank");
  expect(tab.opener).toBe(null);
  expect(result.opened).toBe(true);
  finishCopy(true);
  await expect(result.copying).resolves.toBe(true);
});

test("opens Google even when both clipboard methods are denied", async () => {
  copyText.mockResolvedValue(false);
  const result = beginGoogleReview("Keep this text for manual copying", url);
  expect(window.open).toHaveBeenCalledWith(url, "_blank");
  expect(result.opened).toBe(true);
  await expect(result.copying).resolves.toBe(false);
});

test("unexpected clipboard errors still leave Google open", async () => {
  copyText.mockRejectedValue(new Error("Clipboard unavailable"));
  const result = beginGoogleReview("My review", url);
  expect(result.opened).toBe(true);
  await expect(result.copying).resolves.toBe(false);
});

test.each([() => null, () => { throw new Error("Popups blocked"); }])("reports blocked popups so the caller can open Google in the current tab", async (open) => {
  window.open.mockImplementation(open);
  const result = beginGoogleReview("My review", url);
  expect(result.opened).toBe(false);
  await expect(result.copying).resolves.toBe(true);
});
