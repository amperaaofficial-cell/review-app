import { makeT, tr, LANG_LABELS } from "./i18n";
import { REVIEW_TAG_LABELS, reviewTagLabel, reviewTopicKey } from "./reviewTagLabels";

test.each(["en", "hi", "gu", "fr"])("interface strings stay English for %s", (lang) => {
  const t = makeT(lang);
  expect(t("home")).toBe("Home"); expect(t("howWas")).toBe("How was your experience?");
  expect(t("pickKeywords")).toBe("What did you like? Pick one or more");
  expect(t("generateReview")).toBe("Generate Review"); expect(t("generateAgain")).toBe("Regenerate");
  expect(t("writeOwn")).toBe("Write my own review"); expect(t("r5")).toBe("Excellent");
  expect(t("voiceDenied")).toMatch(/^Microphone access/);
  expect(t("collectN", { n: 4 })).toBe("Collect 4 stamps");
});

test("menu and offer content always use English translations or their base fields", () => {
  const item = { name: "Base item", translations: { en: { name: "English item" }, gu: { name: "ગુજરાતી નામ" }, hi: { name: "हिंदी नाम" } } };
  expect(tr(item, "name", "gu")).toBe("English item");
  expect(tr({ name: "Base item", translations: { hi: { name: "हिंदी नाम" } } }, "name", "hi")).toBe("Base item");
});

test("all seeded industry keys and the requested additional topics have three label languages", () => {
  const keys = ["food_quality", "taste", "staff", "hygiene", "ambience", "service", "pricing", "haircut", "styling", "cleanliness", "waiting_time", "communication", "facilities", "product_quality", "price", "collection", "value", "consultation", "comfort"];
  keys.forEach((key) => ["en", "hi", "gu"].forEach((lang) => expect(REVIEW_TAG_LABELS[key][lang]).toBeTruthy()));
});

test("custom database label maps are resolved centrally without translating keys", () => {
  const topic = { key: " CUSTOM_KEY ", labels: { en: "Custom topic", hi: "विशेष विषय", gu: "ખાસ વિષય" } };
  expect(reviewTopicKey(topic)).toBe("custom_key");
  expect(reviewTagLabel(topic, "gu")).toBe("ખાસ વિષય");
  expect(reviewTagLabel({ key: "haircut" }, "hi")).toBe("हेयरकट");
  expect(reviewTagLabel({ key: "new_service", labels: { en: "New Service" } }, "gu")).toBe("New Service");
  expect(topic.key).toBe(" CUSTOM_KEY ");
});

test("account language preference names remain English", () => {
  expect(LANG_LABELS).toEqual({ en: "English", hi: "Hindi", gu: "Gujarati" });
});
