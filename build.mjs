// Gera as duas versões, cada uma num único arquivo HTML sem dependências externas:
//   dist/CNES_Gestor_2.0.html  arquivo único que roda offline; os dados ficam só no navegador.
//   dist/online/index.html     versão da equipe (login e base compartilhada no servidor/flask_app.py).
// CNES_SERVIDOR=https://... define o endereço do servidor da versão online (vazio = o mesmo site da tela).
// A publicação no GitHub Pages (.github/workflows/pages.yml) gera com o endereço do PythonAnywhere.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const comum = { bundle: true, minify: true, write: false, format: 'iife', target: 'es2022', charset: 'utf8' };
const SERVIDOR = (process.env.CNES_SERVIDOR || '').replace(/\/$/, '');
const css = readFileSync('src/app/estilo.css', 'utf8');

/** Troca um trecho do HTML e falha alto se o trecho sumiu (para a versão online não ficar com texto errado). */
function trocar(html, de, para) {
  if (!html.includes(de)) throw new Error(`build: trecho não encontrado no index.html: ${de.slice(0, 60)}…`);
  return html.replace(de, () => para);
}

async function gerar(online, entrada, saida) {
  const define = { ONLINE: String(online), SERVIDOR: JSON.stringify(SERVIDOR) };
  const worker = await build({ ...comum, define, entryPoints: ['src/app/worker.ts'] });
  const app = await build({ ...comum, entryPoints: [entrada], define: { ...define, CODIGO_WORKER: JSON.stringify(worker.outputFiles[0].text) } });
  const js = app.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  let html = readFileSync('src/app/index.html', 'utf8');
  if (online) {
    html = trocar(html, 'Os dados ficam só neste navegador.<br>Nada é enviado para servidores.', 'Base e configurações compartilhadas pela equipe.<br>Acesso só com login.');
    html = trocar(html, 'A base importada fica guardada <b>só neste navegador, neste computador</b>, compactada, e volta sozinha ao abrir a página. Nada é enviado para servidores. Os extratos têm nomes e CNS: em computador compartilhado, use “Limpar a base” ao terminar.',
      'A base importada fica guardada <b>no servidor da equipe</b>, compactada, e só quem tem login vê. Os extratos têm nomes e CNS: use só em computador de trabalho e clique em “Sair” ao terminar, o que apaga a cópia deste navegador.');
    html = trocar(html, '<h2>Dados guardados neste navegador</h2>', '<h2>Dados guardados no servidor da equipe</h2>');
    html = trocar(html, 'Nada disso sai do computador. Apagar a base não mexe nas configurações, e vice-versa.', 'Valem para toda a equipe. Só um administrador pode apagar a base inteira. Apagar a base não mexe nas configurações, e vice-versa.');
    const csp = `default-src 'self'; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' ${SERVIDOR} blob: data:; frame-src 'self' blob:; base-uri 'none'; form-action 'none'`;
    html = trocar(html, '<title>CNES Gestor 2.0</title>', `<title>CNES Gestor · equipe</title>\n<meta name="robots" content="noindex, nofollow">\n<meta http-equiv="Content-Security-Policy" content="${csp}">`);
  }
  html = html.replace('/*CSS*/', () => css).replace('/*JS*/', () => js);
  mkdirSync(saida.replace(/\/[^/]+$/, ''), { recursive: true });
  writeFileSync(saida, html);
  console.log(`${saida}: ${(html.length / 1024).toFixed(0)} KB`);
}

await gerar(false, 'src/app/main.ts', 'dist/CNES_Gestor_2.0.html');
await gerar(true, 'src/app/online.ts', 'dist/online/index.html');
