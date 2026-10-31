import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    environment: "node",
    include: ["**/*.test.ts"],
    exclude: ["isp-platform/**", "node_modules/**"],
    // .env into process.env, so a test that touches the database runs
    // against the database the application would use.
    setupFiles: ["./vitest.setup.ts"],

    // A distribution with no test files is still a valid distribution.
    //
    // This release is packaged without the test suite, and `vitest run`
    // treats "no test files found" as a failure — which breaks the CI
    // workflow's test step on a tree that is otherwise perfectly good.
    //
    // So the suite is allowed to be empty. A tree WITH tests runs them,
    // and a tree without them passes, and neither case needs anybody to
    // remember to change a flag.
    passWithNoTests: true,
  },
  resolve: {
    // Mirror the "@/*" -> "./*" alias from tsconfig.json so tests resolve
    // the same module specifiers the application uses.
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
    },
  },
});
