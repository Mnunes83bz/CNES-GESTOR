// Redistribuição: compara cada equipe com uma composição de referência, mostra onde sobra e onde falta
// e sugere remanejamentos "de → para" entre equipes do mesmo tipo. Só sugere: nada muda no CNES.
import { AC, type Categoria } from '../config/padrao';
import type { Linha } from './processar';

/** Composição de referência de um tipo de equipe (a chave é a situação classificada, ex.: "EAP 30h"). */
export interface Padrao {
  situacao: string;
  /** Quantos profissionais de cada categoria a equipe deve ter. Categorias fora da lista não contam. */
  categorias: Partial<Record<Categoria, number>>;
  /** Faixa de carga horária total da equipe (opcional). */
  chMin?: number;
  chMax?: number;
}
export interface Padroes { itens: Padrao[]; validado: boolean; validadoPor?: string; validadoEm?: string }
export type Referencia = 'gtir' | 'portaria' | 'mediana';

export const ROTULO_REFERENCIA: Record<Referencia, string> = {
  gtir: 'Padrão da rede (GTIR)', portaria: 'Mínimo da portaria', mediana: 'Mediana da rede',
};

/** Exemplo inicial do padrão da rede. A GTIR precisa validar antes do uso oficial. */
export const PADROES_EXEMPLO: Padroes = {
  validado: false,
  itens: [
    { situacao: 'EAP 30h', categorias: { MEDICO: 3, ENFERMEIRO: 3, TEC_AUX_ENFERMAGEM: 5 }, chMin: 390, chMax: 450 },
    { situacao: 'EAP 20h', categorias: { MEDICO: 2, ENFERMEIRO: 2, TEC_AUX_ENFERMAGEM: 3 } },
    { situacao: 'ESF 40h', categorias: { MEDICO: 1, ENFERMEIRO: 1, TEC_AUX_ENFERMAGEM: 1, ACS: 4 } },
  ],
};

/**
 * Mínimo das portarias do Ministério da Saúde, por situação classificada. Conta só quantos profissionais há
 * de cada categoria (a carga mínima por profissional já entra na classificação da equipe).
 * EAP: Portaria GM/MS 2.539/2019 (médico e enfermeiro). eSF: PNAB (Portaria de Consolidação 2/2017).
 * eSB: modalidade I (dentista + ASB/TSB) e II (dentista + 2 ASB/TSB). eMulti: Portaria GM/MS 635/2023 (horas da equipe).
 */
export const PADROES_PORTARIA: Padrao[] = [
  { situacao: 'EAP 20h', categorias: { MEDICO: 1, ENFERMEIRO: 1 } },
  { situacao: 'EAP 30h', categorias: { MEDICO: 1, ENFERMEIRO: 1 } },
  { situacao: 'ESF 40h', categorias: { MEDICO: 1, ENFERMEIRO: 1, TEC_AUX_ENFERMAGEM: 1, ACS: 1 } },
  { situacao: 'ESB Mod I 40h', categorias: { DENTISTA: 1, AUX_TEC_SB: 1 } },
  { situacao: 'ESB Mod II 40h', categorias: { DENTISTA: 1, AUX_TEC_SB: 2 } },
  { situacao: 'ESB 30h', categorias: { DENTISTA: 1, AUX_TEC_SB: 1 } },
  { situacao: 'ESB 20h', categorias: { DENTISTA: 1, AUX_TEC_SB: 1 } },
  { situacao: 'eMulti Ampliada 300h', categorias: {}, chMin: 300 },
  { situacao: 'eMulti Complementar 200h', categorias: {}, chMin: 200 },
  { situacao: 'eMulti Estratégica 100h', categorias: {}, chMin: 100 },
];

const CATEGORIAS_VALIDAS = new Set<string>(['MEDICO', 'ENFERMEIRO', 'DENTISTA', 'TEC_AUX_ENFERMAGEM', 'AUX_TEC_SB', 'ACS',
  'PSICOLOGO', 'ASSISTENTE_SOCIAL', 'FISIOTERAPEUTA', 'NUTRICIONISTA', 'FARMACEUTICO', 'FONOAUDIOLOGO',
  'TERAPEUTA_OCUPACIONAL', 'EDUCADOR_FISICO']);
const inteiro = (v: unknown, max: number) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= max ? n : null; };

/** Confere padrões salvos (navegador ou servidor) e devolve só o que é válido. */
export function limparPadroes(x: unknown): Padroes | null {
  const p = x as Partial<Padroes> | null;
  if (!p || typeof p !== 'object' || !Array.isArray(p.itens)) return null;
  const vistos = new Set<string>();
  const itens: Padrao[] = [];
  for (const i of p.itens as Partial<Padrao>[]) {
    const situacao = String(i?.situacao ?? '').trim().slice(0, 60);
    if (!situacao || vistos.has(situacao) || !i.categorias || typeof i.categorias !== 'object') continue;
    const categorias: Padrao['categorias'] = {};
    for (const [c, v] of Object.entries(i.categorias)) { const n = inteiro(v, 99); if (CATEGORIAS_VALIDAS.has(c) && n) categorias[c as Categoria] = n; }
    const chMin = i.chMin == null ? null : inteiro(i.chMin, 5000), chMax = i.chMax == null ? null : inteiro(i.chMax, 5000);
    const item: Padrao = { situacao, categorias };
    if (chMin) item.chMin = chMin;
    if (chMax && (!chMin || chMax >= chMin)) item.chMax = chMax;
    if (!Object.keys(categorias).length && !item.chMin) continue;
    vistos.add(situacao); itens.push(item);
  }
  return {
    itens, validado: p.validado === true,
    ...(p.validado === true && p.validadoPor ? { validadoPor: String(p.validadoPor).slice(0, 80) } : {}),
    ...(p.validado === true && p.validadoEm ? { validadoEm: String(p.validadoEm).slice(0, 30) } : {}),
  };
}

// ---------------------------------------------------------------- equipes × padrão

export type Situacao = 'abaixo' | 'ok' | 'acima' | 'misto';
export interface Membro { cns: string; prof: string; cat: Categoria; ch: number; vin: string; vinRaw: string; outrasEquipes: number }
export interface EquipeRed {
  chave: string; equipe: string; ine: string; cnes: string; unidade: string; regional: string; situacaoCnes: string;
  ch: number; membros: number;
  /** Profissionais por categoria (só as do padrão). */
  n: Partial<Record<Categoria, number>>;
  /** Diferença para o padrão por categoria (+ sobra, − falta). */
  d: Partial<Record<Categoria, number>>;
  falta: number; sobra: number; situacao: Situacao;
}
export interface Sugestao {
  id: string; cns: string; prof: string; cat: Categoria; ch: number; vin: string; vinRaw: string;
  /** Vínculo que depende de contrato (não é servidor): a mudança pode precisar de acerto com a contratada. */
  aviso: string;
  de: string; deEquipe: string; deUnidade: string; deRegional: string; deAntes: number;
  para: string; paraEquipe: string; paraUnidade: string; paraRegional: string; paraAntes: number;
  mesmaRegional: boolean; mesmaUnidade: boolean;
}
export interface SaldoRegional { regional: string; equipes: number; abaixo: number; porCat: Partial<Record<Categoria, { sobra: number; falta: number }>> }
export interface Resultado {
  situacoes: [string, number][];
  situacao: string; referencia: Referencia; padrao: Padrao | null;
  equipes: EquipeRed[];
  regionais: SaldoRegional[];
  sugestoes: Sugestao[];
  antes: { abaixo: number; vagas: number }; depois: { abaixo: number; vagas: number };
  /** O que falta e não tem sobra em lugar nenhum: precisa de contratação. */
  semSobra: [Categoria, number][];
}

const ordemCat = (p: Padrao) => Object.keys(p.categorias) as Categoria[];
const unidadeDe = (l: Linha) => (l.sigla && l.sigla !== AC ? l.sigla : l.nome);
const regionalDe = (l: Linha) => (l.regional && l.regional !== AC ? l.regional : 'Sem regional');

/** Equipes de uma situação no recorte, com os membros (para escolher quem pode ser remanejado). */
export function equipesDaSituacao(ls: Linha[], situacao: string) {
  const g = new Map<string, { l: Linha; ms: Linha[] }>();
  for (const l of ls) {
    if (!l.chaveEquipe || l.cheq !== situacao) continue;
    if (!g.has(l.chaveEquipe)) g.set(l.chaveEquipe, { l, ms: [] });
    g.get(l.chaveEquipe)!.ms.push(l);
  }
  // Em quantas equipes cada profissional está no recorte: quem está em mais de uma não é sugerido.
  const equipesPorCns = new Map<string, Set<string>>();
  for (const l of ls) if (l.cns && l.chaveEquipe) { if (!equipesPorCns.has(l.cns)) equipesPorCns.set(l.cns, new Set()); equipesPorCns.get(l.cns)!.add(l.chaveEquipe); }
  return [...g.entries()].map(([chave, { l, ms }]) => ({
    chave, equipe: l.equipe, ine: l.ine, cnes: l.cnes, unidade: unidadeDe(l), regional: regionalDe(l), situacaoCnes: l.cheq,
    membros: ms.map((m): Membro => ({ cns: m.cns, prof: m.prof, cat: m.cat, ch: m.ch, vin: m.vin, vinRaw: m.vinRaw, outrasEquipes: (equipesPorCns.get(m.cns)?.size ?? 1) - 1 })),
  }));
}
type EquipeBruta = ReturnType<typeof equipesDaSituacao>[number];

const mediana = (vs: number[]) => { const s = [...vs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };

/** Padrão a usar para a situação, conforme a referência escolhida. */
export function padraoDe(ref: Referencia, situacao: string, gtir: Padroes, eqs: EquipeBruta[]): Padrao | null {
  if (ref === 'portaria') return PADROES_PORTARIA.find((p) => p.situacao === situacao) ?? null;
  const g = gtir.itens.find((p) => p.situacao === situacao) ?? null;
  if (ref === 'gtir') return g;
  // Mediana da rede: das categorias do padrão da GTIR (ou médico, enfermeiro e técnico, se não houver).
  const cats = g ? ordemCat(g) : (['MEDICO', 'ENFERMEIRO', 'TEC_AUX_ENFERMAGEM'] as Categoria[]);
  if (!eqs.length) return null;
  const categorias: Padrao['categorias'] = {};
  for (const c of cats) { const m = mediana(eqs.map((e) => e.membros.filter((x) => x.cat === c).length)); if (m) categorias[c] = m; }
  return { situacao, categorias };
}

function avaliar(e: { n: Partial<Record<Categoria, number>>; ch: number }, p: Padrao) {
  const d: Partial<Record<Categoria, number>> = {};
  let falta = 0, sobra = 0;
  for (const c of ordemCat(p)) { const x = (e.n[c] ?? 0) - p.categorias[c]!; d[c] = x; if (x < 0) falta -= x; else sobra += x; }
  const chBaixa = !!p.chMin && e.ch < p.chMin, chAlta = !!p.chMax && e.ch > p.chMax;
  const abaixo = falta > 0 || chBaixa, acima = sobra > 0 || chAlta;
  return { d, falta, sobra, situacao: (abaixo && acima ? 'misto' : abaixo ? 'abaixo' : acima ? 'acima' : 'ok') as Situacao };
}

/** Vínculos que não entram nas sugestões (formação, sem vínculo de trabalho com a rede). */
const NAO_SUGERE = new Set(['RESIDENTE', 'ESTAGIO', 'BOLSISTA']);
const avisoVinculo = (vin: string) => (vin === 'SERVIDOR' ? '' : vin === AC ? 'vínculo à classificar' : 'depende do contrato');

/**
 * Sugestões gulosas: para cada falta (da maior para a menor), procura uma equipe do mesmo tipo com sobra
 * da mesma categoria, de preferência na mesma regional, e escolhe um profissional que:
 * está só nesta equipe no recorte, não é residente/estagiário/bolsista, de preferência servidor,
 * e cuja saída não deixa a equipe de origem abaixo do padrão (nem abaixo da carga mínima).
 */
export function sugerir(eqs: EquipeBruta[], p: Padrao, descartadas: Set<string> = new Set()): Sugestao[] {
  const cats = ordemCat(p);
  const estado = new Map(eqs.map((e) => [e.chave, {
    e, ch: e.membros.reduce((s, m) => s + m.ch, 0),
    n: Object.fromEntries(cats.map((c) => [c, e.membros.filter((m) => m.cat === c).length])) as Record<Categoria, number>,
    saem: new Set<string>(),
  }]));
  const usados = new Set<string>();
  const out: Sugestao[] = [];
  // Faltas, da equipe que mais precisa para a que menos precisa; empate pela ordem do nome.
  const faltas: { chave: string; cat: Categoria }[] = [];
  for (const s of estado.values()) for (const c of cats) for (let k = s.n[c]; k < p.categorias[c]!; k++) faltas.push({ chave: s.e.chave, cat: c });
  const peso = (ch: string) => { const s = estado.get(ch)!; return cats.reduce((t, c) => t + Math.max(0, p.categorias[c]! - s.n[c]), 0); };
  faltas.sort((a, b) => peso(b.chave) - peso(a.chave) || estado.get(a.chave)!.e.unidade.localeCompare(estado.get(b.chave)!.e.unidade, 'pt-BR'));
  for (const f of faltas) {
    const dest = estado.get(f.chave)!;
    if (dest.n[f.cat] >= p.categorias[f.cat]!) continue;
    let melhor: { s: typeof dest; m: Membro; nota: number } | null = null;
    for (const s of estado.values()) {
      if (s === dest || s.n[f.cat] <= p.categorias[f.cat]!) continue;
      for (const m of s.e.membros) {
        if (m.cat !== f.cat || !m.cns || usados.has(m.cns) || s.saem.has(m.cns) || NAO_SUGERE.has(m.vin) || m.outrasEquipes > 0) continue;
        if (descartadas.has(`${m.cns}|${s.e.chave}|${dest.e.chave}`)) continue;
        if (p.chMin && s.ch - m.ch < p.chMin) continue;
        const nota = (s.e.regional === dest.e.regional ? 100 : 0) + (m.vin === 'SERVIDOR' ? 20 : 0) + (s.n[f.cat] - p.categorias[f.cat]!) * 5 + Math.min(m.ch, 40) / 10;
        if (!melhor || nota > melhor.nota) melhor = { s, m, nota };
      }
    }
    if (!melhor) continue;
    const { s, m } = melhor;
    out.push({
      id: `${m.cns}|${s.e.chave}|${dest.e.chave}`, cns: m.cns, prof: m.prof, cat: m.cat, ch: m.ch, vin: m.vin, vinRaw: m.vinRaw, aviso: avisoVinculo(m.vin),
      de: s.e.chave, deEquipe: s.e.equipe, deUnidade: s.e.unidade, deRegional: s.e.regional, deAntes: s.n[f.cat],
      para: dest.e.chave, paraEquipe: dest.e.equipe, paraUnidade: dest.e.unidade, paraRegional: dest.e.regional, paraAntes: dest.n[f.cat],
      mesmaRegional: s.e.regional === dest.e.regional, mesmaUnidade: s.e.cnes === dest.e.cnes,
    });
    usados.add(m.cns); s.saem.add(m.cns);
    s.n[f.cat]--; dest.n[f.cat]++; s.ch -= m.ch; dest.ch += m.ch;
  }
  return out;
}

/** Aplica as sugestões e devolve as equipes como ficariam. */
function aplicar(es: EquipeRed[], sug: Sugestao[], p: Padrao): EquipeRed[] {
  const m = new Map(es.map((e) => [e.chave, { ...e, n: { ...e.n } }]));
  for (const s of sug) {
    const a = m.get(s.de), b = m.get(s.para); if (!a || !b) continue;
    a.n[s.cat] = (a.n[s.cat] ?? 0) - 1; b.n[s.cat] = (b.n[s.cat] ?? 0) + 1; a.ch -= s.ch; b.ch += s.ch;
  }
  return [...m.values()].map((e) => ({ ...e, ...avaliar(e, p) }));
}

const ORDEM_SIT: Record<Situacao, number> = { abaixo: 0, misto: 1, acima: 2, ok: 3 };

export function redistribuir(ls: Linha[], o: { situacao?: string; referencia: Referencia; gtir: Padroes; descartadas?: string[] }): Resultado {
  // Situações (tipos de equipe classificados) presentes no recorte, das mais comuns às menos.
  const cont = new Map<string, Set<string>>();
  for (const l of ls) if (l.chaveEquipe && l.cheq && l.cheq !== AC && /\d+h$/.test(l.cheq)) { if (!cont.has(l.cheq)) cont.set(l.cheq, new Set()); cont.get(l.cheq)!.add(l.chaveEquipe); }
  const situacoes = [...cont.entries()].map(([s, c]): [string, number] => [s, c.size]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'));
  const situacao = o.situacao && cont.has(o.situacao) ? o.situacao : situacoes[0]?.[0] ?? '';
  const brutas = equipesDaSituacao(ls, situacao);
  const p = padraoDe(o.referencia, situacao, o.gtir, brutas);
  const vazio: Resultado = { situacoes, situacao, referencia: o.referencia, padrao: p, equipes: [], regionais: [], sugestoes: [], antes: { abaixo: 0, vagas: 0 }, depois: { abaixo: 0, vagas: 0 }, semSobra: [] };
  if (!p || !brutas.length) return vazio;
  const cats = ordemCat(p);
  const equipes: EquipeRed[] = brutas.map((b) => {
    const n = Object.fromEntries(cats.map((c) => [c, b.membros.filter((m) => m.cat === c).length])) as EquipeRed['n'];
    const ch = b.membros.reduce((s, m) => s + m.ch, 0);
    return { chave: b.chave, equipe: b.equipe, ine: b.ine, cnes: b.cnes, unidade: b.unidade, regional: b.regional, situacaoCnes: b.situacaoCnes, ch, membros: b.membros.length, n, ...avaliar({ n, ch }, p) };
  }).sort((a, b) => ORDEM_SIT[a.situacao] - ORDEM_SIT[b.situacao] || b.falta - a.falta || b.sobra - a.sobra || a.unidade.localeCompare(b.unidade, 'pt-BR'));

  const regs = new Map<string, SaldoRegional>();
  for (const e of equipes) {
    if (!regs.has(e.regional)) regs.set(e.regional, { regional: e.regional, equipes: 0, abaixo: 0, porCat: {} });
    const r = regs.get(e.regional)!;
    r.equipes++; if (e.situacao === 'abaixo' || e.situacao === 'misto') r.abaixo++;
    for (const c of cats) { const x = r.porCat[c] ?? (r.porCat[c] = { sobra: 0, falta: 0 }); const d = e.d[c] ?? 0; if (d > 0) x.sobra += d; else x.falta -= d; }
  }
  const regionais = [...regs.values()].sort((a, b) => a.regional.localeCompare(b.regional, 'pt-BR'));

  const sugestoes = sugerir(brutas, p, new Set(o.descartadas ?? []));
  const depois = aplicar(equipes, sugestoes, p);
  const conta = (es: EquipeRed[]) => ({ abaixo: es.filter((e) => e.situacao === 'abaixo' || e.situacao === 'misto').length, vagas: es.reduce((s, e) => s + e.falta, 0) });
  const restam = new Map<Categoria, number>();
  for (const e of depois) for (const c of cats) { const d = e.d[c] ?? 0; if (d < 0) restam.set(c, (restam.get(c) ?? 0) - d); }
  return { ...vazio, equipes, regionais, sugestoes, antes: conta(equipes), depois: conta(depois), semSobra: [...restam.entries()].sort((a, b) => b[1] - a[1]) };
}
