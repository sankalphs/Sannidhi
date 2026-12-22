import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tsconfigPaths()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    // Hash-heavy tests take milliseconds alone but can pass the 5 s default
    // when every CPU core runs a worker.
    testTimeout: 20_000,
    projects: [
      {
        extends: true,
        test: {
          name: "app",
          environment: "jsdom",
          include: ["tests/**/*.test.{ts,tsx}", "src/**/*.test.{ts,tsx}"],
          exclude: ["tests/convex/**"],
          setupFiles: ["./tests/setup.ts"],
        },
      },
      {
        // Runs the real Convex functions on an in-memory backend (tests/convex/harness.ts).
        extends: true,
        test: {
          name: "convex",
          environment: "edge-runtime",
          include: ["tests/convex/**/*.test.ts"],
          setupFiles: ["./tests/convex/setup.ts"],
          server: { deps: { inline: ["convex-test"] } },
        },
      },
    ],
  },
});
