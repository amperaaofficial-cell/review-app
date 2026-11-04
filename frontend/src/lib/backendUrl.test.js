import { resolveBackendUrl } from "./backendUrl";

test.each([
  ["http://192.168.1.26:8001", "localhost", true, "http://localhost:8001"],
  ["http://192.168.1.26:8001", "127.0.0.1", true, "http://127.0.0.1:8001"],
  ["http://localhost:8001", "192.168.1.26", true, "http://192.168.1.26:8001"],
  ["http://192.168.1.26:8001", "192.168.1.26", true, "http://192.168.1.26:8001"],
  ["https://api.example.com", "localhost", true, "https://api.example.com"],
  ["http://api.example.com", "localhost", true, "http://api.example.com"],
  ["http://192.168.1.26:8001", "localhost", false, "http://192.168.1.26:8001"],
  ["http://localhost:8001", "shop.example.com", true, "http://localhost:8001"],
])("resolves %s from %s (development=%s)", (configured, host, development, expected) => {
  expect(resolveBackendUrl(configured, host, development)).toBe(expected);
});
