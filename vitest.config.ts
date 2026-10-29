import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    environment: "node",
    include: ["**/*.test.ts"],
    exclude: ["isp-platform/**", "node_modules/**"],
  },
  resolve: {
    // Mirror the "@/*" -> "./*" alias from tsconfig.json so tests resolve
    // the same module specifiers the application uses.
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
    },
  },
});
