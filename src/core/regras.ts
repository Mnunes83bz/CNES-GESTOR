// Regras de classificação criadas pela GTIR na tela Diagnóstico.
// Funções puras: validar, aplicar sobre a configuração padrão e levantar as pendências.
import { AC, type Categoria, type Config } from '../config/padrao';
import { codigoInicial, norm } from './normalizar';
import type { Linha } from './processar';

export type TipoRegra = 'vinculo' | 'cbo' | 'equipe';

export interface Regra {
  tipo: TipoRegra;
  /** Vínculo: prefixo de 2 a 6 dígitos. CBO: família (4) ou código completo (6). Equipe: código do tipo. */
  codigo: string;
  /** Tipo de vínculo, categoria ou sigla da equipe. */
  valor: string;
  /** Justificativa: quem decidiu e por quê. Vai junto nas exportações. */
  nota: string;
  criadaEm: string;
}

export const NOME_TIPO_REGRA: Record<TipoRegra, string> = { vinculo: 'Vínculo', cbo: 'CBO', equipe: 'Tipo de equipe' };

export const TIPOS_VINCULO = ['SERVIDOR', 'RPA', 'CONTRATO', 'COMISSIONADO', 'INTERMEDIADO', 'RESIDENTE', 'ESTAGIO', 'BOLSISTA'];

export const CATEGORIAS: [Categoria, string][] = [
  ['MEDICO', 'Médico'], ['ENFERMEIRO', 'Enfermeiro'], ['TEC_AUX_ENFERMAGEM', 'Técnico/auxiliar de enfermagem'],
  ['DENTISTA', 'Cirurgião-dentista'], ['AUX_TEC_SB', 'Auxiliar/técnico de saúde bucal'], ['ACS', 'Agente comunitário de saúde'],
  ['PSICOLOGO', 'Psicólogo'], ['ASSISTENTE_SOCIAL', 'Assistente social'], ['FISIOTERAPEUTA', 'Fisioterapeuta'],
  ['NUTRICIONISTA', 'Nutricionista'], ['FARMACEUTICO', 'Farmacêutico'], ['FONOAUDIOLOGO', 'Fonoaudiólogo'],
  ['TERAPEUTA_OCUPACIONAL', 'Terapeuta ocupacional'], ['EDUCADOR_FISICO', 'Profissional de educação física'],
  ['OUTRO', 'Outros (revisado: fica fora das categorias)'],
];

/** Limpa e valida uma regra. Devolve a regra pronta ou uma mensagem de erro. */
export function limparRegra(r: Partial<Regra>): Regra | string {
  const tipo = r.tipo;
  if (tipo !== 'vinculo' && tipo !== 'cbo' && tipo !== 'equipe') return 'Tipo de regra inválido.';
  let codigo = String(r.codigo ?? '').trim().toUpperCase();
  const valor = String(r.valor ?? '').trim().toUpperCase();
  const nota = String(r.nota ?? '').trim();
  if (tipo === 'vinculo') {
    if (!/^\d{2,6}$/.test(codigo)) return 'O código do vínculo deve ter de 2 a 6 dígitos (ex.: 010500, ou 09 para todos os 09xxxx).';
    if (!valor || valor === AC) return 'Escolha o tipo de vínculo.';
  } else if (tipo === 'cbo') {
    if (!/^\d{4}([0-9A-Z]{2})?$/.test(codigo)) return 'O CBO deve ter 4 dígitos (família) ou 6 caracteres (código completo).';
    if (!CATEGORIAS.some(([c]) => c === valor)) return 'Escolha uma categoria da lista.';
  } else {
    if (!/^\d{1,3}$/.test(codigo)) return 'O código do tipo de equipe deve ter até 3 dígitos (ex.: 76).';
    codigo = codigo.padStart(2, '0');
    if (!/^[A-Z0-9][A-Z0-9 -]{0,19}$/.test(valor) || valor === AC) return 'Informe a sigla da equipe (até 20 letras ou números).';
  }
  if (nota.length < 3) return 'Escreva a justificativa: quem decidiu e por quê.';
  return { tipo, codigo, valor, nota: nota.slice(0, 300), criadaEm: r.criadaEm || new Date().toISOString() };
}

const chaveRegra = (r: Pick<Regra, 'tipo' | 'codigo'>) => `${r.tipo}|${r.codigo}`;

/** Inclui ou troca a regra do mesmo tipo e código. */
export function gravarRegra(regras: Regra[], nova: Regra): Regra[] {
  const k = chaveRegra(nova);
  return regras.some((r) => chaveRegra(r) === k) ? regras.map((r) => (chaveRegra(r) === k ? nova : r)) : [...regras, nova];
}

/** Configuração efetiva: a padrão com as regras da GTIR por cima. Uma regra vence a entrada padrão de mesmo código. */
export function aplicarRegras(base: Config, regras: Regra[]): Config {
  if (!regras.length) return base;
  const cfg: Config = { ...base, cbo: { ...base.cbo }, vinculos: { ...base.vinculos }, tiposEquipe: { ...base.tiposEquipe } };
  for (const r of regras) {
    if (r.tipo === 'vinculo') cfg.vinculos[r.codigo] = r.valor;
    else if (r.tipo === 'cbo') cfg.cbo[r.codigo] = r.valor as Categoria;
    else cfg.tiposEquipe[r.codigo] = r.valor;
  }
  cfg.versao = `${base.versao}+${regras.length}`;
  return cfg;
}

/** Lê o arquivo de regras exportado. Ignora entradas inválidas e conta quantas. */
export function importarRegras(json: unknown): { regras: Regra[]; ignoradas: number } {
  const lista = Array.isArray(json) ? json : (json as { regras?: unknown })?.regras;
  if (!Array.isArray(lista)) throw new Error('O arquivo não tem uma lista de regras do CNES Gestor.');
  let regras: Regra[] = [];
  let ignoradas = 0;
  for (const x of lista) {
    const r = limparRegra(x as Partial<Regra>);
    if (typeof r === 'string') ignoradas++;
    else regras = gravarRegra(regras, r);
  }
  return { regras, ignoradas };
}

/** A regra alcança esta linha? (mesmo critério usado na classificação) */
export function regraAlcanca(r: Regra, l: Linha): boolean {
  if (r.tipo === 'vinculo') return codigoInicial(l.vinRaw).startsWith(r.codigo);
  if (r.tipo === 'cbo') return r.codigo.length === 6 ? l.codCbo === r.codigo : l.codCbo.startsWith(r.codigo);
  return codigoEquipe(l.eqRaw) === r.codigo;
}

export function codigoEquipe(raw: string): string {
  const c = codigoInicial(raw);
  return c ? c.padStart(2, '0') : '';
}

// ---------- pendências ----------

export interface GrupoPendencia {
  tipo: TipoRegra;
  /** Código sugerido para a regra ('' quando o CNES não traz código: aí não dá para criar regra). */
  codigo: string;
  titulo: string;
  /** Textos como vêm no CNES (até 5), com a contagem. */
  textos: [string, number][];
  registros: number;
  registrosRecorte: number;
  profissionais: number;
  municipios: number;
  /** Municípios com mais registros (até 3). */
  principais: [string, number][];
}

export interface Diagnostico {
  vinculos: GrupoPendencia[];
  cbos: GrupoPendencia[];
  equipes: GrupoPendencia[];
}

/** Uma família de CBO conta como revisada quando a configuração (padrão ou regra) diz algo sobre ela. */
export const cboRevisado = (codCbo: string, cfg: Config) => cfg.cbo[codCbo] !== undefined || cfg.cbo[codCbo.slice(0, 4)] !== undefined;

/**
 * Levanta o que está sem classificação na base (todas as linhas da competência),
 * marcando quanto disso cai no recorte atual.
 */
export function diagnostico(base: Linha[], noRecorte: (l: Linha) => boolean, cfg: Config): Diagnostico {
  type Acc = { g: GrupoPendencia; textos: Map<string, number>; cns: Set<string>; mun: Map<string, number> };
  const mapas: Record<TipoRegra, Map<string, Acc>> = { vinculo: new Map(), cbo: new Map(), equipe: new Map() };
  const somar = (tipo: TipoRegra, codigo: string, titulo: string, texto: string, l: Linha) => {
    const m = mapas[tipo];
    const k = codigo || 'texto:' + norm(texto);
    let a = m.get(k);
    if (!a) {
      a = { g: { tipo, codigo, titulo, textos: [], registros: 0, registrosRecorte: 0, profissionais: 0, municipios: 0, principais: [] }, textos: new Map(), cns: new Set(), mun: new Map() };
      m.set(k, a);
    }
    a.g.registros++;
    if (noRecorte(l)) a.g.registrosRecorte++;
    a.textos.set(texto, (a.textos.get(texto) ?? 0) + 1);
    if (l.cns) a.cns.add(l.cns);
    a.mun.set(l.municipio, (a.mun.get(l.municipio) ?? 0) + 1);
  };
  for (const l of base) {
    if (l.vin === AC) {
      const c = codigoInicial(l.vinRaw);
      somar('vinculo', c, c ? `Vínculo ${c}` : 'Vínculo sem código', l.vinRaw || '(vazio)', l);
    }
    if (l.cat === 'OUTRO' && l.codCbo && !cboRevisado(l.codCbo, cfg)) {
      somar('cbo', l.codCbo.slice(0, 4), `Família CBO ${l.codCbo.slice(0, 4)}`, `${l.codCbo} ${l.descCbo}`.trim(), l);
    }
    if (l.eq === AC) {
      const c = codigoEquipe(l.eqRaw);
      somar('equipe', c, c ? `Tipo de equipe ${c}` : 'Tipo de equipe sem código', l.eqRaw || l.equipe || '(vazio)', l);
    }
  }
  const fechar = (m: Map<string, Acc>) => [...m.values()].map((a) => ({
    ...a.g,
    textos: [...a.textos].sort((x, y) => y[1] - x[1]).slice(0, 5),
    profissionais: a.cns.size,
    municipios: a.mun.size,
    principais: [...a.mun].sort((x, y) => y[1] - x[1]).slice(0, 3),
  })).sort((x, y) => y.registrosRecorte - x.registrosRecorte || y.registros - x.registros);
  return { vinculos: fechar(mapas.vinculo), cbos: fechar(mapas.cbo), equipes: fechar(mapas.equipe) };
}

/** Linhas que formam um grupo de pendência (para o detalhe). */
export function linhasDoGrupo(base: Linha[], g: Pick<GrupoPendencia, 'tipo' | 'codigo'>, cfg: Config): Linha[] {
  if (g.tipo === 'vinculo') return base.filter((l) => l.vin === AC && codigoInicial(l.vinRaw) === g.codigo);
  if (g.tipo === 'cbo') return base.filter((l) => l.cat === 'OUTRO' && l.codCbo.slice(0, 4) === g.codigo && !cboRevisado(l.codCbo, cfg));
  return base.filter((l) => l.eq === AC && codigoEquipe(l.eqRaw) === g.codigo);
}

// ---------- impacto de uma mudança ----------

export interface Impacto {
  registros: number;
  registrosRecorte: number;
  profissionais: number;
  equipes: number;
  equipesRecorte: number;
  /** "antes → depois" com a contagem de registros, do maior para o menor. */
  mudancas: [string, number][];
  /** Situação de equipe "antes → depois" com a contagem de equipes. */
  situacoes: [string, number][];
}

/** Compara duas classificações da mesma base (mesma ordem de linhas). */
export function compararClassificacao(antes: Linha[], depois: Linha[], noRecorte: (l: Linha) => boolean): Impacto {
  const mud = new Map<string, number>();
  const sit = new Map<string, string>();
  const eqRecorte = new Set<string>();
  const cns = new Set<string>();
  let registros = 0, registrosRecorte = 0;
  for (let i = 0; i < antes.length; i++) {
    const a = antes[i], d = depois[i];
    const difs: string[] = [];
    if (a.vin !== d.vin) difs.push(`Vínculo: ${a.vin} → ${d.vin}`);
    if (a.cat !== d.cat) difs.push(`Categoria: ${a.cat} → ${d.cat}`);
    if (a.eq !== d.eq) difs.push(`Tipo de equipe: ${a.eq} → ${d.eq}`);
    if (difs.length) {
      registros++;
      if (noRecorte(a)) registrosRecorte++;
      if (a.cns) cns.add(a.cns);
      for (const t of difs) mud.set(t, (mud.get(t) ?? 0) + 1);
    }
    if (a.chaveEquipe && a.cheq !== d.cheq && !sit.has(a.chaveEquipe)) {
      sit.set(a.chaveEquipe, `${a.cheq} → ${d.cheq}`);
      if (noRecorte(a)) eqRecorte.add(a.chaveEquipe);
    }
  }
  const contSit = new Map<string, number>();
  for (const t of sit.values()) contSit.set(t, (contSit.get(t) ?? 0) + 1);
  return {
    registros, registrosRecorte, profissionais: cns.size, equipes: sit.size, equipesRecorte: eqRecorte.size,
    mudancas: [...mud].sort((x, y) => y[1] - x[1]),
    situacoes: [...contSit].sort((x, y) => y[1] - x[1]),
  };
}
