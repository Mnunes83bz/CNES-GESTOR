// Agregações para as telas. Funções puras sobre as linhas já processadas.
import { AC, type Config } from '../config/padrao';
import { FORA_APS, NAO_VINC, motivoPendencia, type Membro } from './equipes';
import { naRede, type Linha } from './processar';
import { codigoInicial } from './normalizar';

export type Escopo = 'rede' | 'alvo_estadual' | 'estadual';

/** Linhas do escopo e da competência escolhidos. */
export function linhasDoEscopo(linhas: Linha[], escopo: Escopo, comp: string, cfg: Config): Linha[] {
  const daComp = comp ? linhas.filter((l) => l.comp === comp) : linhas;
  if (escopo === 'estadual') return daComp;
  const rede = daComp.filter((l) => naRede(l, cfg));
  if (escopo === 'rede') return rede;
  const alvo = new Set(rede.map((l) => `${l.comp}|${l.cns}`).filter((k) => !k.endsWith('|')));
  return daComp.filter((l) => alvo.has(`${l.comp}|${l.cns}`));
}

export interface EquipeResumo {
  chave: string; comp: string; cnes: string; unidade: string; municipio: string;
  equipe: string; ine: string; sigla: string; situacao: string; membros: number; motivo: string;
}

export interface Painel {
  registros: number; profissionais: number; unidades: number; municipios: number;
  equipes: number; equipesAvaliadas: number; equipesClassificadas: number; equipesPendentes: number;
  vinculosPendentes: number; vinculosPendentesTextos: number;
  excessoCarga: number; cnesForaTabela: number;
  porSituacao: [string, number][];
  incompletas: EquipeResumo[];
  motivosIncompletas: [string, number][];
}

// Equipes da Atenção Primária para a soma de carga. A eMAESM é atenção especializada: fica fora.
const APS = new Set(['ESF', 'EAP', 'ESB', 'EMULTI', 'ECR', 'EAPP']);

export function painel(ls: Linha[]): Painel {
  const equipes = new Map<string, { l: Linha; membros: Membro[] }>();
  const cns = new Set<string>(), cnes = new Set<string>(), mun = new Set<string>();
  const vinTextos = new Set<string>();
  let vinPend = 0;
  const foraTabela = new Set<string>();
  const cargas = new Map<string, Map<string, number>>();
  for (const l of ls) {
    if (l.cns) cns.add(l.cns);
    if (l.cnes) cnes.add(l.cnes);
    if (l.municipio) mun.add(l.municipio);
    if (l.vin === AC) { vinPend++; vinTextos.add(l.vinRaw); }
    if (l.regional === AC && l.cnes) foraTabela.add(l.cnes);
    if (l.chaveEquipe) {
      if (!equipes.has(l.chaveEquipe)) equipes.set(l.chaveEquipe, { l, membros: [] });
      equipes.get(l.chaveEquipe)!.membros.push({ categoria: l.cat, ch: l.ch });
    }
    // Carga na APS por profissional: cada vínculo (unidade + CBO + vínculo + carga) conta uma vez,
    // mesmo que o profissional apareça em mais de uma equipe com o mesmo vínculo.
    if (l.cns && APS.has(l.eq)) {
      const k = `${l.comp}|${l.cns}`;
      if (!cargas.has(k)) cargas.set(k, new Map());
      cargas.get(k)!.set(`${l.cnes}|${l.codCbo}|${l.vinRaw}|${l.ch}`, l.ch);
    }
  }
  let excesso = 0;
  for (const m of cargas.values()) if ([...m.values()].reduce((a, b) => a + b, 0) > 60) excesso++;

  const sit = new Map<string, number>();
  const incompletas: EquipeResumo[] = [];
  const motivos = new Map<string, number>();
  let avaliadas = 0, classificadas = 0, pendentes = 0;
  for (const [chave, { l, membros }] of equipes) {
    sit.set(l.cheq, (sit.get(l.cheq) ?? 0) + 1);
    if (l.cheq === FORA_APS || l.cheq === NAO_VINC) continue;
    avaliadas++;
    if (l.cheq === AC) {
      pendentes++;
      const motivo = motivoPendencia(l.eq, membros);
      const grupo = motivo.startsWith('Falta') ? motivo.replace(/\s*\(.*$/, '').replace(/\.$/, '') : motivo.startsWith('Carga') ? 'Carga abaixo do mínimo' : 'Soma de horas abaixo do mínimo';
      motivos.set(grupo, (motivos.get(grupo) ?? 0) + 1);
      incompletas.push({
        chave, comp: l.comp, cnes: l.cnes, unidade: l.sigla !== AC ? l.sigla : l.nome, municipio: l.municipio,
        equipe: l.equipe, ine: l.ine, sigla: l.eq, situacao: l.cheq, membros: membros.length, motivo,
      });
    } else classificadas++;
  }
  incompletas.sort((a, b) => a.municipio.localeCompare(b.municipio, 'pt-BR') || a.unidade.localeCompare(b.unidade, 'pt-BR') || a.equipe.localeCompare(b.equipe, 'pt-BR'));

  return {
    registros: ls.length, profissionais: cns.size, unidades: cnes.size, municipios: mun.size,
    equipes: equipes.size, equipesAvaliadas: avaliadas, equipesClassificadas: classificadas, equipesPendentes: pendentes,
    vinculosPendentes: vinPend, vinculosPendentesTextos: vinTextos.size,
    excessoCarga: excesso, cnesForaTabela: foraTabela.size,
    porSituacao: [...sit.entries()].filter(([k]) => k !== NAO_VINC).sort((a, b) => b[1] - a[1]),
    incompletas,
    motivosIncompletas: [...motivos.entries()].sort((a, b) => b[1] - a[1]),
  };
}

// ---------- Tela Equipes ----------

export const ORDEM_CATEGORIAS: [string, string][] = [
  ['MEDICO', 'Médico'], ['ENFERMEIRO', 'Enfermeiro'], ['DENTISTA', 'Dentista'], ['TEC_AUX_ENFERMAGEM', 'Téc./aux. enf.'],
  ['AUX_TEC_SB', 'ASB/TSB'], ['ACS', 'ACS'], ['PSICOLOGO', 'Psicólogo'], ['ASSISTENTE_SOCIAL', 'Assist. social'],
  ['FISIOTERAPEUTA', 'Fisioterapeuta'], ['NUTRICIONISTA', 'Nutricionista'], ['FARMACEUTICO', 'Farmacêutico'],
  ['FONOAUDIOLOGO', 'Fonoaudiólogo'], ['TERAPEUTA_OCUPACIONAL', 'Ter. ocupacional'], ['EDUCADOR_FISICO', 'Educador físico'], ['OUTRO', 'Outros'],
];

export interface EquipeLinha {
  chave: string; comp: string; municipio: string; cnes: string; unidade: string; tipoUnidade: string;
  equipe: string; ine: string; sigla: string; situacao: string; membros: number; ch: number;
  composicao: string; porCategoria: Record<string, number>; motivo: string;
  /** Código do tipo de equipe no CNES (ex.: 70), para criar uma regra dali mesmo. */
  codigoTipo: string;
}

export function listaEquipes(ls: Linha[]): EquipeLinha[] {
  const g = new Map<string, { l: Linha; ms: Linha[] }>();
  for (const l of ls) {
    if (!l.chaveEquipe) continue;
    if (!g.has(l.chaveEquipe)) g.set(l.chaveEquipe, { l, ms: [] });
    g.get(l.chaveEquipe)!.ms.push(l);
  }
  const out: EquipeLinha[] = [];
  for (const [chave, { l, ms }] of g) {
    const porCategoria: Record<string, number> = {};
    for (const m of ms) porCategoria[m.cat] = (porCategoria[m.cat] ?? 0) + 1;
    out.push({
      chave, comp: l.comp, municipio: l.municipio, cnes: l.cnes, unidade: l.sigla !== AC ? l.sigla : l.nome,
      tipoUnidade: l.tip, equipe: l.equipe, ine: l.ine, sigla: l.eq, situacao: l.cheq, membros: ms.length,
      ch: ms.reduce((s, m) => s + m.ch, 0),
      composicao: ORDEM_CATEGORIAS.filter(([c]) => porCategoria[c]).map(([c, r]) => `${porCategoria[c]} ${r}`).join(' · '),
      porCategoria,
      codigoTipo: (codigoInicial(l.eqRaw) || '').padStart(codigoInicial(l.eqRaw) ? 2 : 0, '0'),
      motivo: l.cheq === AC ? motivoPendencia(l.eq, ms.map((m) => ({ categoria: m.cat, ch: m.ch }))) : '',
    });
  }
  return out.sort((a, b) => a.municipio.localeCompare(b.municipio, 'pt-BR') || a.unidade.localeCompare(b.unidade, 'pt-BR') || a.equipe.localeCompare(b.equipe, 'pt-BR', { numeric: true }));
}

export interface FiltroEquipes { tipoUnidade?: string; sigla?: string; situacao?: string; busca?: string }

export function filtrarEquipes(es: EquipeLinha[], f: FiltroEquipes): EquipeLinha[] {
  const q = (f.busca ?? '').trim().toLowerCase();
  return es.filter((e) =>
    (!f.tipoUnidade || e.tipoUnidade === f.tipoUnidade) &&
    (!f.sigla || e.sigla === f.sigla) &&
    (!f.situacao || (f.situacao === 'CLASSIFICADA' ? e.situacao !== AC && e.situacao !== FORA_APS : e.situacao === f.situacao)) &&
    (!q || [e.municipio, e.unidade, e.equipe, e.ine, e.cnes].join(' ').toLowerCase().includes(q)));
}

// ---------- Tela Profissionais ----------

export const LIMITE_APS = 60;
export const LIMITE_TOTAL = 168;

export interface ProfissionalLinha {
  cns: string; nome: string; categorias: string; vinculos: number; unidades: number; equipes: number;
  /** Carga no recorte, na APS do recorte e em todo o estado (cada vínculo contado uma vez). */
  ch: number; chAps: number; chEstado: number; unidadesEstado: number;
  multiplo: boolean; excessoAps: boolean; excessoTotal: boolean; tiposVinculo: string;
}

/** Chave de um vínculo: o mesmo vínculo listado em duas equipes conta uma vez na carga. */
const chaveVinculo = (l: Linha) => `${l.cnes}|${l.codCbo}|${l.vinRaw}|${l.ch}`;
const somaVinculos = (ls: Linha[]) => { const m = new Map<string, number>(); for (const l of ls) m.set(chaveVinculo(l), l.ch); let s = 0; for (const v of m.values()) s += v; return s; };

/**
 * `ls`: linhas do recorte; `daComp`: todas as linhas da mesma competência (para a carga no estado).
 */
export function listaProfissionais(ls: Linha[], daComp: Linha[]): ProfissionalLinha[] {
  const rotulo = Object.fromEntries(ORDEM_CATEGORIAS);
  const porCns = new Map<string, Linha[]>();
  for (const l of ls) if (l.cns) { if (!porCns.has(l.cns)) porCns.set(l.cns, []); porCns.get(l.cns)!.push(l); }
  const estado = new Map<string, Linha[]>();
  for (const l of daComp) if (porCns.has(l.cns)) { if (!estado.has(l.cns)) estado.set(l.cns, []); estado.get(l.cns)!.push(l); }
  const out: ProfissionalLinha[] = [];
  for (const [cns, rs] of porCns) {
    const unidades = new Set(rs.map((r) => r.cnes)).size;
    const equipes = new Set(rs.map((r) => r.chaveEquipe).filter(Boolean)).size;
    const chAps = somaVinculos(rs.filter((r) => APS.has(r.eq)));
    const es = estado.get(cns) ?? rs;
    const chEstado = somaVinculos(es);
    out.push({
      cns, nome: rs[0].prof,
      categorias: [...new Set(rs.map((r) => rotulo[r.cat] ?? r.cat))].join(', '),
      vinculos: new Set(rs.map(chaveVinculo)).size, unidades, equipes,
      ch: somaVinculos(rs), chAps, chEstado, unidadesEstado: new Set(es.map((r) => r.cnes)).size,
      multiplo: unidades > 1 || equipes > 1,
      excessoAps: chAps > LIMITE_APS, excessoTotal: chEstado > LIMITE_TOTAL,
      tiposVinculo: [...new Set(rs.map((r) => r.vin))].join(', '),
    });
  }
  return out.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

export interface FiltroProfissionais { alerta?: 'multiplo' | 'excesso' | ''; categoria?: string; vinculo?: string; busca?: string }

export function filtrarProfissionais(ps: ProfissionalLinha[], f: FiltroProfissionais): ProfissionalLinha[] {
  const q = (f.busca ?? '').trim().toLowerCase();
  const qd = q.replace(/\D/g, '');
  return ps.filter((p) =>
    (!f.alerta || (f.alerta === 'multiplo' ? p.multiplo : p.excessoAps || p.excessoTotal)) &&
    (!f.categoria || p.categorias.split(', ').includes(f.categoria)) &&
    (!f.vinculo || p.tiposVinculo.split(', ').includes(f.vinculo)) &&
    (!q || p.nome.toLowerCase().includes(q) || (qd.length >= 4 && p.cns.includes(qd))));
}

// ---------- Tela Unidades ----------

export interface UnidadeLinha {
  comp: string; cnes: string; nome: string; municipio: string; sigla: string; regional: string; naTabela: boolean;
  tipo: string; fonte: string; confianca: string; motivo: string;
  equipes: number; equipesPendentes: number; profissionais: number; ch: number; siglasEquipe: string;
}

export function listaUnidades(ls: Linha[]): UnidadeLinha[] {
  const g = new Map<string, Linha[]>();
  for (const l of ls) { const k = `${l.comp}|${l.cnes}`; if (!g.has(k)) g.set(k, []); g.get(k)!.push(l); }
  const out: UnidadeLinha[] = [];
  for (const rs of g.values()) {
    const l = rs[0];
    const eqs = new Map<string, string>();
    for (const r of rs) if (r.chaveEquipe) eqs.set(r.chaveEquipe, r.cheq);
    const vinc = new Map<string, number>();
    for (const r of rs) vinc.set(`${r.cns}|${r.codCbo}|${r.vinRaw}|${r.ch}`, r.ch);
    out.push({
      comp: l.comp, cnes: l.cnes, nome: l.nome, municipio: l.municipio, sigla: l.sigla, regional: l.regional, naTabela: l.regional !== AC,
      tipo: l.tip, fonte: l.tipFonte, confianca: l.tipConfianca, motivo: l.tipMotivo,
      equipes: eqs.size, equipesPendentes: [...eqs.values()].filter((s) => s === AC).length,
      profissionais: new Set(rs.map((r) => r.cns).filter(Boolean)).size,
      ch: [...vinc.values()].reduce((a, b) => a + b, 0),
      siglasEquipe: [...new Set(rs.map((r) => r.eq).filter((e) => e !== 'SEM EQUIPE' && e !== AC))].sort().join(', '),
    });
  }
  return out.sort((a, b) => a.municipio.localeCompare(b.municipio, 'pt-BR') || (a.naTabela ? a.sigla : a.nome).localeCompare(b.naTabela ? b.sigla : b.nome, 'pt-BR'));
}

export interface FiltroUnidades { alerta?: 'fora' | 'tipo' | 'baixa' | ''; regional?: string; tipo?: string; busca?: string }

export function filtrarUnidades(us: UnidadeLinha[], f: FiltroUnidades): UnidadeLinha[] {
  const q = (f.busca ?? '').trim().toLowerCase();
  return us.filter((u) =>
    (!f.alerta || (f.alerta === 'fora' ? !u.naTabela : f.alerta === 'tipo' ? u.tipo === AC : u.confianca === 'BAIXA')) &&
    (!f.regional || u.regional === f.regional) && (!f.tipo || u.tipo === f.tipo) &&
    (!q || [u.cnes, u.nome, u.sigla, u.municipio].join(' ').toLowerCase().includes(q)));
}
