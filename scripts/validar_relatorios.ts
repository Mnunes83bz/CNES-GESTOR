// Roda os modelos prontos sobre um extrato e grava os resultados para conferência independente.
// Também confere, célula por célula, que o detalhe bate com o número (escopo da rede).
import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import { CONFIG_PADRAO as cfg } from '../src/config/padrao';
import { linhasDoEscopo, type Escopo } from '../src/core/agregar';
import { naRede, processar } from '../src/core/processar';
import { cruzar, detalhar, MODELOS_PRONTOS } from '../src/core/relatorio';

const [, , entrada, saida] = process.argv;
let texto = readFileSync(entrada, 'utf8'); if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1);
const aoa: string[][] = parse(texto, { relax_column_count: true, skip_empty_lines: true });
const { linhas } = processar(aoa[0], aoa.slice(1), cfg);
const rede = (l: (typeof linhas)[number]) => naRede(l, cfg);
const out: Record<string, unknown> = {};
let celulas = 0, divergencias = 0;
for (const escopo of ['rede', 'alvo_estadual', 'estadual'] as Escopo[]) {
  const ls = linhasDoEscopo(linhas, escopo, '2026-10', cfg);
  for (const m of MODELOS_PRONTOS) {
    const t = performance.now();
    const x = cruzar(ls, m, rede);
    const ms = performance.now() - t;
    out[`${escopo}|${m.id}`] = { linhas: x.linhas, colunas: x.colunas, valores: x.valores, totLinha: x.totLinha, totColuna: x.totColuna, total: x.total, ms: Math.round(ms) };
    if (escopo === 'rede') {
      x.linhas.forEach((lv, i) => [...x.colunas.map((c, j) => [c, x.valores[i][j]] as const), [null, x.totLinha[i]] as const].forEach(([cv, v]) => {
        const d = detalhar(ls, m, rede, lv, cv);
        const n = m.medida === 'carga' ? d.linhas.reduce((s, r) => s + Number(r[r.length - 1]), 0) : m.medida === 'cargaMedia' ? d.valor : d.linhas.length;
        celulas++; if (Math.abs(n - (v ?? 0)) > 1e-9) { divergencias++; if (divergencias < 5) console.log('DIVERGE', m.id, lv, cv, n, v); }
      }));
    }
  }
}
writeFileSync(saida, JSON.stringify(out));
const lento = Object.entries(out).map(([k, v]) => [k, (v as { ms: number }).ms] as const).sort((a, b) => b[1] - a[1]).slice(0, 3);
console.log(`detalhe x célula (rede): ${celulas} células, ${divergencias} divergências`);
console.log('mais lentos:', lento.map(([k, ms]) => `${k} ${ms}ms`).join(', '));
writeFileSync(saida.replace('.json', '_linhas.json'), JSON.stringify(linhas.map((l) => ({ ...l, rede: rede(l) }))));
