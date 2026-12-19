// tsc only emits .ts sources. Hand-written runtime .js modules in src/ must be copied to dist/,
// otherwise the built server fails to start with ERR_MODULE_NOT_FOUND.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src');
const dist = path.join(root, 'dist');
mkdirSync(dist, { recursive: true });
for (const name of readdirSync(src)) {
  if (name.endsWith('.js')) copyFileSync(path.join(src, name), path.join(dist, name));
}
