import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    server: {
      // Node loads the CommonJS build of @kabelsalat/web, which has no named exports. Vite resolves its ES
      // module build, which is what a bundler gives Strudel in the browser too.
      deps: { inline: [/@strudel\//, /@kabelsalat\//] },
    },
    // Strudel logs to the console when it loads and each time a scheduler starts or stops.
    onConsoleLog: (log) => (/cyclist|strudel|not in browser/i.test(log) ? false : undefined),
  },
});
