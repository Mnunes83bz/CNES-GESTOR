// Processa um extrato CSV com o núcleo novo e grava o resultado em JSON.
// Uso: npx tsx scripts/rodar.ts extrato.csv saida.json
import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import { CONFIG_PADRAO } from '../src/config/padrao';
import { naRede, processar } from '../src/core/processar';

const [, , entrada, saida] = process.argv;
let t = performance.now();
let texto = readFileSync(entrada, 'utf8');
if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1);
const linhas: string[][] = parse(texto, { relax_column_count: true, skip_empty_lines: true });
console.log(`leitura ${Math.round(performance.now() - t)} ms, ${linhas.length - 1} linhas`);

t = performance.now();
const r = processar(linhas[0], linhas.slice(1), CONFIG_PADRAO);
console.log(`classificação ${Math.round(performance.now() - t)} ms`);
t = performance.now();
const rede = r.linhas.filter((l) => naRede(l, CONFIG_PADRAO));
console.log(`filtro da rede ${Math.round(performance.now() - t)} ms → ${rede.length} linhas`);
console.log(`duplicadas: ${r.duplicadas} · colunas faltando: ${r.colunasFaltando.join(', ') || 'nenhuma'}`);
writeFileSync(saida, JSON.stringify(r.linhas));
