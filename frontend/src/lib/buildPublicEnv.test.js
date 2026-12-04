const { validatePublicEnv } = require("../../buildPublicEnv.cjs");

test("public URLs and OAuth client identifiers remain supported", () => {
  expect(() => validatePublicEnv({ REACT_APP_BACKEND_URL: "https://api.example.com", REACT_APP_GOOGLE_CLIENT_ID: "public-client-id", JWT_SECRET: "server-only" })).not.toThrow();
});

test.each(["REACT_APP_JWT_SECRET", "REACT_APP_RESEND_API_KEY", "REACT_APP_MONGO_URL", "REACT_APP_R2_ACCESS_KEY_ID", "REACT_APP_ACCESS_TOKEN"])("build rejects private browser variable %s without revealing its value", (key) => {
  const value = "synthetic-private-value-that-must-not-be-printed";
  try {
    validatePublicEnv({ [key]: value });
    throw new Error("Expected private variable rejection");
  } catch (error) {
    expect(error.message).toContain(key);
    expect(error.message).not.toContain(value);
    expect(error.message).not.toContain("Expected private variable rejection");
  }
});
