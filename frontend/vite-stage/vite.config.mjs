// Separate migration exercise. Vercel and the main package keep using CRA.
import { defineConfig, loadEnv, transformWithOxc } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL(".", import.meta.url));
const frontend = path.resolve(root, "..");

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, frontend, "REACT_APP_");
  require("../buildPublicEnv.cjs").validatePublicEnv(env);
  const browserEnv = Object.fromEntries(Object.entries(env).filter(([key]) => key.startsWith("REACT_APP_")));
  browserEnv.NODE_ENV = mode === "production" ? "production" : "development";
  const tailwind = require("../tailwind.config.js");
  return {
    root, envDir: frontend, base: "/", publicDir: path.join(frontend, "public"),
    plugins: [{
      name: "existing-jsx-in-js", enforce: "pre",
      async transform(code, id) {
        if (id.replaceAll("\\", "/").includes("/src/") && id.endsWith(".js")) {
          return transformWithOxc(code, id, { lang: "jsx", jsx: { runtime: "automatic" } });
        }
      },
    }, react()],
    resolve: { alias: { "@": path.join(frontend, "src"), "/src": path.join(frontend, "src") }, dedupe: ["react", "react-dom"] },
    define: { "process.env": JSON.stringify(browserEnv) },
    css: { postcss: { plugins: [require("tailwindcss")({ ...tailwind, content: [path.join(frontend, "src/**/*.{js,jsx,ts,tsx}"), path.join(frontend, "public/index.html")] }), require("autoprefixer")()] } },
    server: { host: "127.0.0.1", port: 4173, fs: { allow: [frontend] },
      proxy: { "/api": { target: env.REACT_APP_BACKEND_URL || "http://127.0.0.1:8001", changeOrigin: true } } },
    build: { outDir: path.join(frontend, "build-vite"), emptyOutDir: true, sourcemap: true },
  };
});
