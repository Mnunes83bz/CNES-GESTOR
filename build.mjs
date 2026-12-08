// Gera dist/CNES_Gestor_2.0.html: um único arquivo, sem dependências externas.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const comum = { bundle: true, minify: true, write: false, format: 'iife', target: 'es2020', charset: 'utf8' };
const worker = await build({ ...comum, entryPoints: ['src/app/worker.ts'] });
const app = await build({
  ...comum,
  entryPoints: ['src/app/main.ts'],
  define: { CODIGO_WORKER: JSON.stringify(worker.outputFiles[0].text) },
});
const css = readFileSync('src/app/estilo.css', 'utf8');
const js = app.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = readFileSync('src/app/index.html', 'utf8')
  .replace('/*CSS*/', () => css)
  .replace('/*JS*/', () => js);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/CNES_Gestor_2.0.html', html);
console.log(`dist/CNES_Gestor_2.0.html: ${(html.length / 1024).toFixed(0)} KB`);
