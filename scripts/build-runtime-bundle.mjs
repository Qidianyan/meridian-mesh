import { build } from 'esbuild';
import { copyFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

await build({
  entryPoints: [resolve(root, 'src/runtime/index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  outfile: resolve(root, 'dist/runtime.js'),
  minify: false,
  banner: {
    js: '// Meridian Mesh — Open Agentic Web MVP Profile 0.3 Browser Runtime (ES Module)\n',
  },
});

// Keep a copy in public/ only if absent? No — dist/runtime.js is built cleanly from src/runtime/index.ts.
if (existsSync(resolve(root, 'dist/runtime.js'))) {
  copyFileSync(resolve(root, 'dist/runtime.js'), resolve(root, 'public/runtime.js'));
  console.log('Built dist/runtime.js and synced public/runtime.js');
}
