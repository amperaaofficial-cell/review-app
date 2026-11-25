function legacyCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  const previousFocus = document.activeElement;
  let ok = false;
  try {
    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange(0, text.length);
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  previousFocus?.focus?.({ preventScroll: true });
  return ok;
}

// Runs the server claim and writes to clipboard inside the same user gesture where supported.
export async function claimAndCopy(claim, text) {
  let claimed = false;
  const p = claim().then((r) => {
    claimed = true;
    return r;
  });
  if (window.ClipboardItem && navigator.clipboard?.write) {
    try {
      const blob = p.then(() => new Blob([text], { type: "text/plain" }));
      await navigator.clipboard.write([new window.ClipboardItem({ "text/plain": blob })]);
      return true;
    } catch (e) {
      if (!claimed) await p;
    }
  } else {
    await p;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopy(text);
  }
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopy(text);
  }
}
