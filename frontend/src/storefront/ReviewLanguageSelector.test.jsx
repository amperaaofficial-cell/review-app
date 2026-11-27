import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { ReviewLanguageSelector } from "./ReviewLanguageSelector";

jest.mock("framer-motion", () => {
  const React = require("react");
  return { AnimatePresence: ({ children }) => children, useReducedMotion: () => false,
    motion: { div: React.forwardRef(({ initial, animate, exit, transition, ...props }, ref) => <div ref={ref} {...props} />) } };
});
let container, root, change, bannerClick;
const node = (id) => container.querySelector(`[data-testid="${id}"]`);
const click = async (id) => { await act(async () => { node(id).click(); }); };
const key = async (target, value) => { await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true })); }); };
function Host({ initial = "en", langs = ["en", "hi", "gu"] }) {
  const [lang, setLang] = useState(initial);
  return <div onClick={bannerClick}><ReviewLanguageSelector langs={langs} lang={lang} setLang={(value) => { change(value); setLang(value); }} /><button data-testid="outside">Outside</button></div>;
}
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true; change = jest.fn(); bannerClick = jest.fn();
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const render = async (props = {}) => { await act(async () => root.render(<Host {...props} />)); };

test("default is only a compact translation icon with no language text or menu", async () => {
  await render(); const trigger = node("customer-lang-trigger");
  expect(trigger.querySelector("img").getAttribute("src")).toBeTruthy(); expect(trigger.textContent).toBe("");
  expect(trigger.getAttribute("aria-expanded")).toBe("false"); expect(trigger.getAttribute("aria-label")).toBe("Review language");
  expect(node("customer-lang-menu")).toBeNull(); expect(node("customer-lang-en")).toBeNull();
});

test("trigger toggles three native language options and highlights the current one", async () => {
  await render({ initial: "gu" }); await click("customer-lang-trigger");
  expect(node("customer-lang-en").textContent).toBe("English"); expect(node("customer-lang-hi").textContent).toBe("हिंदी"); expect(node("customer-lang-gu").textContent).toBe("ગુજરાતી");
  expect(node("customer-lang-gu").getAttribute("aria-checked")).toBe("true"); expect(node("customer-lang-en").getAttribute("aria-checked")).toBe("false");
  expect(node("customer-lang-menu").className).toContain("left-[calc(100%+0.5rem)] top-0"); expect(node("customer-lang-menu").className).toContain("max-w-");
  await click("customer-lang-trigger"); expect(node("customer-lang-menu")).toBeNull(); expect(change).not.toHaveBeenCalled();
});

test.each(["en", "hi", "gu"])("selecting %s calls the existing callback and closes the menu", async (language) => {
  await render(); await click("customer-lang-trigger"); await click(`customer-lang-${language}`);
  expect(change).toHaveBeenCalledWith(language); expect(node("customer-lang-menu")).toBeNull(); expect(document.activeElement).toBe(node("customer-lang-trigger"));
  await click("customer-lang-trigger"); expect(node(`customer-lang-${language}`).getAttribute("aria-checked")).toBe("true");
});

test("outside clicks and pointer presses dismiss without changing the language", async () => {
  await render(); await click("customer-lang-trigger"); await click("outside"); expect(node("customer-lang-menu")).toBeNull();
  await click("customer-lang-trigger"); await act(async () => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
  expect(node("customer-lang-menu")).toBeNull(); expect(change).not.toHaveBeenCalled();
});

test("Escape closes and returns focus to the icon", async () => {
  await render(); await click("customer-lang-trigger"); expect(document.activeElement).toBe(node("customer-lang-en"));
  await key(document.activeElement, "Escape"); expect(node("customer-lang-menu")).toBeNull(); expect(document.activeElement).toBe(node("customer-lang-trigger"));
});

test("arrow keys, Home and End move option focus without changing language", async () => {
  await render(); await key(node("customer-lang-trigger"), "ArrowDown");
  await key(document.activeElement, "ArrowDown"); expect(document.activeElement).toBe(node("customer-lang-hi"));
  await key(document.activeElement, "End"); expect(document.activeElement).toBe(node("customer-lang-gu"));
  await key(document.activeElement, "Home"); expect(document.activeElement).toBe(node("customer-lang-en"));
  await key(document.activeElement, "ArrowUp"); expect(document.activeElement).toBe(node("customer-lang-gu")); expect(change).not.toHaveBeenCalled();
});

test("selector and option clicks never propagate into banner actions", async () => {
  await render(); await click("customer-lang-trigger"); await click("customer-lang-hi"); expect(bannerClick).not.toHaveBeenCalled();
});

test("a single enabled language preserves the existing hidden-selector behavior", async () => {
  await render({ langs: ["en"] }); expect(node("customer-lang-trigger")).toBeNull();
});
