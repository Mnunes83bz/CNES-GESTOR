// Evolução mês a mês e comparação entre duas competências. Funções puras sobre as linhas já processadas
// (do modo de análise e do município escolhidos, com todas as competências).
import { AC } from '../config/padrao';
import { ORDEM_CATEGORIAS } from './agregar';
import { FORA_APS, NAO_VINC, motivoPendencia } from './equipes';
import { competenciaExibicao } from './normalizar';
import type { Linha } from './processar';
import type { Aba } from '../exportar/xlsx';

/** Filtros próprios da tela (além do modo e do município, que já chegam aplicados). */
export interface FiltroEvolucao { categoria?: string; sigla?: string }

const ROTULO_CAT: Record<string, string> = Object.fromEntries(ORDEM_CATEGORIAS);
/** Um vínculo conta uma vez na carga, mesmo listado em duas equipes (mesma regra das outras telas). */
const chaveVinculo = (l: Linha) => `${l.cns}|${l.cnes}|${l.codCbo}|${l.vinRaw}|${l.ch}`;
/** Equipe sem a competência na chave: a mesma equipe (CNES + INE) em meses diferentes. */
export const equipeSemComp = (l: Linha) => (l.chaveEquipe ? l.chaveEquipe.slice(l.comp.length + 1) : '');
const unidadeDe = (l: Linha) => (l.sigla !== AC ? l.sigla : l.nome || l.cnes);
/** A equipe entra na conta da APS (é avaliada pela composição mínima)? */
const avaliada = (s: string) => s !== FORA_APS && s !== NAO_VINC;
const completa = (s: string) => avaliada(s) && s !== AC;

export function filtrarEvolucao(ls: Linha[], f: FiltroEvolucao): Linha[] {
  if (!f.categoria && !f.sigla) return ls;
  return ls.filter((l) => (!f.categoria || l.cat === f.categoria) && (!f.sigla || l.eq === f.sigla));
}

export interface PontoEvolucao {
  comp: string; profissionais: number; vinculos: number; carga: number; unidades: number;
  equipesAps: number; equipesCompletas: number; equipesPendentes: number;
}

function porComp(ls: Linha[]): Map<string, Linha[]> {
  const m = new Map<string, Linha[]>();
  for (const l of ls) { if (!l.comp) continue; let a = m.get(l.comp); if (!a) m.set(l.comp, (a = [])); a.push(l); }
  return m;
}

function ponto(comp: string, ls: Linha[]): PontoEvolucao {
  const cns = new Set<string>(), cnes = new Set<string>(), vinc = new Map<string, number>(), eqs = new Map<string, string>();
  for (const l of ls) {
    if (l.cns) cns.add(l.cns);
    if (l.cnes) cnes.add(l.cnes);
    vinc.set(chaveVinculo(l), l.ch);
    if (l.chaveEquipe) eqs.set(l.chaveEquipe, l.cheq);
  }
  let aps = 0, comp1 = 0, pend = 0;
  for (const s of eqs.values()) { if (!avaliada(s)) continue; aps++; if (s === AC) pend++; else comp1++; }
  let carga = 0; for (const v of vinc.values()) carga += v;
  return { comp, profissionais: cns.size, vinculos: vinc.size, carga, unidades: cnes.size, equipesAps: aps, equipesCompletas: comp1, equipesPendentes: pend };
}

/** Um ponto por competência, da mais antiga para a mais recente. */
export function serieEvolucao(ls: Linha[], f: FiltroEvolucao = {}): PontoEvolucao[] {
  return [...porComp(filtrarEvolucao(ls, f))].sort((a, b) => a[0].localeCompare(b[0])).map(([c, x]) => ponto(c, x));
}

// ---------- comparação entre duas competências ----------

export interface ProfMov {
  cns: string; nome: string; categorias: string; unidades: string; vinculos: string;
  chA: number; chB: number; unidadesA: string; unidadesB: string;
  /** Saídas: onde o profissional aparece na base inteira na competência mais nova (fora do recorte). Entradas: onde estava antes. */
  outroLugar: string;
  mudanca: string;
}

export interface EquipeMov {
  chave: string; municipio: string; cnes: string; unidade: string; equipe: string; ine: string; sigla: string;
  situacaoA: string; situacaoB: string; membrosA: number; membrosB: number; chA: number; chB: number;
  mudanca: string; motivo: string;
}

export interface Comparacao {
  a: string; b: string;
  pontoA: PontoEvolucao; pontoB: PontoEvolucao;
  entraram: ProfMov[]; sairam: ProfMov[]; mudaram: ProfMov[];
  equipesNovas: EquipeMov[]; equipesEncerradas: EquipeMov[]; equipesMudaram: EquipeMov[];
  /** Equipes da APS que continuam e não mudaram de situação. */
  equipesIguais: number;
  /** Profissionais nas duas competências sem mudança de unidade nem de carga. */
  profsIguais: number;
}

interface ProfInfo { nome: string; cats: Set<string>; unidades: Set<string>; vinculos: Map<string, number>; tipos: Set<string> }
function profissionais(ls: Linha[]): Map<string, ProfInfo> {
  const m = new Map<string, ProfInfo>();
  for (const l of ls) {
    if (!l.cns) continue;
    let p = m.get(l.cns);
    if (!p) m.set(l.cns, (p = { nome: l.prof, cats: new Set(), unidades: new Set(), vinculos: new Map(), tipos: new Set() }));
    p.cats.add(ROTULO_CAT[l.cat] ?? l.cat); p.unidades.add(unidadeDe(l)); p.vinculos.set(chaveVinculo(l), l.ch); p.tipos.add(l.vin);
  }
  return m;
}
const somaCh = (p?: ProfInfo) => { let s = 0; if (p) for (const v of p.vinculos.values()) s += v; return s; };
const lista = (s?: Set<string>) => (s ? [...s].sort((x, y) => x.localeCompare(y, 'pt-BR')).join(', ') : '');
const municipiosDe = (ls: Linha[] | undefined) => (ls ? [...new Set(ls.map((l) => l.municipio).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'pt-BR')).join(', ') : '');

interface EqInfo { l: Linha; membros: Linha[]; vinc: Map<string, number> }
function equipes(ls: Linha[]): Map<string, EqInfo> {
  const m = new Map<string, EqInfo>();
  for (const l of ls) {
    const k = equipeSemComp(l); if (!k) continue;
    let e = m.get(k); if (!e) m.set(k, (e = { l, membros: [], vinc: new Map() }));
    e.membros.push(l); e.vinc.set(chaveVinculo(l), l.ch);
  }
  return m;
}
const chEq = (e?: EqInfo) => { let s = 0; if (e) for (const v of e.vinc.values()) s += v; return s; };
const porNome = <T extends { nome: string }>(xs: T[]) => xs.sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR'));

/**
 * `ls`: linhas do recorte (modo + município), todas as competências.
 * `todas`: a base inteira (para dizer onde está quem saiu do recorte ou de onde veio quem entrou).
 * `a` é a competência mais antiga e `b` a mais nova (se vierem trocadas, são reordenadas).
 */
export function compararCompetencias(ls: Linha[], todas: Linha[], a: string, b: string, f: FiltroEvolucao = {}): Comparacao {
  if (a > b) [a, b] = [b, a];
  const fl = filtrarEvolucao(ls, f);
  const la = fl.filter((l) => l.comp === a), lb = fl.filter((l) => l.comp === b);
  const pa = profissionais(la), pb = profissionais(lb);

  // Onde mais cada CNS aparece na base inteira, em cada competência.
  const foraA = new Map<string, Linha[]>(), foraB = new Map<string, Linha[]>();
  const interessa = new Set<string>();
  for (const k of pa.keys()) if (!pb.has(k)) interessa.add(k);
  for (const k of pb.keys()) if (!pa.has(k)) interessa.add(k);
  for (const l of todas) {
    if (!interessa.has(l.cns)) continue;
    const alvo = l.comp === a ? foraA : l.comp === b ? foraB : null; if (!alvo) continue;
    let x = alvo.get(l.cns); if (!x) alvo.set(l.cns, (x = [])); x.push(l);
  }

  const mov = (cns: string, p: ProfInfo, chA: number, chB: number, outro: string, mudanca: string, pA?: ProfInfo, pB?: ProfInfo): ProfMov => ({
    cns, nome: p.nome, categorias: lista(p.cats), unidades: lista(p.unidades), vinculos: lista(p.tipos),
    chA, chB, unidadesA: lista(pA?.unidades), unidadesB: lista(pB?.unidades), outroLugar: outro, mudanca,
  });

  const entraram: ProfMov[] = [], sairam: ProfMov[] = [], mudaram: ProfMov[] = [];
  let profsIguais = 0;
  for (const [cns, p] of pb) {
    const antes = pa.get(cns);
    if (!antes) {
      const ondeEstava = municipiosDe(foraA.get(cns));
      entraram.push(mov(cns, p, 0, somaCh(p), ondeEstava ? `Em ${competenciaExibicao(a)} estava em: ${ondeEstava}` : `Não aparece na base em ${competenciaExibicao(a)}`, 'Entrou', undefined, p));
      continue;
    }
    const chA = somaCh(antes), chB = somaCh(p);
    const uA = lista(antes.unidades), uB = lista(p.unidades);
    const partes: string[] = [];
    if (uA !== uB) partes.push('Mudou de unidade');
    if (chA !== chB) partes.push(chB > chA ? `Carga subiu ${chB - chA}h` : `Carga caiu ${chA - chB}h`);
    if (partes.length) mudaram.push(mov(cns, p, chA, chB, '', partes.join(' · '), antes, p));
    else profsIguais++;
  }
  for (const [cns, p] of pa) {
    if (pb.has(cns)) continue;
    const onde = municipiosDe(foraB.get(cns));
    sairam.push(mov(cns, p, somaCh(p), 0, onde ? `Em ${competenciaExibicao(b)} está em: ${onde}` : `Não aparece na base em ${competenciaExibicao(b)}`, 'Saiu', p, undefined));
  }

  // Equipes: pela chave CNES + INE, sem a competência.
  const ea = equipes(la), eb = equipes(lb);
  const eqMov = (k: string, x: EqInfo, antes: EqInfo | undefined, depois: EqInfo | undefined, mudanca: string): EquipeMov => {
    const l = x.l;
    const sitA = antes?.l.cheq ?? '', sitB = depois?.l.cheq ?? '';
    return {
      chave: k, municipio: l.municipio, cnes: l.cnes, unidade: unidadeDe(l), equipe: l.equipe, ine: l.ine, sigla: l.eq,
      situacaoA: sitA, situacaoB: sitB, membrosA: antes?.membros.length ?? 0, membrosB: depois?.membros.length ?? 0, chA: chEq(antes), chB: chEq(depois),
      mudanca, motivo: depois && sitB === AC ? motivoPendencia(depois.l.eq, depois.membros.map((m) => ({ categoria: m.cat, ch: m.ch }))) : '',
    };
  };
  const equipesNovas: EquipeMov[] = [], equipesEncerradas: EquipeMov[] = [], equipesMudaram: EquipeMov[] = [];
  let equipesIguais = 0;
  for (const [k, e] of eb) {
    const antes = ea.get(k);
    if (!antes) { if (e.l.cheq !== NAO_VINC) equipesNovas.push(eqMov(k, e, undefined, e, 'Nova')); continue; }
    const sA = antes.l.cheq, sB = e.l.cheq;
    if (sA === sB) { if (avaliada(sB)) equipesIguais++; continue; }
    const mud = !completa(sA) && completa(sB) ? 'Ficou completa' : completa(sA) && !completa(sB) ? 'Ficou incompleta' : 'Mudou de modalidade';
    equipesMudaram.push(eqMov(k, e, antes, e, mud));
  }
  for (const [k, e] of ea) if (!eb.has(k) && e.l.cheq !== NAO_VINC) equipesEncerradas.push(eqMov(k, e, e, undefined, 'Saiu do CNES'));
  const ordEq = (xs: EquipeMov[]) => xs.sort((x, y) => x.municipio.localeCompare(y.municipio, 'pt-BR') || x.unidade.localeCompare(y.unidade, 'pt-BR') || x.equipe.localeCompare(y.equipe, 'pt-BR', { numeric: true }));
  const ORDEM_MUD: Record<string, number> = { 'Ficou incompleta': 0, 'Ficou completa': 1, 'Mudou de modalidade': 2 };

  return {
    a, b, pontoA: ponto(a, la), pontoB: ponto(b, lb),
    entraram: porNome(entraram), sairam: porNome(sairam), mudaram: porNome(mudaram),
    equipesNovas: ordEq(equipesNovas), equipesEncerradas: ordEq(equipesEncerradas),
    equipesMudaram: ordEq(equipesMudaram).sort((x, y) => ORDEM_MUD[x.mudanca] - ORDEM_MUD[y.mudanca]),
    equipesIguais, profsIguais,
  };
}

// ---------- planilhas ----------

const variacao = (x: number, y: number) => (x ? Math.round(((y - x) / x) * 1000) / 10 : '');

export const INDICADORES: [keyof Omit<PontoEvolucao, 'comp'>, string][] = [
  ['profissionais', 'Profissionais (CNS)'], ['vinculos', 'Vínculos'], ['carga', 'Carga horária (h)'], ['unidades', 'Unidades'],
  ['equipesAps', 'Equipes da APS'], ['equipesCompletas', 'Equipes completas'], ['equipesPendentes', 'Equipes à classificar'],
];

export function abasEvolucao(s: PontoEvolucao[], contexto: string): Aba[] {
  return [{
    nome: 'Evolução', titulo: 'Evolução mês a mês', contexto,
    cabecalho: ['Competência', ...INDICADORES.map(([, r]) => r), '% de equipes completas', 'Variação de profissionais', 'Variação de carga (h)'],
    linhas: s.map((p, i) => [competenciaExibicao(p.comp), ...INDICADORES.map(([k]) => p[k]),
      p.equipesAps ? Math.round((p.equipesCompletas / p.equipesAps) * 1000) / 10 : '',
      i ? p.profissionais - s[i - 1].profissionais : '', i ? p.carga - s[i - 1].carga : '']),
  }];
}

export function abasComparacao(c: Comparacao, contexto: string): Aba[] {
  const A = competenciaExibicao(c.a), B = competenciaExibicao(c.b);
  const cab = ['Profissional', 'CNS', 'Categorias', 'Tipos de vínculo'];
  const eqCab = ['Município', 'CNES', 'Unidade', 'Equipe', 'INE', 'Tipo de equipe', `Situação em ${A}`, `Situação em ${B}`, `Membros em ${A}`, `Membros em ${B}`, `Carga em ${A} (h)`, `Carga em ${B} (h)`];
  const eqLinha = (e: EquipeMov) => [e.municipio, e.cnes, e.unidade, e.equipe, e.ine, e.sigla, e.situacaoA, e.situacaoB, e.membrosA, e.membrosB, e.chA, e.chB];
  return [
    {
      nome: 'Resumo', titulo: `Comparação ${A} × ${B}`, contexto,
      cabecalho: ['Indicador', A, B, 'Diferença', 'Variação (%)'],
      linhas: [
        ...INDICADORES.map(([k, r]) => [r, c.pontoA[k], c.pontoB[k], c.pontoB[k] - c.pontoA[k], variacao(c.pontoA[k], c.pontoB[k])]),
        ['Profissionais que entraram', '', c.entraram.length, '', ''], ['Profissionais que saíram', '', c.sairam.length, '', ''],
        ['Profissionais que mudaram de unidade ou carga', '', c.mudaram.length, '', ''],
        ['Equipes novas', '', c.equipesNovas.length, '', ''], ['Equipes que saíram do CNES', '', c.equipesEncerradas.length, '', ''],
        ['Equipes que mudaram de situação', '', c.equipesMudaram.length, '', ''],
      ],
    },
    { nome: 'Entraram', titulo: `Profissionais que entraram em ${B}`, contexto, cabecalho: [...cab, `Unidades em ${B}`, `Carga em ${B} (h)`, 'De onde veio'],
      linhas: c.entraram.map((p) => [p.nome, p.cns, p.categorias, p.vinculos, p.unidadesB, p.chB, p.outroLugar]) },
    { nome: 'Saíram', titulo: `Profissionais que saíram depois de ${A}`, contexto, cabecalho: [...cab, `Unidades em ${A}`, `Carga em ${A} (h)`, 'Para onde foi'],
      linhas: c.sairam.map((p) => [p.nome, p.cns, p.categorias, p.vinculos, p.unidadesA, p.chA, p.outroLugar]) },
    { nome: 'Mudaram', titulo: 'Profissionais que mudaram de unidade ou de carga', contexto, cabecalho: [...cab, 'O que mudou', `Unidades em ${A}`, `Unidades em ${B}`, `Carga em ${A} (h)`, `Carga em ${B} (h)`],
      linhas: c.mudaram.map((p) => [p.nome, p.cns, p.categorias, p.vinculos, p.mudanca, p.unidadesA, p.unidadesB, p.chA, p.chB]) },
    { nome: 'Equipes que mudaram', titulo: 'Equipes que mudaram de situação', contexto, cabecalho: ['O que mudou', ...eqCab, `O que falta em ${B}`],
      linhas: c.equipesMudaram.map((e) => [e.mudanca, ...eqLinha(e), e.motivo]) },
    { nome: 'Equipes novas', titulo: `Equipes que aparecem em ${B} e não estavam em ${A}`, contexto, cabecalho: eqCab, linhas: c.equipesNovas.map(eqLinha) },
    { nome: 'Equipes que saíram', titulo: `Equipes de ${A} que não aparecem em ${B}`, contexto, cabecalho: eqCab, linhas: c.equipesEncerradas.map(eqLinha) },
  ];
}
