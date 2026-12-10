// Configuração padrão, versionada. Tudo o que é regra de negócio mora aqui,
// não espalhado no código: a tela de Configurações edita este objeto.
import { REGIONAL_PADRAO } from './regionalPadrao';

export const AC = 'À CLASSIFICAR';

export type Categoria =
  | 'MEDICO' | 'ENFERMEIRO' | 'DENTISTA' | 'TEC_AUX_ENFERMAGEM' | 'AUX_TEC_SB' | 'ACS'
  | 'PSICOLOGO' | 'ASSISTENTE_SOCIAL' | 'FISIOTERAPEUTA' | 'NUTRICIONISTA' | 'FARMACEUTICO'
  | 'FONOAUDIOLOGO' | 'TERAPEUTA_OCUPACIONAL' | 'EDUCADOR_FISICO' | 'OUTRO';

export interface Config {
  versao: string;
  data: string;
  /** Família CBO (4 primeiros caracteres) ou código completo (6) → categoria. Ausente = OUTRO. */
  cbo: Record<string, Categoria>;
  /** Código do tipo de equipe no CNES → sigla. Só as siglas de `equipesAps` são avaliadas. */
  tiposEquipe: Record<string, string>;
  equipesAps: string[];
  /** Prefixo do código do vínculo (mais longo vence) → tipo de vínculo. */
  vinculos: Record<string, string>;
  regional: { cnes: string; unidade: string; regional: string; sigla: string; tipo?: string }[];
  /** Recorte da "rede principal". */
  rede: { municipio: string; natureza: string; exigeAtendeSus: boolean; gestao: string };
}

export const CONFIG_PADRAO: Config = {
  versao: '1',
  data: '2026-12-07',
  cbo: {
    // Médicos: famílias 2251, 2252, 2253 e 2231 (códigos antigos, ex.: 2231F9 médico residente).
    '2251': 'MEDICO', '2252': 'MEDICO', '2253': 'MEDICO', '2231': 'MEDICO',
    '2235': 'ENFERMEIRO', '2232': 'DENTISTA', '3222': 'TEC_AUX_ENFERMAGEM', '3224': 'AUX_TEC_SB',
    '5151': 'ACS', '2515': 'PSICOLOGO', '2516': 'ASSISTENTE_SOCIAL', '2236': 'FISIOTERAPEUTA',
    '2237': 'NUTRICIONISTA', '2234': 'FARMACEUTICO', '2238': 'FONOAUDIOLOGO',
    '2239': 'TERAPEUTA_OCUPACIONAL', '2241': 'EDUCADOR_FISICO',
    // 2233 (médico veterinário) fica fora de propósito: OUTRO, já revisado.
    '2233': 'OUTRO',
  },
  tiposEquipe: {
    '70': 'ESF', '71': 'ESB', '72': 'EMULTI', '73': 'ECR', '74': 'EAPP', '75': 'EMAESM', '76': 'EAP',
    '22': 'EMAD', '46': 'EMAD', '23': 'EMAP', '77': 'EMAP-R', '47': 'ECD', '08': 'EMSI',
  },
  equipesAps: ['ESF', 'ESB', 'EMULTI', 'ECR', 'EAPP', 'EMAESM', 'EAP'],
  // Reproduz o resultado efetivo da v28 (incluindo suas regras padrão).
  // Itens marcados com "DECIDIR" aguardam definição da GTIR.
  vinculos: {
    '0101': 'SERVIDOR',            // estatutário
    '0102': 'SERVIDOR',            // empregado público celetista
    '010301': 'RPA',               // temporário público — decidido pela GTIR em 07/12/2026
    '010302': 'CONTRATO',          // temporário privado
    '0104': 'COMISSIONADO',
    '010500': AC,                  // DECIDIR: celetista (v28 não classificava)
    '0209': 'RPA', '0210': 'RPA',  // autônomo PJ / PF
    '0501': 'RESIDENTE', '0601': 'ESTAGIO', '0701': 'BOLSISTA',
    '0801': 'INTERMEDIADO', '0802': 'CONTRATO', '0803': 'COMISSIONADO', '0804': 'INTERMEDIADO',
    '0805': 'RPA',                 // intermediado autônomo PF/PJ — decidido pela GTIR em 07/12/2026
    '0806': 'INTERMEDIADO', '0807': 'INTERMEDIADO',
    '09': AC,                      // DECIDIR: informal / voluntário
    '10': AC,                      // DECIDIR: servidor cedido à iniciativa privada
  },
  regional: REGIONAL_PADRAO.map(([cnes, unidade, regional, sigla]) => ({ cnes, unidade, regional, sigla })),
  rede: { municipio: 'NITEROI', natureza: 'PÚBLICO', exigeAtendeSus: true, gestao: 'MUNICIPAL' },
};
