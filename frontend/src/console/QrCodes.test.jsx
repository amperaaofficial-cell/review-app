import React, { act } from "react";
import { createRoot } from "react-dom/client";
import QrCodes from "./QrCodes";
jest.mock("@/lib/backendUrl", () => ({ resolveBackendUrl: () => "http://localhost:8000" }));
jest.mock("@/console/v3/Setup", () => ({ DynamicQr: ({ defaultKind }) => <div data-testid="dynamic-type">{defaultKind}</div> }));
jest.mock("qrcode.react", () => ({
  QRCodeSVG: require("react").forwardRef(({ value, marginSize }, ref) => <svg ref={ref} data-value={value} data-margin={marginSize} />),
  QRCodeCanvas: require("react").forwardRef(({ value, marginSize }, ref) => <canvas ref={ref} data-value={value} data-margin={marginSize} />),
}));
test("public QR URLs use the frontend, keep four-module margins, and table creation defaults to table", async () => {
  const { PUBLIC_ORIGIN, API_BASE } = require("@/lib/api");
  expect(API_BASE).toBe("http://localhost:8000/api"); expect(PUBLIC_ORIGIN).toBe(window.location.origin);
  const container = document.createElement("div"); document.body.appendChild(container); const root = createRoot(container);
  global.IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => root.render(<QrCodes store={{ id: "store-a", slug: "demo", name: "Demo", features: { qr_codes: true, ordering: true, reviews: true }, google_review_url: "https://example.com/review" }} />));
  expect(container.querySelector('[data-testid="qr-url-engage"]').textContent).toBe(`${window.location.origin}/s/demo?src=qr`);
  expect(container.querySelector('[data-testid="qr-url-google"]').textContent).toBe(`${window.location.origin}/api/public/go/demo`);
  expect(container.querySelector('[data-testid="dynamic-type"]').textContent).toBe("table");
  container.querySelectorAll('[data-margin]').forEach((el) => expect(el.getAttribute('data-margin')).toBe("4"));
  await act(async () => root.unmount()); container.remove();
});
