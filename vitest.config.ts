import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  root: ".",
  resolve: { alias: { "@": resolve(process.cwd()) } },
  test: {
    environment: "node",
    include: ["lib/**/*.test.ts", "ui/**/*.test.ts"],
  },
});
