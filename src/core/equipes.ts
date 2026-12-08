import { AC, type Categoria } from '../config/padrao';

export const NAO_VINC = 'NÃO VINCULADO A EQUIPE';
export const FORA_APS = 'NÃO AVALIADA (fora da APS)';

export interface Membro { categoria: Categoria; ch: number }

// Critérios mantidos idênticos aos da v28, de propósito: a comparação com o
// gabarito precisa isolar os erros de classificação. A revisão dos critérios
// contra as portarias é uma etapa separada.
const maxCh = (ps: Membro[], c: Categoria) => Math.max(0, ...ps.filter((p) => p.categoria === c).map((p) => p.ch));
const tem = (ps: Membro[], c: Categoria) => ps.some((p) => p.categoria === c);
const soma = (ps: Membro[]) => ps.reduce((s, p) => s + p.ch, 0);

const AVALIADORES: Record<string, (ps: Membro[]) => string> = {
  EAP: (ps) => {
    if (!tem(ps, 'MEDICO') || !tem(ps, 'ENFERMEIRO')) return AC;
    const m = Math.min(maxCh(ps, 'MEDICO'), maxCh(ps, 'ENFERMEIRO'));
    return m >= 30 ? 'EAP 30h' : m >= 20 ? 'EAP 20h' : AC;
  },
  ESF: (ps) => {
    if (!tem(ps, 'MEDICO') || !tem(ps, 'ENFERMEIRO')) return AC;
    return Math.min(maxCh(ps, 'MEDICO'), maxCh(ps, 'ENFERMEIRO')) >= 40 ? 'ESF 40h' : AC;
  },
  ESB: (ps) => {
    const aux = ps.filter((p) => p.categoria === 'AUX_TEC_SB');
    if (!tem(ps, 'DENTISTA') || !aux.length) return AC;
    const m = Math.min(maxCh(ps, 'DENTISTA'), ...aux.map((a) => a.ch));
    if (m >= 40) return aux.length >= 2 ? 'ESB Mod II 40h' : 'ESB Mod I 40h';
    return m >= 30 ? 'ESB 30h' : m >= 20 ? 'ESB 20h' : AC;
  },
  EMULTI: (ps) => { const s = soma(ps); return s >= 300 ? 'eMulti Ampliada 300h' : s >= 200 ? 'eMulti Complementar 200h' : s >= 100 ? 'eMulti Estratégica 100h' : AC; },
  ECR: (ps) => {
    if (soma(ps) < 30) return AC;
    if (tem(ps, 'MEDICO') && ps.length >= 7) return 'eCR Mod III 30h';
    return ps.length >= 6 ? 'eCR Mod II 30h' : ps.length >= 4 ? 'eCR Mod I 30h' : AC;
  },
  EAPP: (ps) => {
    const pr = ps.filter((p) => p.categoria !== 'ACS' && p.categoria !== 'OUTRO');
    if (!pr.length) return AC;
    const m = Math.min(...pr.map((p) => p.ch));
    return m >= 30 ? 'eAPP 30h' : m >= 20 ? 'eAPP 20h' : m >= 6 ? 'eAPP 6h' : AC;
  },
  EMAESM: (ps) => { const s = soma(ps); return s >= 150 ? 'eMAESM Tipo III 150h' : s >= 120 ? 'eMAESM Tipo II 120h' : s >= 90 ? 'eMAESM Tipo I 90h' : AC; },
};

export function situacaoEquipe(sigla: string, membros: Membro[], equipesAps: string[]): string {
  if (sigla === 'SEM EQUIPE') return NAO_VINC;
  if (sigla === AC) return AC;
  if (!equipesAps.includes(sigla)) return FORA_APS;
  return (AVALIADORES[sigla] ?? (() => AC))(membros);
}

/** Explica por que a equipe não foi classificada. */
export function motivoPendencia(sigla: string, ps: Membro[]): string {
  if (sigla === AC) return 'Tipo de equipe não reconhecido.';
  if (sigla === 'EAP' || sigla === 'ESF') {
    const min = sigla === 'ESF' ? 40 : 20;
    if (!tem(ps, 'MEDICO')) return `Falta médico (CBO 2251/2252/2253).`;
    if (!tem(ps, 'ENFERMEIRO')) return `Falta enfermeiro (CBO 2235).`;
    return `Carga insuficiente: médico ${maxCh(ps, 'MEDICO')}h, enfermeiro ${maxCh(ps, 'ENFERMEIRO')}h (mínimo ${min}h).`;
  }
  if (sigla === 'ESB') {
    if (!tem(ps, 'DENTISTA')) return 'Falta cirurgião-dentista (CBO 2232).';
    if (!tem(ps, 'AUX_TEC_SB')) return 'Falta auxiliar/técnico de saúde bucal (CBO 3224).';
    return 'Carga insuficiente entre dentista e auxiliares (mínimo 20h).';
  }
  if (sigla === 'EMULTI') return `Soma da equipe: ${soma(ps)}h (mínimo 100h).`;
  if (sigla === 'EMAESM') return `Soma da equipe: ${soma(ps)}h (mínimo 90h).`;
  if (sigla === 'ECR') return `Soma ${soma(ps)}h com ${ps.length} profissionais (mínimo 30h e 4 profissionais).`;
  if (sigla === 'EAPP') return 'Menor carga entre os profissionais principais abaixo de 6h, ou nenhum profissional principal.';
  return '';
}
