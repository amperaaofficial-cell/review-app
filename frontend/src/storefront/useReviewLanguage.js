import { useState } from "react";

const SUPPORTED = ["en", "hi", "gu"];

function storedLanguage(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

// This preference belongs only to review content, never to the application UI.
// The former amp_lang_* global preference is intentionally ignored.
export function useReviewLanguage(store) {
  const configured = store.enabled_languages?.length ? store.enabled_languages : [store.default_language || "en"];
  const langs = [...new Set(configured.filter((lang) => SUPPORTED.includes(lang)))];
  if (!langs.length) langs.push("en");
  const key = `amp_review_language_${store.id || store.slug}`;
  const [selection, setSelection] = useState(() => ({ key, language: storedLanguage(key) }));
  const preferred = selection.key === key ? selection.language : storedLanguage(key);
  const reviewLang = langs.includes(preferred) ? preferred : langs.includes("en") ? "en" : langs[0];
  const setReviewLang = (language) => {
    if (!langs.includes(language)) return;
    setSelection({ key, language });
    try { sessionStorage.setItem(key, language); } catch { /* Content selection still works without storage. */ }
  };
  return { langs, reviewLang, setReviewLang };
}
