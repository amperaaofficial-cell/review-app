import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { HomeView } from "./Home";

jest.mock("./hooks", () => ({ getRecent: () => [], money: () => "" }));
jest.mock("./parts", () => ({ Hero: () => null, SectionTitle: ({ children }) => <h2>{children}</h2>, Cta: () => null }));
let root, container;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const render = async (gallery, home_sections) => act(async () => root.render(<HomeView store={{ name: "Store", slug: "store", features: {}, gallery, home_sections }} t={(key) => key} lang="en" go={() => {}} />));

test("new gallery photos display in saved order even on older stores with no gallery section", async () => {
  const photos = ["https://example.test/new.jpg", "https://example.test/other.jpg"];
  await render(photos, [{ key: "info", visible: true }]);
  const shown = [...container.querySelectorAll('[data-testid^="gallery-photo-"] img')].map((img) => img.getAttribute("src"));
  expect(shown).toEqual(photos);
});

test("an explicitly hidden gallery stays hidden and removing every photo hides the strip", async () => {
  await render(["https://example.test/photo.jpg"], [{ key: "gallery", visible: false }]);
  expect(container.querySelector('[data-testid="gallery-photo-0"]')).toBeNull();
  await render([], [{ key: "gallery", visible: true }]);
  expect(container.querySelector('[data-testid="gallery-photo-0"]')).toBeNull();
});
