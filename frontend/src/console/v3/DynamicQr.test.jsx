import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { DynamicQr } from "./Setup";
jest.mock("@/console/ServiceDesk", () => ({ ServiceTeamForm: () => null }));
let mockCrud;
jest.mock("@/lib/api", () => ({ PUBLIC_ORIGIN: "http://localhost:3000", API_BASE: "http://localhost:8000/api", api: {}, get: jest.fn() }));
jest.mock("@/console/v3/kitv3", () => ({ Guard: ({ children }) => children({ can: () => true }), Crud: (props) => { mockCrud = props; return props.extraRow({ code: "STABLE123", label: "Table 4", template: "minimal" }); } }));
jest.mock("qrcode.react", () => ({ QRCodeCanvas: ({ value, marginSize }) => <canvas data-value={value} data-margin={marginSize} /> }));
test("dynamic QR downloads use permanent frontend URLs and reliable margins", async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div"); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => root.render(<DynamicQr storeId="store-a" defaultKind="table" />));
  expect(mockCrud.fields.find((f) => f.k === "kind").def).toBe("table");
  expect(container.querySelector("canvas").getAttribute("data-value")).toBe("http://localhost:3000/q/STABLE123");
  expect(container.querySelector("canvas").getAttribute("data-margin")).toBe("4");
  expect(container.querySelector("a").href).toBe("http://localhost:3000/q/STABLE123");
  await act(async () => root.unmount()); container.remove();
});
