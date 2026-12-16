import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The engines read the word list through getDictionary(), so install it before every test file.
    setupFiles: ["./src/__tests__/setup.ts"],
  },
});
