import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
  resolve: {
    // Mirror the "@/*" -> "./src/*" alias from tsconfig.json so tests resolve
    // the same module specifiers the application uses.
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
