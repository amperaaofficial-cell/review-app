import React, { act } from "react";
import { createRoot } from "react-dom/client";
import QrCodes from "./QrCodes";
jest.mock("@/lib/backendUrl", () => ({ resolveBackendUrl: () => "http://localhost:8000" }));
jest.mock("@/console/v3/Setup", () => ({ DynamicQr: ({ defaultKind }) => <div data-testid="dynamic-type">{defaultKind}</div> }));
jest.mock("qrcode.react", () => ({
  QRCodeSVG: require("react").forwardRef(({ value, marginSize, imageSettings }, ref) => <svg ref={ref} data-value={value} data-margin={marginSize} data-logo={imageSettings?.src} data-logo-width={imageSettings?.width} />),
  QRCodeCanvas: require("react").forwardRef(({ value, marginSize, imageSettings }, ref) => <canvas ref={ref} data-value={value} data-margin={marginSize} data-logo={imageSettings?.src} data-logo-width={imageSettings?.width} />),
}));

test("denied export permission disables QR downloads and printing", async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div"); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => root.render(<QrCodes canExport={false} store={{ id: "store-a", slug: "demo", name: "Demo", features: { qr_codes: true } }} />));
  ["admin-qr-download-png-review", "admin-qr-download-svg-review", "admin-qr-print-review"].forEach((id) => expect(container.querySelector(`[data-testid="${id}"]`).disabled).toBe(true));
  await act(async () => root.unmount()); container.remove();
});
test("public QR URLs use the frontend, keep four-module margins, and table creation defaults to table", async () => {
  const { PUBLIC_ORIGIN, API_BASE } = require("@/lib/api");
  expect(API_BASE).toBe("http://localhost:8000/api"); expect(PUBLIC_ORIGIN).toBe(window.location.origin);
  const container = document.createElement("div"); document.body.appendChild(container); const root = createRoot(container);
  global.IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => root.render(<QrCodes store={{ id: "store-a", slug: "demo", name: "Demo", logo_url: "https://example.com/logo.png", features: { qr_codes: true, ordering: true, reviews: true }, google_review_url: "https://example.com/review" }} />));
  expect(container.querySelector('[data-testid="qr-url-review"]').textContent).toBe(`${window.location.origin}/s/demo/review?src=qr`);
  expect(container.querySelector('[data-testid="qr-url-google"]').textContent).toBe(`${window.location.origin}/api/public/go/demo`);
  expect(container.querySelector('[data-testid="dynamic-type"]').textContent).toBe("table");
  container.querySelectorAll("svg[data-value]").forEach(el => expect(el.getAttribute("data-logo-width")).toBe("44"));
  container.querySelectorAll("canvas[data-value]").forEach(el => expect(el.getAttribute("data-logo-width")).toBe("225"));
  container.querySelectorAll('[data-margin]').forEach((el) => expect(el.getAttribute('data-margin')).toBe("4"));
  await act(async () => root.unmount()); container.remove();
});


test("Amperaa QR uses the supplied bundled logo even when its store logo is missing", async () => {
  const container = document.createElement("div"); document.body.appendChild(container); const root = createRoot(container);
  global.IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => root.render(<QrCodes store={{slug:"amperaa",name:"Amperaa",features:{qr_codes:true}}}/>));
  expect(container.querySelector("svg[data-value]").getAttribute("data-logo")).toBe(window.location.origin + "/images/amperaa-qr-logo.jpeg");
  expect(container.querySelector("svg[data-value]").getAttribute("data-logo-width")).toBe("44");
  expect(container.textContent).toContain("/s/amperaa/review?src=qr");
  expect(container.textContent).not.toContain("Business engagement QR");
  await act(async () => root.unmount()); container.remove();
});
