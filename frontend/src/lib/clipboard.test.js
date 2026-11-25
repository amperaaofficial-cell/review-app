import { copyText } from "./clipboard";

beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: jest.fn() } });
  document.execCommand = jest.fn(() => true);
});
afterEach(() => { document.body.innerHTML = ""; jest.restoreAllMocks(); });

test("uses the modern clipboard when available", async () => {
  navigator.clipboard.writeText.mockResolvedValue();
  await expect(copyText("Review text")).resolves.toBe(true);
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Review text");
  expect(document.execCommand).not.toHaveBeenCalled();
});

test("focuses and selects a mobile-compatible fallback and restores the original focus", async () => {
  navigator.clipboard.writeText.mockRejectedValue(new Error("Permission denied"));
  const button = document.createElement("button");
  document.body.appendChild(button); button.focus();
  document.execCommand.mockImplementation(() => {
    const textarea = document.activeElement;
    expect(textarea.tagName).toBe("TEXTAREA");
    expect(textarea.value).toBe("Review text");
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe(11);
    return true;
  });
  await expect(copyText("Review text")).resolves.toBe(true);
  expect(document.activeElement).toBe(button);
  expect(document.querySelector("textarea")).toBeNull();
});

test("reports denied copying and removes the temporary field", async () => {
  navigator.clipboard.writeText.mockRejectedValue(new Error("Permission denied"));
  document.execCommand.mockReturnValue(false);
  await expect(copyText("Review text")).resolves.toBe(false);
  expect(document.querySelector("textarea")).toBeNull();
});
