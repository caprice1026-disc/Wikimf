import { defineConfig } from 'vite';

const apiProxy = process.env.WIKIMF_API_PROXY || 'http://127.0.0.1:8000';

export default defineConfig({
  build: {
    // Keep max-width media queries usable in viewers without range syntax.
    cssTarget: 'chrome97',
    rolldownOptions: { input: ['index.html', 'privacy.html'] },
  },
  server: { proxy: { '/api': apiProxy } },
  preview: { proxy: { '/api': apiProxy } },
});
