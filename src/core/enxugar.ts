// Extrato enxuto para guardar: só as colunas que a ferramenta lê (processar.ts, COLUNAS).
// O Elasticnes exporta muitas colunas que nenhuma tela usa; um recorte grande (ex.: 10/2026 com
// ~400 mil linhas) passava de 200 MB e o servidor recusava. Enxuto, o mesmo arquivo cai a uma fração.
import Papa from 'papaparse';
import { COLUNAS } from './processar';
import { norm } from './normalizar';

/** Coluna extra do extrato enxuto: diferencia linhas que só eram diferentes em colunas que saíram,
 *  para que a deduplicação ao reabrir não as junte (ela compara a linha inteira). */
export const COLUNA_OCORRENCIA = 'cnes_gestor_ocorrencia';

const USADAS = new Set(Object.values(COLUNAS).flat().map(norm));

/** Hash de 53 bits (cyrb53): identifica a linha inteira sem guardar o texto dela. */
function hash(s: string): number {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Devolve cabeçalho e linhas só com as colunas usadas (na ordem original), mais a coluna de ocorrência
 *  quando alguma linha precisa dela. Linhas idênticas no original continuam idênticas. */
export function enxugar(cab: string[], linhas: string[][]): { cab: string[]; linhas: string[][] } {
  const ficam = cab.map((h, i) => (USADAS.has(norm(h)) ? i : -1)).filter((i) => i >= 0);
  const SEP = '\u0001';
  const ocorrencia = new Map<number, number>(); // linha inteira → nº da ocorrência dada a ela
  const contagem = new Map<string, number>();   // linha enxuta → quantas linhas inteiras diferentes já teve
  let precisa = false;
  const saida = linhas.map((r) => {
    const curta = ficam.map((i) => r[i] ?? '');
    const kInteira = hash(r.join(SEP));
    let n = ocorrencia.get(kInteira);
    if (n === undefined) {
      const kCurta = curta.join(SEP);
      n = contagem.get(kCurta) ?? 0;
      contagem.set(kCurta, n + 1);
      ocorrencia.set(kInteira, n);
    }
    if (n > 0) precisa = true;
    curta.push(n > 0 ? String(n) : '');
    return curta;
  });
  const cabSaida = ficam.map((i) => cab[i]);
  if (!precisa) { for (const r of saida) r.pop(); return { cab: cabSaida, linhas: saida }; }
  return { cab: [...cabSaida, COLUNA_OCORRENCIA], linhas: saida };
}

/** CSV (UTF-8, separador ;) do extrato enxuto, pronto para compactar. */
export function csvEnxuto(cab: string[], linhas: string[][]): Uint8Array {
  const e = enxugar(cab, linhas);
  return new TextEncoder().encode(Papa.unparse({ fields: e.cab, data: e.linhas }, { delimiter: ';', newline: '\n' }));
}
