// Motor de relatórios (tabela cruzada). Funções puras.
// Regras que garantem o resultado:
//  - toda medida é contada com uma chave explícita (profissional, vínculo, equipe, unidade, registro);
//  - totais são recontados com a mesma regra, nunca somados;
//  - o detalhe de uma célula devolve exatamente as entidades que formam o número.
import { AC } from '../config/padrao';
import { ORDEM_CATEGORIAS } from './agregar';
import { competenciaExibicao } from './normalizar';
import type { Linha } from './processar';

// ---------- campos ----------

export type CampoId =
  | 'comp' | 'municipio' | 'regional' | 'rede' | 'unidade' | 'cnes' | 'tipoUnidade' | 'natureza'
  | 'tipoEquipe' | 'situacao' | 'equipe' | 'profNome' | 'profCns' | 'categoria' | 'cbo' | 'cboCodigo' | 'cboDescricao' | 'cboFamilia' | 'vinculo' | 'vinculoCnes' | 'faixaCh';

export interface Campo { id: CampoId; rotulo: string; grupo: string }

export const CAMPOS: Campo[] = [
  { id: 'comp', rotulo: 'Competência', grupo: 'Tempo' },
  { id: 'municipio', rotulo: 'Município', grupo: 'Território' },
  { id: 'regional', rotulo: 'Regional', grupo: 'Território' },
  { id: 'rede', rotulo: 'Rede FMS Niterói', grupo: 'Território' },
  { id: 'unidade', rotulo: 'Unidade', grupo: 'Unidade' },
  { id: 'cnes', rotulo: 'CNES', grupo: 'Unidade' },
  { id: 'tipoUnidade', rotulo: 'Tipo de unidade', grupo: 'Unidade' },
  { id: 'natureza', rotulo: 'Natureza jurídica', grupo: 'Unidade' },
  { id: 'tipoEquipe', rotulo: 'Tipo de equipe', grupo: 'Equipe' },
  { id: 'situacao', rotulo: 'Situação da equipe', grupo: 'Equipe' },
  { id: 'equipe', rotulo: 'Equipe', grupo: 'Equipe' },
  { id: 'profNome', rotulo: 'Nome do profissional', grupo: 'Profissional' },
  { id: 'profCns', rotulo: 'CNS do profissional', grupo: 'Profissional' },
  { id: 'categoria', rotulo: 'Categoria', grupo: 'Profissional' },
  { id: 'cbo', rotulo: 'CBO (código e descrição)', grupo: 'Profissional' },
  { id: 'cboCodigo', rotulo: 'Código CBO', grupo: 'Profissional' },
  { id: 'cboDescricao', rotulo: 'Descrição CBO', grupo: 'Profissional' },
  { id: 'cboFamilia', rotulo: 'Família CBO (4 dígitos)', grupo: 'Profissional' },
  { id: 'vinculo', rotulo: 'Vínculo', grupo: 'Profissional' },
  { id: 'vinculoCnes', rotulo: 'Vínculo (texto do CNES)', grupo: 'Profissional' },
  { id: 'faixaCh', rotulo: 'Faixa de carga horária', grupo: 'Profissional' },
];
export const ROTULO_CAMPO = Object.fromEntries(CAMPOS.map((c) => [c.id, c.rotulo])) as Record<CampoId, string>;

/** Campos que identificam uma pessoa (LGPD): a tabela que os usa já sai com dados pessoais. */
const CAMPOS_PESSOAIS = new Set<CampoId>(['profNome', 'profCns']);
export const ehPessoal = (c: CampoId) => CAMPOS_PESSOAIS.has(c);
export const usaPessoais = (def: Definicao) => [...def.linhas, ...def.colunas].some(ehPessoal) || Object.entries(def.filtros).some(([c, v]) => ehPessoal(c as CampoId) && !!v?.length);
/** Modelos vão para a configuração da equipe e para a cópia de segurança, que não levam nomes nem CNS: o campo fica, os valores saem. */
export function semValoresPessoais<T extends Pick<Definicao, 'filtros'>>(m: T): T {
  return { ...m, filtros: Object.fromEntries(Object.entries(m.filtros ?? {}).map(([c, v]) => [c, ehPessoal(c as CampoId) ? [] : v])) };
}

const ROTULO_CAT = Object.fromEntries(ORDEM_CATEGORIAS) as Record<string, string>;
export const FAIXAS = ['Até 20h', '21 a 30h', '31 a 39h', '40h ou mais'];
export const faixaCh = (h: number) => (h <= 20 ? FAIXAS[0] : h <= 30 ? FAIXAS[1] : h < 40 ? FAIXAS[2] : FAIXAS[3]);

/** Valor de um campo numa linha. `rede` vem calculado pelo chamador (depende da configuração). */
export function valorCampo(l: Linha, c: CampoId, naRede: boolean): string {
  if (c === 'rede') return naRede ? 'Sim' : 'Não';
  let m = cacheValores.get(l);
  if (!m) { m = {}; cacheValores.set(l, m); }
  return (m[c] ??= calcularValor(l, c));
}
const cacheValores = new WeakMap<Linha, Partial<Record<CampoId, string>>>();
function calcularValor(l: Linha, c: CampoId): string {
  switch (c) {
    case 'comp': return competenciaExibicao(l.comp) || '(sem competência)';
    case 'municipio': return l.municipio || '(sem município)';
    case 'regional': return l.regional === AC ? 'Fora da Regional_TAB' : l.regional;
    case 'rede': return '';
    case 'unidade': return l.sigla !== AC ? l.sigla : l.nome || l.cnes;
    case 'cnes': return l.cnes;
    case 'tipoUnidade': return l.tip;
    case 'natureza': return l.nj;
    case 'tipoEquipe': return l.eq === 'SEM EQUIPE' ? 'Sem equipe' : l.eq;
    case 'situacao': return l.chaveEquipe ? l.cheq : 'Sem equipe';
    case 'equipe': return l.chaveEquipe ? `${l.equipe} · INE ${l.ine || '—'}` : 'Sem equipe';
    case 'profNome': return l.prof || '(sem nome)';
    case 'profCns': return l.cns || '(sem CNS)';
    case 'categoria': return ROTULO_CAT[l.cat] ?? l.cat;
    case 'cbo': return l.codCbo ? `${l.codCbo} ${l.descCbo}`.trim() : '(sem CBO)';
    case 'cboCodigo': return l.codCbo || '(sem CBO)';
    case 'cboDescricao': return l.descCbo || (l.codCbo ? '(sem descrição)' : '(sem CBO)');
    case 'cboFamilia': return l.codCbo ? l.codCbo.slice(0, 4) : '(sem CBO)';
    case 'vinculo': return l.vin;
    case 'vinculoCnes': return l.vinRaw || '(vazio)';
    case 'faixaCh': return faixaCh(l.ch);
  }
}

/** Ordem natural de alguns campos (o resto: alfabética). Um único Collator: localeCompare com opções é lento. */
const COLL = new Intl.Collator('pt-BR', { numeric: true });
const cacheOrdem = new Map<CampoId, (a: string, b: string) => number>();
export function ordemValor(c: CampoId): ((a: string, b: string) => number) {
  const ja = cacheOrdem.get(c); if (ja) return ja;
  const fixa = (lista: string[]) => (a: string, b: string) => {
    const ia = lista.indexOf(a), ib = lista.indexOf(b);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || COLL.compare(a, b);
  };
  const f = c === 'categoria' ? fixa(ORDEM_CATEGORIAS.map(([, r]) => r)) : c === 'faixaCh' ? fixa(FAIXAS)
    : c === 'comp' ? (a: string, b: string) => a.slice(3).localeCompare(b.slice(3)) || a.localeCompare(b)
    : (a: string, b: string) => COLL.compare(a, b);
  cacheOrdem.set(c, f);
  return f;
}

// ---------- medidas ----------

export type MedidaId = 'profissionais' | 'vinculos' | 'equipes' | 'unidades' | 'carga' | 'cargaMedia' | 'registros';

export const MEDIDAS: { id: MedidaId; rotulo: string; regra: string }[] = [
  { id: 'profissionais', rotulo: 'Profissionais', regra: 'Profissionais distintos (CNS) em cada competência. Quem tem dois vínculos conta uma vez.' },
  { id: 'vinculos', rotulo: 'Vínculos', regra: 'Combinações distintas de profissional, unidade, CBO, vínculo e carga. O mesmo vínculo listado em duas equipes conta uma vez.' },
  { id: 'equipes', rotulo: 'Equipes', regra: 'Equipes distintas, identificadas pelo INE em cada unidade e competência.' },
  { id: 'unidades', rotulo: 'Unidades', regra: 'Unidades distintas (CNES) em cada competência.' },
  { id: 'carga', rotulo: 'Carga horária (h)', regra: 'Soma das horas semanais de cada vínculo, contado uma vez (ambulatorial + hospitalar + outros).' },
  { id: 'cargaMedia', rotulo: 'Carga média por profissional (h)', regra: 'Carga horária dividida pelo número de profissionais da mesma célula.' },
  { id: 'registros', rotulo: 'Registros do CNES', regra: 'Linhas do extrato, sem nenhuma junção. Um profissional em duas equipes gera dois registros.' },
];

// Chaves calculadas uma vez por linha e reaproveitadas entre relatórios (a base não muda entre consultas).
// Cada chave vira um número (interning): conjuntos de números são bem mais rápidos que de textos.
const cacheProf = new WeakMap<Linha, string>(), cacheVinc = new WeakMap<Linha, string>();
const chaveProf = (l: Linha) => { let k = cacheProf.get(l); if (k === undefined) { k = l.cns ? `${l.comp}|${l.cns}` : `${l.comp}|#${l.i}`; cacheProf.set(l, k); } return k; };
const chaveVinc = (l: Linha) => { let k = cacheVinc.get(l); if (k === undefined) { k = `${chaveProf(l)}|${l.cnes}|${l.codCbo}|${l.vinRaw}|${l.ch}`; cacheVinc.set(l, k); } return k; };
const chaveUnid = (l: Linha) => `${l.comp}|${l.cnes}`;
const tabela = new Map<string, number>();
const num = (k: string) => { let n = tabela.get(k); if (n === undefined) { n = tabela.size; tabela.set(k, n); } return n; };
interface Ids { prof: number; vinc: number; equipe: number; unid: number }
const IDS = Symbol('ids');
const ids = (l: Linha): Ids => {
  const o = l as Linha & { [IDS]?: Ids };
  return (o[IDS] ??= { prof: num('p' + chaveProf(l)), vinc: num('v' + chaveVinc(l)), equipe: l.chaveEquipe ? num('e' + l.chaveEquipe) : -1, unid: num('u' + chaveUnid(l)) });
};

class Acc {
  ids = new Set<number>();
  vinc = new Map<number, number>();
  n = 0;
  constructor(private m: MedidaId) {}
  add(l: Linha) {
    const k = ids(l);
    switch (this.m) {
      case 'profissionais': this.ids.add(k.prof); break;
      case 'vinculos': this.ids.add(k.vinc); break;
      case 'equipes': if (k.equipe >= 0) this.ids.add(k.equipe); break;
      case 'unidades': this.ids.add(k.unid); break;
      case 'carga': this.vinc.set(k.vinc, l.ch); break;
      case 'cargaMedia': this.vinc.set(k.vinc, l.ch); this.ids.add(k.prof); break;
      case 'registros': this.n++; break;
    }
  }
  valor(): number {
    if (this.m === 'registros') return this.n;
    if (this.m === 'carga' || this.m === 'cargaMedia') {
      let s = 0; for (const v of this.vinc.values()) s += v;
      return this.m === 'carga' ? s : this.ids.size ? Math.round((s / this.ids.size) * 10) / 10 : 0;
    }
    return this.ids.size;
  }
}

// ---------- definição e resultado ----------

export interface Definicao {
  linhas: CampoId[];
  colunas: CampoId[];
  filtros: Partial<Record<CampoId, string[]>>;
  medida: MedidaId;
  /** Medidas mostradas ao lado da principal, em subcolunas (ex.: profissionais e carga horária). */
  outrasMedidas?: MedidaId[];
}

/** Todas as medidas da definição, a principal primeiro, sem repetição. */
export const medidasDe = (def: Definicao): MedidaId[] => [...new Set([def.medida, ...(def.outrasMedidas ?? [])])];

export interface Resultado {
  linhas: string[][];          // chave de cada linha (um valor por campo de linha)
  colunas: string[][];         // chave de cada coluna
  valores: (number | null)[][]; // [linha][coluna]; null = sem dados
  totLinha: number[];
  totColuna: number[];
  total: number;
  /** Soma das células ≠ total: entidades que aparecem em mais de uma célula. */
  sobreposicaoLinhas: boolean;
  sobreposicaoColunas: boolean;
  qualidade: Qualidade;
  linhasConsideradas: number;
  competencias: string[];
  cortado: { linhas: number; colunas: number } | null;
}

export interface Qualidade {
  vinculosAC: number; categoriaOutro: number; equipesAC: number; unidadesForaTabela: number; unidadesTipoAC: number; tiposEquipeAC: number;
}

const SEP = '\u001f';
export const LIMITE_LINHAS = 20000;
export const LIMITE_COLUNAS = 200;

/** Linhas que passam pelos filtros da definição. */
export function filtrar(ls: Linha[], def: Definicao, rede: (l: Linha) => boolean): Linha[] {
  const fs = Object.entries(def.filtros).filter(([, v]) => v && v.length) as [CampoId, string[]][];
  if (!fs.length) return ls;
  const sets = fs.map(([c, v]) => [c, new Set(v)] as const);
  return ls.filter((l) => sets.every(([c, s]) => s.has(valorCampo(l, c, rede(l)))));
}

export function cruzar(ls: Linha[], def: Definicao, rede: (l: Linha) => boolean): Resultado {
  const base = filtrar(ls, def, rede);
  const m = def.medida;
  const cel = new Map<number, Acc>();
  const geral = new Acc(m);
  const chaveL = new Map<string, string[]>(), chaveC = new Map<string, string[]>();
  const q = { vinc: 0, outro: 0, eqAC: new Set<string>(), fora: new Set<string>(), tipoAC: new Set<string>(), tipoEqAC: 0 };
  const comps = new Set<string>();
  const pega = <K,>(mp: Map<K, Acc>, k: K) => { let a = mp.get(k); if (!a) { a = new Acc(m); mp.set(k, a); } return a; };
  // Índices numéricos para linhas e colunas: evita montar textos longos a cada registro.
  const idxL = new Map<string, number>(), idxC = new Map<string, number>();
  const valsL: string[][] = [], valsC: string[][] = [];
  const accL: Acc[] = [], accC: Acc[] = [];
  const nL = def.linhas.length, nC = def.colunas.length;
  for (const l of base) {
    const r = nL + nC && (def.linhas.includes('rede') || def.colunas.includes('rede')) ? rede(l) : false;
    let kl = '', kc = '';
    for (let k = 0; k < nL; k++) kl += valorCampo(l, def.linhas[k], r) + SEP;
    for (let k = 0; k < nC; k++) kc += valorCampo(l, def.colunas[k], r) + SEP;
    let il = idxL.get(kl);
    if (il === undefined) { il = valsL.length; idxL.set(kl, il); valsL.push(def.linhas.map((c) => valorCampo(l, c, r))); accL.push(new Acc(m)); chaveL.set(kl, valsL[il]); }
    let ic = idxC.get(kc);
    if (ic === undefined) { ic = valsC.length; idxC.set(kc, ic); valsC.push(def.colunas.map((c) => valorCampo(l, c, r))); accC.push(new Acc(m)); chaveC.set(kc, valsC[ic]); }
    pega(cel, il * 1_000_000 + ic).add(l);
    accL[il].add(l); accC[ic].add(l);
    geral.add(l);
    comps.add(l.comp);
    if (l.vin === AC) q.vinc++;
    if (l.cat === 'OUTRO') q.outro++;
    if (l.chaveEquipe && l.cheq === AC) q.eqAC.add(l.chaveEquipe);
    if (l.regional === AC) q.fora.add(`${l.comp}|${l.cnes}`);
    if (l.tip === AC) q.tipoAC.add(`${l.comp}|${l.cnes}`);
    if (l.eq === AC) q.tipoEqAC++;
  }
  const ordenar = (campos: CampoId[]) => (a: string[], b: string[]) => {
    for (let i = 0; i < campos.length; i++) { const d = ordemValor(campos[i])(a[i], b[i]); if (d) return d; }
    return 0;
  };
  let linhas = [...chaveL.values()].sort(ordenar(def.linhas));
  let colunas = [...chaveC.values()].sort(ordenar(def.colunas));
  let cortado: Resultado['cortado'] = null;
  if (linhas.length > LIMITE_LINHAS || colunas.length > LIMITE_COLUNAS) {
    cortado = { linhas: linhas.length, colunas: colunas.length };
    linhas = linhas.slice(0, LIMITE_LINHAS); colunas = colunas.slice(0, LIMITE_COLUNAS);
  }
  const iL = (lv: string[]) => idxL.get(lv.map((v) => v + SEP).join(''))!, iC = (cv: string[]) => idxC.get(cv.map((v) => v + SEP).join(''))!;
  const valores = linhas.map((lv) => { const a = iL(lv); return colunas.map((cv) => cel.get(a * 1_000_000 + iC(cv))?.valor() ?? null); });
  const totLinha = linhas.map((lv) => accL[iL(lv)].valor());
  const totColuna = colunas.map((cv) => accC[iC(cv)].valor());
  const total = geral.valor();
  const soma = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);
  const aditiva = m === 'carga' || m === 'registros';
  return {
    linhas, colunas, valores, totLinha, totColuna, total,
    sobreposicaoLinhas: !aditiva && m !== 'cargaMedia' && !cortado && Math.abs(soma(totLinha) - total) > 1e-9,
    sobreposicaoColunas: !aditiva && m !== 'cargaMedia' && !cortado && Math.abs(soma(totColuna) - total) > 1e-9,
    qualidade: { vinculosAC: q.vinc, categoriaOutro: q.outro, equipesAC: q.eqAC.size, unidadesForaTabela: q.fora.size, unidadesTipoAC: q.tipoAC.size, tiposEquipeAC: q.tipoEqAC },
    linhasConsideradas: base.length,
    competencias: [...comps].sort(),
    cortado,
  };
}

// ---------- detalhe de uma célula ----------

export interface Detalhe { colunas: string[]; linhas: (string | number)[][]; valor: number; explicacao: string; temNomes: boolean }

/**
 * Entidades que formam uma célula. `linha`/`coluna` = valores dos campos; null = total.
 * A quantidade de linhas (ou a soma das horas) é igual ao número da célula.
 */
export function detalhar(ls: Linha[], def: Definicao, rede: (l: Linha) => boolean, linha: string[] | null, coluna: string[] | null): Detalhe {
  const casa = (l: Linha) => {
    const r = rede(l);
    return (!linha || def.linhas.every((c, i) => valorCampo(l, c, r) === linha[i])) && (!coluna || def.colunas.every((c, i) => valorCampo(l, c, r) === coluna[i]));
  };
  const sel = filtrar(ls, def, rede).filter(casa);
  const uni = (l: Linha) => (l.sigla !== AC ? l.sigla : l.nome);
  const cat = (l: Linha) => ROTULO_CAT[l.cat] ?? l.cat;
  const comp = (l: Linha) => competenciaExibicao(l.comp);
  const m = def.medida;
  const acc = new Acc(m); sel.forEach((l) => acc.add(l));
  const valor = acc.valor();
  if (m === 'profissionais') {
    const g = new Map<string, Linha[]>();
    for (const l of sel) { const k = chaveProf(l); if (!g.has(k)) g.set(k, []); g.get(k)!.push(l); }
    const linhas = [...g.values()].map((rs) => [comp(rs[0]), rs[0].prof, rs[0].cns, [...new Set(rs.map(cat))].join(', '), [...new Set(rs.map(uni))].join(', '), [...new Set(rs.map((r) => r.vin))].join(', '), new Map(rs.map((r) => [chaveVinc(r), r.ch])).size])
      .sort((a, b) => COLL.compare(String(a[1]), String(b[1])));
    return { colunas: ['Competência', 'Profissional', 'CNS', 'Categoria', 'Unidades', 'Vínculo', 'Vínculos'], linhas, valor, explicacao: `${linhas.length} profissionais distintos, em ${sel.length} registros do CNES.`, temNomes: true };
  }
  if (m === 'vinculos' || m === 'carga' || m === 'cargaMedia') {
    const g = new Map<string, Linha[]>();
    for (const l of sel) { const k = chaveVinc(l); if (!g.has(k)) g.set(k, []); g.get(k)!.push(l); }
    const linhas = [...g.values()].map((rs) => [comp(rs[0]), rs[0].prof, rs[0].cns, uni(rs[0]), cat(rs[0]), `${rs[0].codCbo} ${rs[0].descCbo}`.trim(), rs[0].vin, rs.map((r) => r.equipe).filter(Boolean).join(' | '), rs[0].ch])
      .sort((a, b) => COLL.compare(String(a[1]), String(b[1])) || COLL.compare(String(a[3]), String(b[3])));
    const horas = linhas.reduce((s, r) => s + Number(r[8]), 0);
    const profs = new Set(sel.map(chaveProf)).size;
    const explicacao = m === 'vinculos' ? `${linhas.length} vínculos distintos, em ${sel.length} registros do CNES.`
      : m === 'carga' ? `${linhas.length} vínculos somando ${horas}h (cada vínculo contado uma vez).`
      : `${horas}h em ${linhas.length} vínculos, divididas por ${profs} profissionais.`;
    return { colunas: ['Competência', 'Profissional', 'CNS', 'Unidade', 'Categoria', 'CBO', 'Vínculo', 'Equipes', 'Carga (h)'], linhas, valor, explicacao, temNomes: true };
  }
  if (m === 'equipes') {
    const g = new Map<string, Linha[]>();
    for (const l of sel) if (l.chaveEquipe) { if (!g.has(l.chaveEquipe)) g.set(l.chaveEquipe, []); g.get(l.chaveEquipe)!.push(l); }
    const linhas = [...g.values()].map((rs) => [comp(rs[0]), rs[0].municipio, uni(rs[0]), rs[0].equipe, rs[0].ine, rs[0].eq, rs[0].cheq, rs.length])
      .sort((a, b) => COLL.compare(String(a[2]), String(b[2])) || COLL.compare(String(a[3]), String(b[3])));
    return { colunas: ['Competência', 'Município', 'Unidade', 'Equipe', 'INE', 'Tipo', 'Situação', 'Registros no recorte'], linhas, valor, explicacao: `${linhas.length} equipes distintas (pelo INE).`, temNomes: false };
  }
  if (m === 'unidades') {
    const g = new Map<string, Linha[]>();
    for (const l of sel) { const k = chaveUnid(l); if (!g.has(k)) g.set(k, []); g.get(k)!.push(l); }
    const linhas = [...g.values()].map((rs) => [comp(rs[0]), rs[0].municipio, rs[0].cnes, uni(rs[0]), rs[0].nome, rs[0].tip, rs[0].regional === AC ? '' : rs[0].regional, new Set(rs.map((r) => r.cns)).size])
      .sort((a, b) => COLL.compare(String(a[1]), String(b[1])) || COLL.compare(String(a[3]), String(b[3])));
    return { colunas: ['Competência', 'Município', 'CNES', 'Unidade', 'Nome fantasia', 'Tipo', 'Regional', 'Profissionais no recorte'], linhas, valor, explicacao: `${linhas.length} unidades distintas (pelo CNES).`, temNomes: false };
  }
  const linhas = sel.map((l) => [comp(l), l.prof, l.cns, uni(l), cat(l), `${l.codCbo} ${l.descCbo}`.trim(), l.vin, l.equipe, l.ine, l.ch]);
  return { colunas: ['Competência', 'Profissional', 'CNS', 'Unidade', 'Categoria', 'CBO', 'Vínculo', 'Equipe', 'INE', 'Carga (h)'], linhas, valor, explicacao: `${linhas.length} registros do CNES.`, temNomes: true };
}

export interface GrupoNominal {
  /** Valores dos campos de linha da tabela (o título do grupo). */
  titulo: string[];
  linhas: (string | number)[][];
  profissionais: number;
  vinculos: number;
  horas: number;
}
export interface ListaNominal {
  /** Rótulos dos campos de linha (os títulos dos grupos). */
  campos: string[];
  /** Colunas dentro de cada grupo. */
  colunas: string[];
  grupos: GrupoNominal[];
  vinculos: number;
}

/**
 * Lista nominal de quem forma a tabela, agrupada pelos campos das linhas do relatório.
 * Um vínculo por linha (o mesmo vínculo em duas equipes aparece uma vez), em ordem de nome.
 * Colunas que só repetiriam o título do grupo, ou um campo da tabela, ficam de fora.
 * Nome e CNS nunca formam grupo (seria um grupo por pessoa): já são colunas da lista.
 */
export function listaNominal(ls: Linha[], def: Definicao, rede: (l: Linha) => boolean): ListaNominal {
  const sel = filtrar(ls, def, rede);
  const grupoDims = def.linhas.filter((c) => !ehPessoal(c));
  const colDims = def.colunas.filter((c) => !grupoDims.includes(c) && !ehPessoal(c));
  const dims = [...grupoDims, ...colDims];
  const variasComps = new Set(sel.map((l) => l.comp)).size > 1;
  const temCbo = dims.some((c) => c === 'cbo' || c === 'cboDescricao');
  const g = new Map<string, Linha>();
  const equipes = new Map<string, Set<string>>();
  for (const l of sel) {
    const r = rede(l);
    const k = chaveVinc(l) + SEP + dims.map((c) => valorCampo(l, c, r)).join(SEP);
    if (!g.has(k)) { g.set(k, l); equipes.set(k, new Set()); }
    if (l.equipe) equipes.get(k)!.add(l.equipe);
  }
  const uni = (l: Linha) => (l.sigla !== AC ? l.sigla : l.nome);
  const fixas: [string, boolean, (l: Linha, k: string) => string | number][] = [
    ['Competência', variasComps && !dims.includes('comp'), (l) => competenciaExibicao(l.comp)],
    ['Profissional', true, (l) => l.prof], ['CNS', true, (l) => l.cns],
    ['Unidade', !dims.includes('unidade') && !dims.includes('cnes'), uni],
    ['CBO', !temCbo, (l) => `${l.codCbo} ${l.descCbo}`.trim()],
    ['Vínculo', !dims.includes('vinculo'), (l) => l.vin],
    ['Equipes', !dims.includes('equipe'), (_, k) => [...equipes.get(k)!].join(' | ')],
    ['Carga (h)', true, (l) => l.ch],
  ];
  const usadas = fixas.filter(([, usar]) => usar);
  const grupos = new Map<string, { titulo: string[]; itens: { cols: string[]; l: Linha; k: string }[] }>();
  for (const [k, l] of g) {
    const r = rede(l);
    const titulo = grupoDims.map((c) => valorCampo(l, c, r));
    const tk = titulo.join(SEP);
    if (!grupos.has(tk)) grupos.set(tk, { titulo, itens: [] });
    grupos.get(tk)!.itens.push({ cols: colDims.map((c) => valorCampo(l, c, r)), l, k });
  }
  const ordGrupo = (a: string[], b: string[]) => { for (let i = 0; i < grupoDims.length; i++) { const d = ordemValor(grupoDims[i])(a[i], b[i]); if (d) return d; } return 0; };
  const lista = [...grupos.values()].sort((a, b) => ordGrupo(a.titulo, b.titulo)).map(({ titulo, itens }) => {
    itens.sort((a, b) => { for (let i = 0; i < colDims.length; i++) { const d = ordemValor(colDims[i])(a.cols[i], b.cols[i]); if (d) return d; } return COLL.compare(a.l.prof, b.l.prof); });
    return {
      titulo,
      linhas: itens.map(({ cols, l, k }) => [...cols, ...usadas.map(([, , f]) => f(l, k))]),
      profissionais: new Set(itens.map(({ l }) => chaveProf(l))).size,
      vinculos: itens.length,
      horas: itens.reduce((s, { l }) => s + l.ch, 0),
    };
  });
  return { campos: grupoDims.map((c) => ROTULO_CAMPO[c]), colunas: [...colDims.map((c) => ROTULO_CAMPO[c]), ...usadas.map(([n]) => n)], grupos: lista, vinculos: g.size };
}

// ---------- validação de modelos e logotipo ----------
// Modelos e logotipo chegam de fontes que não são confiáveis: a configuração compartilhada da
// equipe (qualquer login grava), a cópia de segurança e a importação de modelos. Tudo passa por
// aqui antes de ser usado, para que nenhum texto vire HTML ou quebre a tela.

const ESCOPOS = new Set(['rede', 'alvo_estadual', 'estadual']);
export const ehCampo = (c: unknown): c is CampoId => typeof c === 'string' && Object.prototype.hasOwnProperty.call(ROTULO_CAMPO, c);
export const ehMedida = (m: unknown): m is MedidaId => typeof m === 'string' && MEDIDAS.some((x) => x.id === m);

/** Diz se um modelo salvo ou importado só usa campos, medidas e escopos conhecidos. */
export function modeloValido(m: unknown): boolean {
  if (!m || typeof m !== 'object') return false;
  const o = m as Record<string, unknown>;
  if (typeof o.nome !== 'string' || !Array.isArray(o.linhas) || !Array.isArray(o.colunas)) return false;
  if (!o.linhas.every(ehCampo) || !o.colunas.every(ehCampo)) return false;
  const f = o.filtros ?? {};
  if (!f || typeof f !== 'object' || Array.isArray(f)) return false;
  for (const [c, vs] of Object.entries(f)) if (!ehCampo(c) || !Array.isArray(vs) || !vs.every((v) => typeof v === 'string')) return false;
  if (!ehMedida(o.medida)) return false;
  if (o.outrasMedidas !== undefined && (!Array.isArray(o.outrasMedidas) || !o.outrasMedidas.every(ehMedida))) return false;
  if (o.escopo !== undefined && !(typeof o.escopo === 'string' && ESCOPOS.has(o.escopo))) return false;
  return true;
}

/** Logotipo aceito: só uma imagem em data URL base64, do começo ao fim (sem aspas nem atributos depois). */
export const LOGO_VALIDO = /^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;
export const logoValido = (v: unknown): v is string => typeof v === 'string' && v.length <= 600_000 && LOGO_VALIDO.test(v);

// ---------- modelos prontos ----------

export interface Modelo extends Definicao { id: string; nome: string; grupo: string; escopo?: 'rede' | 'alvo_estadual' | 'estadual'; descricao: string }

export const MODELOS_PRONTOS: Modelo[] = [
  { id: 'p1', grupo: 'Profissionais', nome: 'Profissionais por regional e categoria', linhas: ['regional'], colunas: ['categoria'], filtros: {}, medida: 'profissionais', descricao: 'Quantos profissionais de cada categoria há em cada regional.' },
  { id: 'p2', grupo: 'Profissionais', nome: 'Profissionais por unidade e categoria', linhas: ['regional', 'unidade'], colunas: ['categoria'], filtros: {}, medida: 'profissionais', descricao: 'Quadro de profissionais de cada unidade.' },
  { id: 'p3', grupo: 'Profissionais', nome: 'Médicos e enfermeiros por unidade', linhas: ['regional', 'unidade'], colunas: ['categoria'], filtros: { categoria: ['Médico', 'Enfermeiro'] }, medida: 'profissionais', descricao: 'Médicos e enfermeiros de cada unidade.' },
  { id: 'p4', grupo: 'Profissionais', nome: 'Profissionais por tipo de unidade', linhas: ['tipoUnidade'], colunas: ['categoria'], filtros: {}, medida: 'profissionais', descricao: 'Distribuição das categorias entre UBS, policlínicas, MMF e demais.' },
  { id: 'p5', grupo: 'Profissionais', nome: 'Profissionais por CBO', linhas: ['categoria', 'cbo'], colunas: [], filtros: {}, medida: 'profissionais', descricao: 'Ocupações detalhadas pelo CBO.' },
  { id: 'e1', grupo: 'Equipes', nome: 'Equipes por tipo e situação', linhas: ['tipoEquipe'], colunas: ['situacao'], filtros: {}, medida: 'equipes', descricao: 'Classificação de cada tipo de equipe pelas regras de carga.' },
  { id: 'e2', grupo: 'Equipes', nome: 'Equipes por regional e tipo', linhas: ['regional'], colunas: ['tipoEquipe'], filtros: {}, medida: 'equipes', descricao: 'Quantas equipes de cada tipo há em cada regional.' },
  { id: 'e3', grupo: 'Equipes', nome: 'Equipes incompletas por regional', linhas: ['regional'], colunas: ['tipoEquipe'], filtros: { situacao: [AC] }, medida: 'equipes', descricao: 'Equipes que não atingem a composição ou a carga mínima.' },
  { id: 'e4', grupo: 'Equipes', nome: 'ACS por equipe de saúde da família', linhas: ['regional', 'unidade', 'equipe'], colunas: [], filtros: { tipoEquipe: ['ESF'], categoria: ['ACS'] }, medida: 'profissionais', descricao: 'Número de agentes comunitários em cada ESF.' },
  { id: 'e5', grupo: 'Equipes', nome: 'Composição das equipes por categoria', linhas: ['tipoEquipe'], colunas: ['categoria'], filtros: {}, medida: 'profissionais', descricao: 'Quais categorias compõem cada tipo de equipe.' },
  { id: 'u1', grupo: 'Unidades', nome: 'Unidades por regional e tipo', linhas: ['regional'], colunas: ['tipoUnidade'], filtros: {}, medida: 'unidades', descricao: 'Rede física por regional.' },
  { id: 'c1', grupo: 'Carga e vínculos', nome: 'Carga horária por unidade e categoria', linhas: ['regional', 'unidade'], colunas: ['categoria'], filtros: {}, medida: 'carga', descricao: 'Horas semanais disponíveis por categoria em cada unidade.' },
  { id: 'c2', grupo: 'Carga e vínculos', nome: 'Carga média por categoria e vínculo', linhas: ['categoria'], colunas: ['vinculo'], filtros: {}, medida: 'cargaMedia', descricao: 'Horas semanais médias por profissional.' },
  { id: 'c3', grupo: 'Carga e vínculos', nome: 'Vínculos por categoria e tipo', linhas: ['categoria'], colunas: ['vinculo'], filtros: {}, medida: 'vinculos', descricao: 'Servidores, contratos, RPA e demais por categoria.' },
  { id: 'c4', grupo: 'Carga e vínculos', nome: 'Vínculos por faixa de carga e categoria', linhas: ['categoria'], colunas: ['faixaCh'], filtros: {}, medida: 'vinculos', descricao: 'Quantos vínculos de até 20h, 21 a 30h, 31 a 39h e 40h ou mais.' },
  { id: 'c5', grupo: 'Carga e vínculos', nome: 'Vínculos fora de Niterói dos profissionais da rede', escopo: 'alvo_estadual', linhas: ['municipio'], colunas: ['categoria'], filtros: { rede: ['Não'] }, medida: 'profissionais', descricao: 'Onde mais trabalham os profissionais da rede FMS.' },
  { id: 't1', grupo: 'Comparação de competências', nome: 'Evolução de profissionais por categoria', linhas: ['categoria'], colunas: ['comp'], filtros: {}, medida: 'profissionais', descricao: 'Requer duas ou mais competências importadas.' },
  { id: 't2', grupo: 'Comparação de competências', nome: 'Evolução das equipes por situação', linhas: ['tipoEquipe', 'situacao'], colunas: ['comp'], filtros: {}, medida: 'equipes', descricao: 'Requer duas ou mais competências importadas.' },
];

/** Calcula de antemão as chaves de todas as linhas, para o primeiro relatório já sair rápido. */
export function aquecer(ls: Linha[]) { for (const l of ls) ids(l); }


// ---------- várias medidas na mesma tabela ----------

export interface Combinado {
  /** Tabela com uma subcoluna por medida em cada coluna, e um grupo "Total" com uma subcoluna por medida. */
  r: Resultado;
  /** Para cada coluna de r: a medida e a coluna de origem (-1 = total da linha). */
  medidaCol: MedidaId[];
  origemCol: number[];
}

/**
 * Junta os resultados de várias medidas sobre a mesma base e a mesma montagem.
 * Cada medida é calculada pela sua própria regra: nada é somado entre medidas.
 */
export function combinar(rs: Resultado[], medidas: MedidaId[], comTotal: boolean): Combinado {
  const base = rs[0];
  const K = Math.max(1, base.colunas.length ? base.colunas[0].length : 0);
  const rot = (m: MedidaId) => MEDIDAS.find((x) => x.id === m)!.rotulo;
  const chave = (v: string[]) => v.join(SEP);
  const idxL = rs.map((r) => new Map(r.linhas.map((l, i) => [chave(l), i])));
  const idxC = rs.map((r) => new Map(r.colunas.map((c, j) => [chave(c), j])));
  const colunas: string[][] = [], medidaCol: MedidaId[] = [], origemCol: number[] = [];
  const temCols = base.colunas.length > 0 && base.colunas[0].length > 0;
  if (temCols) base.colunas.forEach((c, j) => medidas.forEach((m) => { colunas.push([...c, rot(m)]); medidaCol.push(m); origemCol.push(j); }));
  if (comTotal || !temCols) medidas.forEach((m) => { colunas.push(temCols ? ['Total', ...Array(K - 1).fill(''), rot(m)] : [rot(m)]); medidaCol.push(m); origemCol.push(-1); });
  const valor = (k: number, i: number, j: number) => {
    const r = rs[k];
    const ii = idxL[k].get(chave(base.linhas[i]));
    if (ii === undefined) return null;
    if (j < 0) return r.totLinha[ii];
    const jj = idxC[k].get(chave(base.colunas[j]));
    return jj === undefined ? null : r.valores[ii][jj];
  };
  const valores = base.linhas.map((_, i) => colunas.map((_, c) => valor(medidas.indexOf(medidaCol[c]), i, origemCol[c])));
  const totColuna = colunas.map((_, c) => {
    const k = medidas.indexOf(medidaCol[c]), j = origemCol[c];
    if (j < 0) return rs[k].total;
    const jj = idxC[k].get(chave(base.colunas[j]));
    return jj === undefined ? 0 : rs[k].totColuna[jj];
  });
  return {
    r: {
      ...base, colunas, valores, totColuna,
      sobreposicaoLinhas: rs.some((r) => r.sobreposicaoLinhas), sobreposicaoColunas: rs.some((r) => r.sobreposicaoColunas),
    },
    medidaCol, origemCol,
  };
}
