import { copyText } from "../lib/clipboard";

// Start both browser actions during the tap, before any server request or await.
// Clipboard access must start before window.open consumes user activation.
export function beginGoogleReview(text, url) {
  const copying = copyText(text).catch(() => false);
  let opened = false;
  try {
    const tab = window.open(url, "_blank");
    if (tab) {
      opened = true;
      tab.opener = null;
    }
  } catch {
    // The caller can use same-tab navigation when popups are unavailable.
  }
  return { copying, opened };
}
