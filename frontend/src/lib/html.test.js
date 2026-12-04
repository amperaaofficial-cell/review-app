import { escapeHtml, safePrintColor } from "./html";

test("stored business markup stays text in printed QR documents", () => {
  expect(escapeHtml('</title><script>alert("x")</script>')).toBe('&lt;/title&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  expect(escapeHtml("Cafe & 'Tea'")).toBe("Cafe &amp; &#39;Tea&#39;");
  expect(safePrintColor("red;} </style><script>bad()</script>")).toBe("#2563EB");
  expect(safePrintColor("#12ab34")).toBe("#12ab34");
});
