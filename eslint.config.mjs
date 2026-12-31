import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // ANVIX rule (2026-12-31 audit L7): no stray console.log in app
    // code. console.error/warn stay allowed — server routes log
    // failures deliberately. Warn, not error, so existing deliberate
    // logs never break CI; new ones show up in lint output.
    rules: {
      "no-console": ["warn", { allow: ["error", "warn"] }],
    },
  },
  {
    // CLI scripts print to stdout by design (smoke-check, eval).
    files: ["scripts/**"],
    rules: { "no-console": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
