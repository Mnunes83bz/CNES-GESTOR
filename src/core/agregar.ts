// Agregações para as telas. Funções puras sobre as linhas já processadas.
import { AC, type Config } from '../config/padrao';
import { FORA_APS, NAO_VINC, motivoPendencia, type Membro } from './equipes';
import { naRede, type Linha } from './processar';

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

const APS = new Set(['ESF', 'EAP', 'ESB', 'EMULTI', 'ECR', 'EAPP', 'EMAESM']);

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
