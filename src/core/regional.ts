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

/** Classifica várias unidades de uma vez na Regional_TAB. Campo vazio = mantém o que já está.
 *  Unidade que ainda não está na tabela entra com o nome do CNES e, se o tipo não foi escolhido,
 *  com o tipo que a ferramenta já tinha deduzido (para não perder a classificação ao ganhar só a regional). */
export function classificarEmLote(
  tabela: Unidade[], unidades: { cnes: string; nome: string; tipoAtual?: string }[], mudar: { regional?: string; tipo?: string },
): { lista: Unidade[]; novas: number; alteradas: number } {
  const regional = String(mudar.regional ?? '').trim().toUpperCase();
  const tipo = String(mudar.tipo ?? '').trim().toUpperCase();
  const porCnes = new Map(tabela.map((u) => [u.cnes, u]));
  let novas = 0, alteradas = 0;
  for (const x of unidades) {
    const atual = porCnes.get(chaveCnes(x.cnes));
    const tipoNovo = tipo || atual?.tipo || (TIPOS_UNIDADE.includes(String(x.tipoAtual ?? '')) ? x.tipoAtual : '');
    const u = limparUnidade({ cnes: x.cnes, unidade: atual?.unidade || x.nome, sigla: atual?.sigla ?? '', regional: regional || atual?.regional || '', tipo: tipoNovo });
    if (!u) continue;
    if (atual) alteradas++; else novas++;
    porCnes.set(u.cnes, u);
  }
  return { lista: [...porCnes.values()], novas, alteradas };
}
