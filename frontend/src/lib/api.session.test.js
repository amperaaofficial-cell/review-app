import { AxiosError } from "axios";
import { api } from "./api";

let originalAdapter;
beforeEach(() => { originalAdapter = api.defaults.adapter; });
afterEach(() => { api.defaults.adapter = originalAdapter; });

const response = (config, status, data) => ({ config, status, data, headers: {}, statusText: String(status) });
const reject = (config, status) => Promise.reject(new AxiosError("HTTP failure", "ERR_BAD_RESPONSE", config, null, response(config, status, {})));

test("an anonymous protected 401 never creates a refresh request", async () => {
  const calls = [];
  api.defaults.adapter = (config) => {
    calls.push(config.url);
    return config.url === "/auth/session" ? Promise.resolve(response(config, 200, null)) : reject(config, 401);
  };
  await expect(api.get("/private-test")).rejects.toBeDefined();
  expect(calls).toEqual(["/private-test", "/auth/session"]);
});

test("refresh overlap retries the in-progress rotation instead of signing the user out", async () => {
  let refreshed = false, rotations = 0;
  api.defaults.adapter = (config) => {
    if (config.url === "/auth/refresh") {
      rotations += 1;
      if (rotations === 1) return reject(config, 409);
      refreshed = true;
      return Promise.resolve(response(config, 200, { ok: true }));
    }
    if (config.url === "/auth/session" || !refreshed) return reject(config, 401);
    return Promise.resolve(response(config, 200, { safe: true }));
  };
  expect((await api.get("/private-test")).data).toEqual({ safe: true });
  expect(rotations).toBe(2);
});

test("concurrent expired requests share one renewal", async () => {
  let refreshed = false, rotations = 0;
  api.defaults.adapter = (config) => {
    if (config.url === "/auth/refresh") { rotations += 1; refreshed = true; return Promise.resolve(response(config, 200, {})); }
    if (config.url === "/auth/session" || !refreshed) return reject(config, 401);
    return Promise.resolve(response(config, 200, {}));
  };
  await Promise.all([api.get("/private-a"), api.get("/private-b")]);
  expect(rotations).toBe(1);
});

test.each(["/auth/google/link", "/auth/google/unlink"])("protected Google operation %s can renew an expired session", async (url) => {
  let refreshed = false, rotations = 0;
  api.defaults.adapter = (config) => {
    if (config.url === "/auth/refresh") { rotations += 1; refreshed = true; return Promise.resolve(response(config, 200, {})); }
    if (config.url === "/auth/session" || !refreshed) return reject(config, 401);
    return Promise.resolve(response(config, 200, { ok: true }));
  };
  await api.post(url, {});
  expect(rotations).toBe(1);
});

test("a rejected Google sign-in credential never starts session renewal", async () => {
  const calls = [];
  api.defaults.adapter = (config) => { calls.push(config.url); return reject(config, 401); };
  await expect(api.post("/auth/google", { credential: "invalid-test-credential" })).rejects.toBeDefined();
  expect(calls).toEqual(["/auth/google"]);
});
