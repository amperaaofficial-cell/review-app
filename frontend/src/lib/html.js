export const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

export const safePrintColor = (value) => /^#[a-f0-9]{3}(?:[a-f0-9]{3})?$/i.test(value || "") ? value : "#2563EB";
