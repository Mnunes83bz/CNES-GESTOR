// Regional_TAB: validação e importação. Funções puras.
import type { Config } from '../config/padrao';
import { chaveCnes, norm } from './normalizar';

export type Unidade = Config['regional'][number];
export const TIPOS_UNIDADE = ['UBS', 'POL', 'MMF', 'CAIS', 'AASM', 'PRISIONAL', 'OUTROS'];

/** Limpa uma unidade; devolve null se não tiver CNES válido. */
export function limparUnidade(u: Partial<Unidade>): Unidade | null {
  const cnes = chaveCnes(u.cnes);
  if (!cnes || cnes === '0000000') return null;
  const tipo = String(u.tipo ?? '').trim().toUpperCase();
  return {
    cnes,
    unidade: String(u.unidade ?? '').trim(),
    regional: String(u.regional ?? '').trim().toUpperCase(),
    sigla: String(u.sigla ?? '').trim().toUpperCase(),
    ...(TIPOS_UNIDADE.includes(tipo) ? { tipo } : {}),
  };
}

/** Lê linhas de uma planilha (primeira linha = cabeçalho). Aceita os nomes de coluna da v28. */
export function importarRegional(aoa: unknown[][]): { unidades: Unidade[]; ignoradas: number; duplicadas: number } {
  const h = (aoa[0] ?? []).map(norm);
  const col = (...nomes: string[]) => nomes.map(norm).map((n) => h.indexOf(n)).find((i) => i >= 0) ?? -1;
  const c = { cnes: col('cnes', 'codigo cnes'), unidade: col('unidade', 'nome', 'nome da unidade', 'nome_fantasia'), regional: col('regional', 'regiao'), sigla: col('sigla', 'sigla da unidade'), tipo: col('tipo', 'tipo de unidade', 'tipo_unidade') };
  if (c.cnes < 0) throw new Error('A planilha precisa de uma coluna "CNES".');
  const vistos = new Map<string, Unidade>();
  let ignoradas = 0, duplicadas = 0;
  for (const r of aoa.slice(1)) {
    const g = (i: number) => (i >= 0 ? r[i] : '');
    const u = limparUnidade({ cnes: String(g(c.cnes)), unidade: String(g(c.unidade) ?? ''), regional: String(g(c.regional) ?? ''), sigla: String(g(c.sigla) ?? ''), tipo: String(g(c.tipo) ?? '') });
    if (!u) { if (r.some((v) => String(v ?? '').trim())) ignoradas++; continue; }
    if (vistos.has(u.cnes)) duplicadas++;
    vistos.set(u.cnes, u);
  }
  return { unidades: [...vistos.values()], ignoradas, duplicadas };
}
