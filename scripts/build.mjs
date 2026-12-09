// Builds the server bundle (dist/server.js) and the client bundle (dist/public/app.js).
import { build } from 'esbuild';
import { mkdirSync, copyFileSync } from 'node:fs';
const prod = process.env.NODE_ENV === 'production';
mkdirSync('dist/public', { recursive: true });
await build({
  entryPoints: ['src/server/main.ts'], bundle: true, platform: 'node', format: 'esm', target: 'node22',
  outfile: 'dist/server.js', packages: 'external', sourcemap: true, logLevel: 'warning',
});
await build({
  entryPoints: ['src/client/main.tsx'], bundle: true, platform: 'browser', format: 'esm', target: 'es2022',
  outfile: 'dist/public/app.js', sourcemap: true, minify: prod, logLevel: 'warning',
  define: { 'process.env.NODE_ENV': JSON.stringify(prod ? 'production' : 'development') },
});
copyFileSync('src/client/index.html', 'dist/public/index.html');
copyFileSync('src/client/styles.css', 'dist/public/styles.css');
console.log('build complete');
