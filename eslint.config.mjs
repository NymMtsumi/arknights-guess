import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import tsPlugin from "@typescript-eslint/eslint-plugin";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "ops-private/**",
    "build/**",
    "next-env.d.ts",
    ".open-next/**",
  ]),
  {
    // SQLite 备份和测试预加载器使用 CommonJS。
    name: "project/cjs-require",
    files: ["**/*.cjs"],
    plugins: { "@typescript-eslint": tsPlugin },
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },

]);

export default eslintConfig;
