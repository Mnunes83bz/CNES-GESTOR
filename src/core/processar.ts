import { AC, type Categoria, type Config } from '../config/padrao';
import { categoriaCbo, naturezaJuridica, siglaEquipe, tipoPorNome, tipoUnidade, tipoVinculo } from './classificar';
import { situacaoEquipe, type Membro } from './equipes';
import { chaveCnes, competencia, digitos, norm, numero, separarCbo, vazio } from './normalizar';

/** Sinônimos de colunas aceitos (o primeiro encontrado vence). */
export const COLUNAS: Record<string, string[]> = {
  cnes: ['cnes'], nome: ['nome_fantasia', 'nome_fantaia'], municipio: ['municipio'],
  natJur: ['natureza_juridica', 'natureza juridica'], gestao: ['gestao', 'tipo_gestao'],
  atendeSus: ['profissional_atende_sus', 'atende_sus'], tipoOficial: ['tipo_unidade', 'tipo_estabelecimento'],
  subtipo: ['subtipo_unidade'], nivel: ['nivel_atencao'], atendimento: ['atendimento_prestado'],
  dtComp: ['dt_comp'], dtAno: ['dt_ano'], prof: ['profissional_nome'], cns: ['profissional_cns'],
  cbo: ['profissional_cbo'], chHosp: ['carga_horaria_hospitalar_sus'], chAmb: ['carga_horaria_ambulatorial_sus'],
  chOut: ['carga_horaria_outros'], vinculo: ['profissional_vinculo'], tipoEquipe: ['tipo_equipe', 'tipo equipe'],
  equipeNome: ['equipe_nome'], ine: ['equipe_ine', 'ine'],
};

export interface Linha {
  i: number; comp: string; cnes: string; municipio: string; nome: string;
  regional: string; sigla: string; tip: string; tipFonte: string; tipConfianca: string; tipMotivo: string;
  equipe: string; ine: string; eq: string; eqRaw: string; cheq: string; chaveEquipe: string;
  vin: string; vinRaw: string; codCbo: string; descCbo: string; cat: Categoria;
  nj: string; prof: string; cns: string; ch: number; atendeSus: string; gestao: string;
}

export interface Resultado {
  linhas: Linha[];
  colunasFaltando: string[];
  duplicadas: number;
  cnesForaDaTabela: string[];
}

export function processar(cabecalho: string[], linhasBrutas: unknown[][], cfg: Config): Resultado {
  const h = cabecalho.map(norm);
  const idx: Record<string, number> = {};
  for (const [k, cands] of Object.entries(COLUNAS)) idx[k] = cands.map(norm).map((c) => h.indexOf(c)).find((j) => j >= 0) ?? -1;
  const g = (r: unknown[], k: string) => (idx[k] >= 0 ? r[idx[k]] ?? '' : '');
  const s = (r: unknown[], k: string) => String(g(r, k)).trim();

  // 1. Deduplicação: linhas idênticas (ex.: o mesmo arquivo importado duas vezes) entram uma vez só.
  const vistas = new Set<string>();
  const unicas: unknown[][] = [];
  for (const r of linhasBrutas) {
    const k = JSON.stringify(r);
    if (vistas.has(k)) continue;
    vistas.add(k); unicas.push(r);
  }

  const tabela = new Map(cfg.regional.map((u) => [chaveCnes(u.cnes), u]));
  const n = unicas.length;

  // 2. Campos por linha (uma passada).
  const base = unicas.map((r, i) => {
    const cbo = separarCbo(g(r, 'cbo'));
    const ine = digitos(g(r, 'ine'));
    const equipe = vazio(g(r, 'equipeNome')) ? '' : s(r, 'equipeNome');
    const comp = competencia(g(r, 'dtComp'), g(r, 'dtAno'));
    const cnes = chaveCnes(g(r, 'cnes'));
    const eq = siglaEquipe(g(r, 'tipoEquipe'), g(r, 'equipeNome'), cfg);
    return {
      r, i, comp, cnes, ine, equipe, eq, cbo,
      chaveEquipe: equipe ? `${comp}|${cnes}|${ine || norm(equipe)}` : '',
      cat: categoriaCbo(cbo.codigo, cfg),
      ch: numero(g(r, 'chHosp')) + numero(g(r, 'chAmb')) + numero(g(r, 'chOut')),
    };
  });

  // 3. Situação de cada equipe (chave: competência + CNES + INE) e equipes por unidade.
  const equipes = new Map<string, { sigla: string; membros: Membro[] }>();
  const siglasPorUnidade = new Map<string, Set<string>>();
  for (const b of base) {
    const ku = `${b.comp}|${b.cnes}`;
    if (!siglasPorUnidade.has(ku)) siglasPorUnidade.set(ku, new Set());
    if (b.eq !== AC && b.eq !== 'SEM EQUIPE') siglasPorUnidade.get(ku)!.add(b.eq);
    if (!b.chaveEquipe) continue;
    if (!equipes.has(b.chaveEquipe)) equipes.set(b.chaveEquipe, { sigla: b.eq, membros: [] });
    equipes.get(b.chaveEquipe)!.membros.push({ categoria: b.cat, ch: b.ch });
  }
  const situacao = new Map<string, string>();
  for (const [k, e] of equipes) situacao.set(k, situacaoEquipe(e.sigla, e.membros, cfg.equipesAps));

  // 4. Linhas finais.
  const fora = new Set<string>();
  const unidadeCache = new Map<string, ReturnType<typeof tipoUnidade>>();
  const linhas: Linha[] = new Array(n);
  for (const b of base) {
    const r = b.r;
    const t = tabela.get(b.cnes);
    if (!t && b.cnes) fora.add(b.cnes);
    const ku = `${b.comp}|${b.cnes}`;
    let u = unidadeCache.get(ku);
    if (!u) {
      u = tipoUnidade({
        tipoTabela: t ? t.tipo || tipoPorNome(t.unidade) : '',
        nome: s(r, 'nome'), tipoOficial: s(r, 'tipoOficial'), subtipo: s(r, 'subtipo'),
        atendimento: s(r, 'atendimento'), nivel: s(r, 'nivel'), equipes: [...(siglasPorUnidade.get(ku) ?? [])],
      });
      unidadeCache.set(ku, u);
    }
    linhas[b.i] = {
      i: b.i, comp: b.comp, cnes: b.cnes, municipio: s(r, 'municipio'), nome: s(r, 'nome'),
      // Unidade na tabela sem regional ou sigla (ex.: classificada só pelo tipo): continua "na tabela".
      regional: t ? t.regional || SEM_REGIONAL : AC, sigla: t ? t.sigla || s(r, 'nome') || b.cnes : AC,
      tip: u.tipo, tipFonte: u.fonte, tipConfianca: u.confianca, tipMotivo: u.motivo,
      equipe: b.equipe, ine: b.ine, eq: b.eq, eqRaw: s(r, 'tipoEquipe'), chaveEquipe: b.chaveEquipe,
      cheq: b.chaveEquipe ? situacao.get(b.chaveEquipe)! : 'NÃO VINCULADO A EQUIPE',
      vin: tipoVinculo(g(r, 'vinculo'), cfg), vinRaw: s(r, 'vinculo'),
      codCbo: b.cbo.codigo, descCbo: b.cbo.descricao, cat: b.cat,
      nj: naturezaJuridica(g(r, 'natJur')), prof: s(r, 'prof'), cns: digitos(g(r, 'cns')),
      ch: b.ch, atendeSus: s(r, 'atendeSus'), gestao: s(r, 'gestao'),
    };
  }

  return {
    linhas,
    colunasFaltando: Object.keys(COLUNAS).filter((k) => idx[k] < 0),
    duplicadas: linhasBrutas.length - n,
    cnesForaDaTabela: [...fora],
  };
}

/** Rede principal: município, natureza, gestão e atendimento SUS, avaliados uma vez por linha. */
/** Regional de uma unidade que está na Regional_TAB sem regional definida. */
export const SEM_REGIONAL = 'SEM REGIONAL';

export function naRede(l: Linha, cfg: Config): boolean {
  const r = cfg.rede;
  return norm(l.municipio) === norm(r.municipio) && l.nj === r.natureza
    && (!r.exigeAtendeSus || !l.atendeSus || norm(l.atendeSus) === 'sim')
    && (!l.gestao || norm(l.gestao) === norm(r.gestao));
}
