import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Bundle the MCP Apps board (ui/index.html + main.ts + the ext-apps App class)
// into a single self-contained HTML file at mcp/dist/index.html, which the MCP
// server serves as the `ui://` resource.
const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: resolve(here, 'ui'),
  base: './',
  plugins: [viteSingleFile()],
  build: {
    outDir: resolve(here, 'dist'),
    emptyOutDir: true,
    // Inline everything; no external chunks.
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
  },
});
