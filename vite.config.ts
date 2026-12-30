import { defineConfig } from "vite-plus";

// Oxfmt formats, Oxlint lints: the same rules as VHS.
export default defineConfig({
  fmt: { printWidth: 80, objectWrap: "preserve" },
  lint: {
    env: { builtin: true, es2024: true, node: true },
    rules: {
      "no-ternary": "error",
      "arrow-body-style": ["error", "always"],
      curly: "error",
      "typescript/consistent-type-definitions": ["error", "type"],
      "typescript/array-type": ["error", { default: "generic" }],
      "typescript/consistent-indexed-object-style": ["error", "record"],
      "typescript/method-signature-style": ["error", "property"],
      "typescript/prefer-function-type": "error",
      "typescript/consistent-type-imports": "error",
      "typescript/no-explicit-any": "error",
      "typescript/no-inferrable-types": "error",
      "typescript/explicit-function-return-type": "error",
    },
  },
});
