import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default [
  { ignores: ["**/dist/**", "**/node_modules/**", "tmp/**", ".intentundo/**"] },
  js.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: { parser: tseslint.parser, parserOptions: { sourceType: "module", ecmaVersion: 2022 }, globals: { process: "readonly", Buffer: "readonly", console: "readonly" } },
    rules: {
      "no-undef": "off",
      "no-unused-vars": "off",
      "no-useless-escape": "error",
      "no-var": "error",
      "prefer-const": "error",
      "eqeqeq": ["error", "always"]
    }
  }
];
