import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { ReviewFlow } from "./ReviewFlow";
import { api } from "@/lib/api";
import { makeT } from "./i18n";
import { availableReviewTopics } from "./reviewTagLabels";
jest.mock("@/lib/api", () => ({ api: { post: jest.fn() }, errMsg: (e) => e.message, sessionId: () => "test-session", fmtDate: (d) => d }));
jest.mock("sonner", () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock("@/storefront/useReviewDictation", () => {
  const stop = jest.fn();
  return { useReviewDictation: () => ({ stop, toggle: jest.fn(), listening: false }) };
});
const store = { id: "store-id", slug: "salon", industry: "salon", features: {}, topics: [
  { id: "topic-1", key: "haircut", labels: { en: "Haircut" } },
  { id: "topic-2", key: "staff", labels: { en: "Staff" } },
] };
let container, root;
const click = async (id) => { await act(async () => container.querySelector(`[data-testid="${id}"]`).click()); };
const finish = async () => { await act(async () => { await Promise.resolve(); jest.advanceTimersByTime(2000); }); };
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers("legacy"); jest.clearAllMocks(); sessionStorage.clear();
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); jest.useRealTimers(); });
const render = async (preview = false) => { await act(async () => root.render(<ReviewFlow store={store} preview={preview} t={makeT("en")} lang="en" />)); };
test("sends exact topic keys and preserves them when regenerating", async () => {
  api.post.mockResolvedValue({ data: { items: [{ id: "template-1", text: "A great haircut" }], cycled: false } });
  await render(); await click("customer-star-5"); await click("topic-chip-haircut"); await click("topic-chip-staff");
  await click("generate-review-btn"); await finish();
  expect(api.post).toHaveBeenLastCalledWith("/public/stores/salon/suggestions", expect.objectContaining({ rating: 5, language: "en", topics: ["haircut", "staff"] }));
  await click("regenerate-review-btn"); await finish();
  expect(api.post).toHaveBeenLastCalledWith("/public/stores/salon/suggestions", expect.objectContaining({ regenerate: true, topics: ["haircut", "staff"], exclude_ids: ["template-1"] }));
});
test("empty results explain the mismatch and keep topics selected", async () => {
  api.post.mockResolvedValue({ data: { items: [], cycled: false } });
  await render(); await click("customer-star-5"); await click("topic-chip-haircut"); await click("generate-review-btn"); await finish();
  expect(container.querySelector('[data-testid="suggestions-exhausted"]').textContent).toBe("No reviews available in this language for your selected topics. Try selecting different topics or another language.");
  expect(container.querySelector('[data-testid="topic-chip-haircut"]').getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector('[data-testid="write-own-review-btn"]')).not.toBeNull();
});
test("preview requests real templates with industry and selected tags", async () => {
  api.post.mockResolvedValue({ data: { items: [{ id: "real-template", text: "Actual imported haircut review" }], cycled: false } });
  await render(true); await click("customer-star-4"); await click("topic-chip-haircut"); await click("generate-review-btn"); await finish();
  expect(api.post).toHaveBeenLastCalledWith("/public/review-preview", expect.objectContaining({ store_id: "store-id", industry: "salon", rating: 4, language: "en", topics: ["haircut"] }));
  expect(container.querySelector('[data-testid="suggested-review-text-0"]').textContent).toBe("Actual imported haircut review");
});


test("selecting any star centers the tags and preserves generation scrolling", async () => {
  const original = Element.prototype.scrollIntoView;
  const scroll = jest.fn();
  Element.prototype.scrollIntoView = scroll;
  try {
    api.post.mockResolvedValue({ data: { items: [{ id: "template-1", text: "A great haircut" }], cycled: false } });
    await render();
    expect(scroll).not.toHaveBeenCalled();
    await click("customer-star-4");
    expect(scroll).toHaveBeenLastCalledWith({ behavior: "smooth", block: "center" });
    expect(scroll.mock.instances[0]).toBe(container.querySelector('[data-testid="review-topics"]'));
    await click("customer-star-4");
    expect(scroll).toHaveBeenCalledTimes(2);
    await click("topic-chip-haircut");
    expect(scroll).toHaveBeenCalledTimes(2);
    await click("generate-review-btn");
    expect(scroll).toHaveBeenCalledTimes(3);
    expect(scroll.mock.instances[2]).toBe(container.querySelector('[data-testid="review-generating"]'));
  } finally {
    Element.prototype.scrollIntoView = original;
  }
});

test("each selected review centers the Google button without opening Google, while editing stays in place", async () => {
  const original = Element.prototype.scrollIntoView;
  const scroll = jest.fn(); Element.prototype.scrollIntoView = scroll;
  try {
    api.post.mockResolvedValue({ data: { items: [1, 2, 3].map((n) => ({ id: `review-${n}`, text: `Clinic review ${n}` })), cycled: false } });
    await act(async () => root.render(<ReviewFlow store={{ ...store, google_review_url: "https://example.test/review" }} />));
    await click("customer-star-5"); await click("topic-chip-staff"); await click("generate-review-btn"); await finish();
    for (let i = 0; i < 3; i++) {
      scroll.mockClear();
      await click(`select-review-${i}`);
      const button = container.querySelector('[data-testid="open-google-review-btn"]');
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll.mock.instances[0]).toBe(button);
      expect(scroll).toHaveBeenLastCalledWith({ behavior: "smooth", block: "center" });
      expect(button.classList.contains("mx-auto")).toBe(true);
      expect(button.classList.contains("justify-center")).toBe(true);
    }
    scroll.mockClear(); await click("edit-review-2");
    expect(scroll).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="review-draft-2"]')).not.toBeNull();
    expect(api.post).toHaveBeenCalledTimes(1);
  } finally { Element.prototype.scrollIntoView = original; }
});

test("duplicate care experience chips collapse after filtering by rating and active status", () => {
  const topics = [
    { key: "care", labels: { en: "Care experience" }, ratings: [1, 2] },
    { key: "care_experience", labels: { en: "Care Experience" }, ratings: [4, 5] },
    { key: "care_duplicate", labels: { en: "Care experience" }, ratings: [4, 5] },
    { key: "staff", labels: { en: "Staff" }, active: false },
  ];
  expect(availableReviewTopics(topics, 5).map((t) => t.key)).toEqual(["care_experience"]);
  expect(availableReviewTopics(topics, 1).map((t) => t.key)).toEqual(["care"]);
});
