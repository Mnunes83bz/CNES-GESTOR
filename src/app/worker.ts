// Roda fora da tela: lê os arquivos, classifica e responde às consultas das telas.
// A tela nunca recebe as 97 mil linhas; recebe só os números de que precisa.
import Papa from 'papaparse';
import { CONFIG_PADRAO, type Config } from '../config/padrao';
import { importarRegional } from '../core/regional';
import { aquecer, CAMPOS, combinar, cruzar, listaNominal, medidasDe, detalhar, filtrar, MEDIDAS, ordemValor, ROTULO_CAMPO, usaPessoais, valorCampo, type CampoId, type Definicao } from '../core/relatorio';
import { filtrarEquipes, filtrarProfissionais, filtrarUnidades, LIMITE_APS, listaUnidades, type FiltroUnidades, LIMITE_TOTAL, linhasDoEscopo as linhasDoEscopoBase, listaEquipes, listaProfissionais, ORDEM_CATEGORIAS, painel, type Escopo, type FiltroEquipes, type FiltroProfissionais } from '../core/agregar';
import { codigoInicial, competencia, competenciaDoNome, competenciaExibicao, norm } from '../core/normalizar';
import { definirLogo, gerarXlsx } from '../exportar/xlsx';
import { naRede, processar, type Linha } from '../core/processar';
import { csvEnxuto } from '../core/enxugar';
import { apagarTudo, compactar, definirCredencial, descompactar, listarGuardados, ONDE_GUARDA, sincronizar, type ExtratoGuardado } from './guardar';
import { abasComparacao, abasEvolucao, compararCompetencias, serieEvolucao, type FiltroEvolucao } from '../core/evolucao';
import { limparPadroes, redistribuir, ROTULO_REFERENCIA, type Referencia } from '../core/redistribuicao';
import { aplicarRegras, cboRevisado, codigoEquipe, compararClassificacao, diagnostico, importarRegras, linhasDoGrupo, NOME_TIPO_REGRA, regraAlcanca, type GrupoPendencia, type Regra } from '../core/regras';

let cfg: Config = CONFIG_PADRAO;
let regional: Config['regional'] = CONFIG_PADRAO.regional;
let regras: Regra[] = [];
let rede: Config['rede'] = CONFIG_PADRAO.rede;
const montarCfg = (rs: Regra[]) => aplicarRegras({ ...CONFIG_PADRAO, regional, rede }, rs);
let cabBase: string[] = [];
let nomesArquivos: string[] = [];
let todasBase: string[][] = [];
let linhas: Linha[] = [];
/** Município escolhido no alto da tela (vazio = todos). Não vale no modo Rede, que já é um município só. */
let municipio = '';
const comMunicipio = (escopo: Escopo) => !!municipio && escopo !== 'rede';
function linhasDoEscopo(ls: Linha[], escopo: Escopo, comp: string, c: Config): Linha[] {
  const r = linhasDoEscopoBase(ls, escopo, comp, c);
  return comMunicipio(escopo) ? r.filter((l) => l.municipio === municipio) : r;
}

const post = (m: unknown) => (self as unknown as Worker).postMessage(m);
const passo = (etapa: string, feito: number, total: number) => post({ tipo: 'progresso', etapa, feito, total });

const GRUPOS: [string, string[]][] = [
  ['CNES, unidade e município', ['cnes', 'nome', 'municipio']],
  ['CNS e nome do profissional', ['cns', 'prof']],
  ['CBO do profissional', ['cbo']],
  ['Equipe e INE', ['tipoEquipe', 'equipeNome', 'ine']],
  ['Carga horária', ['chHosp', 'chAmb', 'chOut']],
  ['Natureza jurídica', ['natJur']],
  ['Atende SUS', ['atendeSus']],
  ['Gestão', ['gestao']],
];

async function lerCsv(bytes: Uint8Array, onLinhas: (n: number) => void): Promise<string[][]> {
  // Sempre UTF-8 (com ou sem BOM): o extrato do Elasticnes vem assim.
  // A v28 lia como Latin-1 e estragava os acentos.
  let texto = new TextDecoder('utf-8').decode(bytes);
  if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1);
  const out: string[][] = [];
  await new Promise<void>((ok, erro) => {
    Papa.parse<string[]>(texto, {
      skipEmptyLines: true,
      step: (r) => { out.push(r.data); if (out.length % 10000 === 0) onLinhas(out.length); },
      complete: () => ok(),
      error: (e: Error) => erro(e),
    });
  });
  return out;
}

interface Fonte { nome: string; caminho: string; tamanho: number; bytes: () => Promise<Uint8Array>; guardado?: ExtratoGuardado }
interface Lido { id: string; nome: string; caminho: string; guardado?: ExtratoGuardado; bruto?: Uint8Array; cab: string[]; linhas: string[][]; competencias: string[]; semCompetencia: number; competenciaNome: string }
/** Arquivos que formam a base atual. Uma importação nova se soma a eles. */
let guardados: Lido[] = [];

async function carregar(arquivos: Fonte[], substituir = false, restaurado = false) {
  const t0 = performance.now();
  const totalBytes = arquivos.reduce((s, a) => s + a.tamanho, 0);
  const novos: Lido[] = [];
  let bytesAntes = 0;
  for (const a of arquivos) {
    const bruto = await a.bytes();
    const aoa = await lerCsv(bruto, (n) => passo('leitura', bytesAntes + Math.min(a.tamanho, (n / 100000) * a.tamanho), totalBytes));
    bytesAntes += a.tamanho;
    passo('leitura', bytesAntes, totalBytes);
    const cab = aoa[0] ?? [], ls = aoa.slice(1);
    // Competência de dentro do arquivo (dt_comp), que é a que vale; a do nome da pasta só confere.
    const h = cab.map(norm);
    const iComp = h.indexOf('dt_comp'), iAno = h.indexOf('dt_ano');
    const comps = new Map<string, number>();
    for (const r of ls) { const c = competencia(iComp >= 0 ? r[iComp] : '', iAno >= 0 ? r[iAno] : ''); comps.set(c, (comps.get(c) ?? 0) + 1); }
    const caminho = a.caminho;
    const competencias = [...comps.keys()].filter(Boolean).sort();
    novos.push({ id: `${caminho}|${competencias.join(',')}`, nome: a.nome, caminho, guardado: a.guardado, bruto: a.guardado ? undefined : bruto, cab, linhas: ls, competencias, semCompetencia: comps.get('') ?? 0, competenciaNome: competenciaDoNome(caminho) });
  }
  const tLeitura = performance.now() - t0;

  // A importação se soma à base. Uma competência que já estava na base é trocada pela do arquivo novo.
  const compsNovas = new Set(novos.flatMap((f) => f.competencias));
  const anteriores = substituir ? [] : guardados;
  const trocados = anteriores.filter((f) => f.competencias.some((c) => compsNovas.has(c)));
  const mantidos = anteriores.filter((f) => !trocados.includes(f));
  const substituidas = [...new Set(trocados.flatMap((f) => f.competencias).filter((c) => compsNovas.has(c)))].sort();
  // Competências de um arquivo trocado que não vieram no arquivo novo saem junto: avisar.
  const perdidas = [...new Set(trocados.flatMap((f) => f.competencias).filter((c) => !compsNovas.has(c)))].sort();
  guardados = [...mantidos, ...novos];
  montarBase(novos, { substituidas, perdidas, restaurado, t0, tLeitura });
  if (!restaurado) await guardarBase(novos);
}

/** Tira um arquivo só da base: refaz a base com os outros (já lidos, sem ler de novo) e apaga a cópia guardada dele. */
async function excluirArquivo(id: string) {
  const sai = guardados.find((f) => f.id === id);
  if (!sai) { post({ tipo: 'erro', mensagem: 'esse arquivo já não está na base. Atualize a página.' }); return; }
  const ficam = guardados.filter((f) => f !== sai);
  // Apaga primeiro a cópia guardada: se o servidor recusar, a base da tela continua como estava.
  try { await sincronizar([], new Set(ficam.map((f) => f.id))); } catch (err) {
    post({ tipo: 'erro', mensagem: `o arquivo não foi excluído (${err instanceof Error ? err.message : String(err)})` }); return;
  }
  if (!ficam.length) { guardados = []; cabBase = []; todasBase = []; linhas = []; nomesArquivos = []; post({ tipo: 'limpo' }); return; }
  guardados = ficam;
  const t0 = performance.now();
  montarBase([], { substituidas: [], perdidas: [], restaurado: false, t0, tLeitura: 0, excluido: { caminho: sai.caminho, competencias: sai.competencias } });
  post({ tipo: 'guardado', ...(await resumoGuardado()), ms: 0 });
}

/** Junta os arquivos da base atual (guardados), tira duplicatas, classifica e avisa a tela. */
function montarBase(novos: Lido[], o: { substituidas: string[]; perdidas: string[]; restaurado: boolean; t0: number; tLeitura: number; excluido?: { caminho: string; competencias: string[] } }) {
  const { substituidas, perdidas, restaurado, t0, tLeitura } = o;

  // União das colunas por nome normalizado e marcação de duplicatas por arquivo.
  passo('deduplicação', 0, 1);
  const cab: string[] = [];
  const pos = new Map<string, number>();
  for (const f of guardados) for (const h of f.cab) { const k = norm(h); if (k && !pos.has(k)) { pos.set(k, cab.length); cab.push(h); } }
  const vistas = new Set<string>();
  const todas: string[][] = [];
  const resumoArquivos = guardados.map((f) => {
    const mapa = f.cab.map((h) => pos.get(norm(h)));
    let dup = 0;
    for (const r of f.linhas) {
      const nova = new Array<string>(cab.length).fill('');
      mapa.forEach((d, o) => { if (d !== undefined) nova[d] = r[o] ?? ''; });
      const k = nova.join('\u0001');
      if (vistas.has(k)) { dup++; continue; }
      vistas.add(k); todas.push(nova);
    }
    return { id: f.id, nome: f.nome, caminho: f.caminho, linhas: f.linhas.length, duplicadas: dup, competencias: f.competencias, semCompetencia: f.semCompetencia, competenciaNome: f.competenciaNome, novo: !restaurado && novos.includes(f) };
  });
  // Mesma competência em dois arquivos diferentes (ex.: o mesmo mês baixado em dias diferentes):
  // as linhas que mudaram entre um download e outro seriam contadas duas vezes.
  const porComp = new Map<string, string[]>();
  for (const a of resumoArquivos) if (a.duplicadas < a.linhas) for (const c of a.competencias) porComp.set(c, [...(porComp.get(c) ?? []), a.caminho]);
  const repetidas = [...porComp].filter(([, fs]) => fs.length > 1).map(([c, fs]) => ({ comp: c, arquivos: fs }));
  passo('deduplicação', 1, 1);

  passo('classificação', 0, 1);
  const t1 = performance.now();
  cabBase = cab; todasBase = todas; nomesArquivos = guardados.map((f) => f.caminho);
  const r = processar(cab, todas, cfg);
  linhas = r.linhas;
  const tClass = performance.now() - t1;
  passo('classificação', 1, 1);

  passo('indicadores', 0, 1);
  const faltando = new Set(r.colunasFaltando);
  const colunas = GRUPOS.map(([rotulo, ks]) => ({ rotulo, ok: ks.every((k) => !faltando.has(k)) }));
  const comCbo = linhas.filter((l) => l.codCbo).length;
  const competencias = [...new Set(linhas.map((l) => l.comp).filter(Boolean))].sort().reverse();
  post({
    tipo: 'pronto',
    arquivos: resumoArquivos,
    repetidas,
    substituidas,
    perdidas,
    total: linhas.length,
    municipios: new Set(linhas.map((l) => l.municipio)).size,
    listaMunicipios: [...new Set(linhas.map((l) => l.municipio).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    colunas,
    cboReconhecido: linhas.length ? comCbo / linhas.length : 0,
    competencias,
    config: { versao: cfg.versao, data: cfg.data, unidades: cfg.regional.length, regrasVinculo: Object.keys(cfg.vinculos).length },
    restaurado,
    excluido: o.excluido,
    tempos: { leitura: Math.round(tLeitura), classificacao: Math.round(tClass), total: Math.round(performance.now() - t0) },
  });
  aquecer(linhas); // depois de avisar a tela: o usuário já vê o resultado enquanto isso roda
}

/** Guarda no navegador os arquivos da base atual, para ela voltar ao reabrir a página. */
async function guardarBase(novos: Lido[]) {
  try {
    post({ tipo: 'guardando' });
    const t = performance.now();
    const gravar: ExtratoGuardado[] = [];
    for (const f of novos) {
      if (!f.bruto) continue;
      // Guarda o extrato enxuto (só as colunas usadas): um recorte grande do Elasticnes cabe no servidor.
      const enxuto = csvEnxuto(f.cab, f.linhas);
      f.guardado = { id: f.id, nome: f.nome, caminho: f.caminho, competencias: f.competencias, bytes: compactar(enxuto), tamanhoOriginal: enxuto.length, importadoEm: new Date().toISOString() };
      gravar.push(f.guardado);
      f.bruto = undefined;
    }
    await sincronizar(gravar, new Set(guardados.map((f) => f.id)));
    post({ tipo: 'guardado', ...(await resumoGuardado()), ms: Math.round(performance.now() - t) });
  } catch (e) {
    post({ tipo: 'guardado', erro: e instanceof Error ? e.message : String(e) });
  }
}
async function resumoGuardado() {
  const gs = await listarGuardados();
  return { arquivos: gs.length, bytes: gs.reduce((s, g) => s + g.bytes.length, 0), competencias: [...new Set(gs.flatMap((g) => g.competencias))].sort().reverse() };
}

const NOMES_ESCOPO: Record<string, string> = { rede: 'Rede FMS Niterói', alvo_estadual: 'Vínculos estaduais dos profissionais da rede', estadual: 'Toda a base estadual' };
/** Nome do recorte para títulos e exportações, já com o município quando há um escolhido. */
const nomeEscopo = (e: Escopo) => (NOMES_ESCOPO[e] ?? e) + (comMunicipio(e) ? ` · município ${municipio}` : '');
const ROTULO_CAT = Object.fromEntries(ORDEM_CATEGORIAS);
const membrosDe = (ls: Linha[], chave: string) => ls.filter((l) => l.chaveEquipe === chave)
  .sort((a, b) => ORDEM_CATEGORIAS.findIndex(([c]) => c === a.cat) - ORDEM_CATEGORIAS.findIndex(([c]) => c === b.cat) || a.prof.localeCompare(b.prof, 'pt-BR'));

function exportarEquipes(escopo: Escopo, comp: string, f: FiltroEquipes) {
  const ls = linhasDoEscopo(linhas, escopo, comp, cfg);
  const es = filtrarEquipes(listaEquipes(ls), f);
  const chaves = new Set(es.map((e) => e.chave));
  const filtros = [f.tipoUnidade && `tipo de unidade ${f.tipoUnidade}`, f.sigla && `tipo de equipe ${f.sigla}`, f.situacao && `situação ${f.situacao === 'CLASSIFICADA' ? 'classificadas' : f.situacao}`, f.busca && `busca "${f.busca}"`].filter(Boolean);
  const contexto = `${nomeEscopo(escopo)} · competência ${competenciaExibicao(comp)} · ${es.length} equipes${filtros.length ? ' · filtros: ' + filtros.join(', ') : ''}`;
  const cats = ORDEM_CATEGORIAS.filter(([c]) => es.some((e) => e.porCategoria[c]));
  const membros = ls.filter((l) => chaves.has(l.chaveEquipe)).sort((a, b) => a.municipio.localeCompare(b.municipio) || a.equipe.localeCompare(b.equipe) || a.prof.localeCompare(b.prof));
  const bytes = gerarXlsx([
    {
      nome: 'Equipes', titulo: 'Composição das equipes', contexto,
      cabecalho: ['Competência', 'Município', 'CNES', 'Unidade', 'Tipo de unidade', 'Equipe', 'INE', 'Tipo de equipe', 'Situação', 'O que falta', 'Membros', 'Carga horária total (h)', ...cats.map(([, r]) => r)],
      linhas: es.map((e) => [competenciaExibicao(e.comp), e.municipio, e.cnes, e.unidade, e.tipoUnidade, e.equipe, e.ine, e.sigla, e.situacao, e.motivo, e.membros, e.ch, ...cats.map(([c]) => e.porCategoria[c] ?? 0)]),
    },
    {
      nome: 'Profissionais', titulo: 'Profissionais das equipes', contexto,
      cabecalho: ['Competência', 'Município', 'Unidade', 'Equipe', 'INE', 'Tipo de equipe', 'Profissional', 'CNS', 'Categoria', 'CBO', 'Descrição do CBO', 'Vínculo (CNES)', 'Vínculo classificado', 'Carga horária (h)'],
      linhas: membros.map((l) => [competenciaExibicao(l.comp), l.municipio, l.sigla !== 'À CLASSIFICAR' ? l.sigla : l.nome, l.equipe, l.ine, l.eq, l.prof, l.cns, ROTULO_CAT[l.cat] ?? l.cat, l.codCbo, l.descCbo, l.vinRaw, l.vin, l.ch]),
    },
  ]);
  return { bytes, nome: `equipes_${norm(nomeEscopo(escopo)).replace(/[^a-z0-9]+/g, '-')}_${comp}.xlsx` };
}

function profissionaisDo(escopo: Escopo, comp: string) {
  const daComp = comp ? linhas.filter((l) => l.comp === comp) : linhas;
  return listaProfissionais(linhasDoEscopo(linhas, escopo, comp, cfg), daComp);
}
const vinculosDe = (cns: string, comp: string) => linhas.filter((l) => l.cns === cns && (!comp || l.comp === comp))
  .sort((a, b) => a.municipio.localeCompare(b.municipio) || a.nome.localeCompare(b.nome) || a.equipe.localeCompare(b.equipe));

function exportarProfissionais(escopo: Escopo, comp: string, f: FiltroProfissionais) {
  const ps = filtrarProfissionais(profissionaisDo(escopo, comp), f);
  const filtros = [f.alerta === 'multiplo' && 'vínculos múltiplos', f.alerta === 'excesso' && 'possível excesso de carga', f.categoria && `categoria ${f.categoria}`, f.vinculo && `vínculo ${f.vinculo}`, f.busca && `busca "${f.busca}"`].filter(Boolean);
  const contexto = `${nomeEscopo(escopo)} · competência ${competenciaExibicao(comp)} · ${ps.length} profissionais${filtros.length ? ' · filtros: ' + filtros.join(', ') : ''} · alertas: APS acima de ${LIMITE_APS}h, total no estado acima de ${LIMITE_TOTAL}h`;
  const cnsSet = new Set(ps.map((p) => p.cns));
  const vs = linhas.filter((l) => cnsSet.has(l.cns) && (!comp || l.comp === comp)).sort((a, b) => a.prof.localeCompare(b.prof) || a.municipio.localeCompare(b.municipio));
  const sim = (b: boolean) => (b ? 'Sim' : '');
  const bytes = gerarXlsx([
    {
      nome: 'Profissionais', titulo: 'Profissionais: vínculos e carga horária', contexto,
      cabecalho: ['Profissional', 'CNS', 'Categorias', 'Tipos de vínculo', 'Vínculos no recorte', 'Unidades no recorte', 'Equipes no recorte', 'Carga no recorte (h)', 'Carga na APS (h)', 'Carga no estado (h)', 'Unidades no estado', 'Vínculos múltiplos', `APS acima de ${LIMITE_APS}h`, `Estado acima de ${LIMITE_TOTAL}h`],
      linhas: ps.map((p) => [p.nome, p.cns, p.categorias, p.tiposVinculo, p.vinculos, p.unidades, p.equipes, p.ch, p.chAps, p.chEstado, p.unidadesEstado, sim(p.multiplo), sim(p.excessoAps), sim(p.excessoTotal)]),
    },
    {
      nome: 'Vínculos no estado', titulo: 'Todos os vínculos desses profissionais no estado', contexto,
      cabecalho: ['Profissional', 'CNS', 'Município', 'CNES', 'Unidade', 'Natureza', 'CBO', 'Descrição do CBO', 'Vínculo (CNES)', 'Vínculo classificado', 'Equipe', 'INE', 'Tipo de equipe', 'Carga horária (h)'],
      linhas: vs.map((l) => [l.prof, l.cns, l.municipio, l.cnes, l.sigla !== 'À CLASSIFICAR' ? l.sigla : l.nome, l.nj, l.codCbo, l.descCbo, l.vinRaw, l.vin, l.equipe, l.ine, l.eq === 'SEM EQUIPE' ? '' : l.eq, l.ch]),
    },
  ]);
  return { bytes, nome: `profissionais_${norm(nomeEscopo(escopo)).replace(/[^a-z0-9]+/g, '-')}_${comp}.xlsx` };
}

function exportarUnidades(escopo: Escopo, comp: string, f: FiltroUnidades) {
  const us = filtrarUnidades(listaUnidades(linhasDoEscopo(linhas, escopo, comp, cfg)), f);
  const filtros = [f.alerta === 'fora' && 'fora da Regional_TAB', f.alerta === 'tipo' && 'tipo à classificar', f.alerta === 'baixa' && 'classificadas só pelo nome', f.regional && `regional ${f.regional}`, f.tipo && `tipo ${f.tipo}`, f.busca && `busca "${f.busca}"`].filter(Boolean);
  const bytes = gerarXlsx([{
    nome: 'Unidades', titulo: 'Unidades: tipo, equipes e profissionais',
    contexto: `${nomeEscopo(escopo)} · competência ${competenciaExibicao(comp)} · ${us.length} unidades${filtros.length ? ' · filtros: ' + filtros.join(', ') : ''}`,
    cabecalho: ['Competência', 'Município', 'CNES', 'Nome fantasia', 'Sigla', 'Regional', 'Na Regional_TAB', 'Tipo de unidade', 'Fonte da classificação', 'Confiança', 'Motivo', 'Tipos de equipe', 'Equipes', 'Equipes à classificar', 'Profissionais', 'Carga horária total (h)'],
    linhas: us.map((u) => [competenciaExibicao(u.comp), u.municipio, u.cnes, u.nome, u.naTabela ? u.sigla : '', u.naTabela ? u.regional : '', u.naTabela ? 'Sim' : 'Não', u.tipo, u.fonte, u.confianca, u.motivo, u.siglasEquipe, u.equipes, u.equipesPendentes, u.profissionais, u.ch]),
  }]);
  return { bytes, nome: `unidades_${norm(nomeEscopo(escopo)).replace(/[^a-z0-9]+/g, '-')}_${comp}.xlsx` };
}

function reprocessar(origem: string) {
  if (!todasBase.length) return;
  const t = performance.now();
  linhas = processar(cabBase, todasBase, cfg).linhas;
  aquecer(linhas);
  post({ tipo: 'reprocessado', origem, ms: Math.round(performance.now() - t) });
}

// ---------- recorte da rede (Configurações) ----------
function contarRede(ls: Linha[], c: Config) {
  const r = ls.filter((l) => naRede(l, c));
  return { registros: r.length, profissionais: new Set(r.map((l) => l.cns).filter(Boolean)).size, unidades: new Set(r.map((l) => l.cnes)).size };
}
function simularRede(nova: Config['rede'], comp: string) {
  const ls = comp ? linhas.filter((l) => l.comp === comp) : linhas;
  const contar = (f: (l: Linha) => string) => { const m = new Map<string, number>(); for (const l of ls) { const v = f(l); if (v) m.set(v, (m.get(v) ?? 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
  return {
    antes: contarRede(ls, cfg), depois: contarRede(ls, { ...cfg, rede: nova }),
    municipios: contar((l) => l.municipio).slice(0, 200).map(([v]) => v),
    gestoes: contar((l) => String(l.gestao).trim().toUpperCase()).map(([v]) => v),
  };
}

/** Quantos registros da base usam cada código das tabelas de classificação, e como o código aparece no extrato. */
function usoTabelas() {
  const acc = { vinculo: new Map<string, Map<string, number>>(), cbo: new Map<string, Map<string, number>>(), equipe: new Map<string, Map<string, number>>() };
  const somar = (t: keyof typeof acc, k: string, ex: string) => { if (!k) return; let m = acc[t].get(k); if (!m) acc[t].set(k, (m = new Map())); m.set(ex, (m.get(ex) ?? 0) + 1); };
  const prefixos = Object.keys(cfg.vinculos).sort((a, b) => b.length - a.length);
  const cacheVin = new Map<string, string>();
  for (const l of linhas) {
    const cv = codigoInicial(l.vinRaw);
    let kv = cacheVin.get(cv);
    if (kv === undefined) { kv = prefixos.find((p) => cv.startsWith(p)) ?? ''; cacheVin.set(cv, kv); }
    somar('vinculo', kv, l.vinRaw);
    const kc = cfg.cbo[l.codCbo] ? l.codCbo : cfg.cbo[l.codCbo.slice(0, 4)] ? l.codCbo.slice(0, 4) : '';
    somar('cbo', kc, `${l.codCbo} ${l.descCbo}`.trim());
    const ke = codigoEquipe(l.eqRaw);
    if (cfg.tiposEquipe[ke]) somar('equipe', ke, l.eqRaw);
  }
  const fechar = (m: Map<string, Map<string, number>>) => Object.fromEntries([...m].map(([k, ex]) => {
    const ord = [...ex].sort((a, b) => b[1] - a[1]);
    return [k, { registros: ord.reduce((s, [, n]) => s + n, 0), exemplo: ord[0][0] + (ord.length > 1 ? ` (e mais ${ord.length - 1} ${ord.length > 2 ? 'variações' : 'variação'})` : '') }];
  }));
  return { vinculo: fechar(acc.vinculo), cbo: fechar(acc.cbo), equipe: fechar(acc.equipe) };
}

// ---------- diagnóstico ----------
const daComp = (comp: string) => (comp ? linhas.filter((l) => l.comp === comp) : linhas);
/** Pertence ao recorte escolhido? (o diagnóstico olha a base toda e marca o que cai no recorte) */
function recorte(escopo: Escopo, comp: string): (l: Linha) => boolean {
  const set = new Set(linhasDoEscopo(linhas, escopo, comp, cfg));
  return (l) => set.has(l);
}
function diagnosticoDe(escopo: Escopo, comp: string) {
  const base = daComp(comp);
  const noRec = recorte(escopo, comp);
  const d = diagnostico(base, noRec, cfg);
  const contagem = regras.map((r) => { let n = 0, nr = 0; for (const l of base) if (regraAlcanca(r, l)) { n++; if (noRec(l)) nr++; } return { registros: n, registrosRecorte: nr }; });
  const ls = linhasDoEscopo(linhas, escopo, comp, cfg);
  const p = painel(ls);
  const us = listaUnidades(ls);
  const outras = {
    equipesPendentes: p.equipesPendentes, motivos: p.motivosIncompletas.slice(0, 3),
    unidadesFora: filtrarUnidades(us, { alerta: 'fora' }).length, unidadesTipo: filtrarUnidades(us, { alerta: 'tipo' }).length,
  };
  return { ...d, alcance: contagem, registros: base.length, outras };
}
const resumoLinha = (l: Linha) => ({ municipio: l.municipio, unidade: l.sigla !== 'À CLASSIFICAR' ? l.sigla : l.nome, prof: l.prof, cns: l.cns, cbo: `${l.codCbo} ${l.descCbo}`.trim(), vinRaw: l.vinRaw, equipe: l.equipe, eqRaw: l.eqRaw, ch: l.ch, rede: naRede(l, cfg) });

function exportarPendencias(escopo: Escopo, comp: string) {
  const d = diagnosticoDe(escopo, comp);
  const contexto = `Base toda da competência ${competenciaExibicao(comp)} · coluna "No recorte" = ${nomeEscopo(escopo)} · ${regras.length} regra(s) da GTIR em uso`;
  const folha = (nome: string, titulo: string, gs: GrupoPendencia[]) => ({
    nome, titulo, contexto,
    cabecalho: ['Código', 'Como aparece no CNES', 'Registros', 'No recorte', 'Profissionais', 'Municípios', 'Municípios com mais registros'],
    linhas: gs.map((g) => [g.codigo || '(sem código)', g.textos.map(([t, n]) => `${t} (${n})`).join(' | '), g.registros, g.registrosRecorte, g.profissionais, g.municipios, g.principais.map(([m, n]) => `${m} (${n})`).join(', ')]),
  });
  const bytes = gerarXlsx([
    folha('Vínculos', 'Vínculos sem classificação', d.vinculos),
    folha('CBOs', 'Famílias de CBO ainda não revisadas (contadas como Outros)', d.cbos),
    folha('Tipos de equipe', 'Tipos de equipe não reconhecidos', d.equipes),
    { nome: 'Regras da GTIR', titulo: 'Regras de classificação em uso', contexto, cabecalho: ['Tipo', 'Código', 'Classificar como', 'Justificativa', 'Criada em', 'Registros alcançados', 'No recorte'],
      linhas: regras.map((r, i) => [NOME_TIPO_REGRA[r.tipo], r.codigo, r.valor, r.nota, new Date(r.criadaEm).toLocaleString('pt-BR'), d.alcance[i].registros, d.alcance[i].registrosRecorte]) },
  ]);
  return { bytes, nome: `diagnostico_${comp}.xlsx` };
}

// ---------- relatórios ----------
interface PedidoRel { def: Definicao; escopo: Escopo; comp: string; todas: boolean }
const usaTodasComps = (p: PedidoRel) => p.todas || p.def.linhas.includes('comp') || p.def.colunas.includes('comp') || !!p.def.filtros.comp?.length;
const baseRel = (p: PedidoRel) => linhasDoEscopo(linhas, p.escopo, usaTodasComps(p) ? '' : p.comp, cfg);
const redeDe = (l: Linha) => naRede(l, cfg);

/** Filtro por nome pode ter milhares de valores (e uma célula do Excel aceita até 32.767 caracteres). */
const MAX_VALORES_DESCRITOS = 50;
const descreverValores = (v: string[]) => (v.length > MAX_VALORES_DESCRITOS ? `${v.slice(0, MAX_VALORES_DESCRITOS).join(', ')} e mais ${v.length - MAX_VALORES_DESCRITOS}` : v.join(', '));
function descreverFiltros(def: Definicao) {
  return Object.entries(def.filtros).filter(([, v]) => v?.length).map(([c, v]) => `${ROTULO_CAMPO[c as CampoId]}: ${descreverValores(v as string[])}`).join(' · ');
}
function contexto(p: PedidoRel) {
  const comps = usaTodasComps(p) ? 'todas as competências importadas' : `competência ${competenciaExibicao(p.comp)}`;
  return [nomeEscopo(p.escopo), comps, descreverFiltros(p.def) && 'filtros: ' + descreverFiltros(p.def)].filter(Boolean).join(' · ');
}

/** Uma medida: o resultado como sempre. Várias: uma subcoluna por medida em cada coluna, e o total de cada uma. */
function cruzarTodas(p: PedidoRel): { r: ReturnType<typeof cruzar>; medidaCol: string[] | null; origemCol: number[] | null } {
  const ms = medidasDe(p.def);
  const base = baseRel(p);
  if (ms.length === 1) return { r: cruzar(base, p.def, redeDe), medidaCol: null, origemCol: null };
  const rs = ms.map((m) => cruzar(base, { ...p.def, medida: m }, redeDe));
  // Sem total entre competências para medidas que não se somam: aí o grupo Total sai.
  const comTotal = !p.def.colunas.includes('comp');
  const c = combinar(rs, ms, comTotal);
  return { r: c.r, medidaCol: c.medidaCol, origemCol: c.origemCol };
}

function exportarRelatorio(p: PedidoRel & { titulo: string; percentual: string; carimbo: Record<string, string>; variacao: boolean; comNomes?: boolean }) {
  const ms = medidasDe(p.def), multi = ms.length > 1;
  const x = cruzarTodas(p).r;
  if (multi) { p = { ...p, percentual: 'valor', variacao: false }; }
  const med = multi
    ? { rotulo: ms.map((m) => MEDIDAS.find((y) => y.id === m)!.rotulo).join(' e '), regra: ms.map((m) => { const y = MEDIDAS.find((z) => z.id === m)!; return `${y.rotulo}: ${y.regra}`; }).join(' ') }
    : MEDIDAS.find((m) => m.id === p.def.medida)!;
  const pct = (v: number | null, i: number, j: number) => {
    if (v == null) return '';
    const den = p.percentual === 'linha' ? x.totLinha[i] : p.percentual === 'coluna' ? x.totColuna[j] : p.percentual === 'total' ? x.total : 0;
    return p.percentual === 'valor' ? v : den ? Math.round((v / den) * 1000) / 10 : 0;
  };
  const rotCol = x.colunas.map((c) => c.filter(Boolean).join(' · ') || med.rotulo);
  const varCols = p.variacao && x.colunas.length >= 2 ? [`Variação (${x.colunas.at(-1)!.join('')} − ${x.colunas.at(-2)!.join('')})`, 'Variação (%)'] : [];
  const unidade = p.percentual === 'valor' ? '' : ` (% ${p.percentual === 'linha' ? 'da linha' : p.percentual === 'coluna' ? 'da coluna' : 'do total'})`;
  const semLinhas = !p.def.linhas.length;
  const aditiva = ms.every((m) => m === 'carga' || m === 'registros');
  const temCols = multi || p.def.colunas.length > 0;
  const semTotLinha = multi || (!aditiva && p.def.colunas.includes('comp')), semTotCol = !aditiva && p.def.linhas.includes('comp');
  const cab = [...(semLinhas ? [''] : p.def.linhas.map((c) => ROTULO_CAMPO[c])), ...(temCols ? rotCol : []), ...(semTotLinha ? [] : ['Total']), ...varCols];
  const corpo = semLinhas ? [] : x.linhas.map((lv, i) => {
    const vs = temCols ? x.valores[i].map((v, j) => pct(v, i, j)) : [];
    const tot = p.percentual === 'coluna' || p.percentual === 'total' ? (x.total ? Math.round((x.totLinha[i] / x.total) * 1000) / 10 : 0) : p.percentual === 'linha' ? 100 : x.totLinha[i];
    const va = varCols.length ? (() => { const a = x.valores[i].at(-2) ?? 0, b = x.valores[i].at(-1) ?? 0; return [b - a, a ? Math.round(((b - a) / a) * 1000) / 10 : '']; })() : [];
    return [...lv, ...vs, ...(semTotLinha ? [] : [tot]), ...va];
  });
  const totais = [...(semLinhas ? ['Total'] : p.def.linhas.map((_, k) => (k === 0 ? 'Total' : ''))), ...(temCols ? x.totColuna.map((v, j) => (p.percentual === 'valor' ? v : p.percentual === 'linha' || p.percentual === 'total' ? (x.total ? Math.round((v / x.total) * 1000) / 10 : 0) : 100)) : []), ...(semTotLinha ? [] : [p.percentual === 'valor' ? x.total : 100])];
  const q = x.qualidade;
  const sobre: (string | number)[][] = [
    ['Relatório', p.titulo], ['Medida', med.rotulo + unidade], ['Como é contado', med.regra], ['Recorte', contexto(p)],
    ['Linhas', p.def.linhas.map((c) => ROTULO_CAMPO[c]).join(' › ') || '—'], ['Colunas', p.def.colunas.map((c) => ROTULO_CAMPO[c]).join(' › ') || '—'],
    ['Registros considerados', x.linhasConsideradas], ...(multi ? [] : [['Total geral', x.total]]),
    ['Totais', x.sobreposicaoLinhas || x.sobreposicaoColunas ? 'Recontados. Há entidades em mais de uma linha ou coluna; por isso a soma das células pode ser maior que o total.' : 'Recontados com a mesma regra da medida.'],
    ['Qualidade: vínculos à classificar', q.vinculosAC], ['Qualidade: categoria "Outros"', q.categoriaOutro], ['Qualidade: equipes à classificar', q.equipesAC],
    ['Qualidade: unidades fora da Regional_TAB', q.unidadesForaTabela], ['Qualidade: unidades com tipo à classificar', q.unidadesTipoAC],
    ['Arquivos de origem', nomesArquivos.join(', ')], ...Object.entries(p.carimbo),
  ];
  const bytes = gerarXlsx([
    { nome: 'Relatório', titulo: p.titulo, contexto: `${med.rotulo}${unidade} · ${contexto(p)}${semTotLinha || semTotCol ? ' · sem total entre competências' : ''}${usaPessoais(p.def) ? ' · contém dados pessoais (nome ou CNS)' : ''}`, cabecalho: cab, linhas: semTotCol ? corpo : [...corpo, totais] },
    ...(p.comNomes ? [(() => {
      // No XLSX a lista fica plana (os campos do grupo viram colunas), para filtrar e ordenar no Excel.
      const ln = listaNominal(baseRel(p), p.def, redeDe);
      return { nome: 'Profissionais', titulo: 'Profissionais que formam este relatório', contexto: `${ln.vinculos} vínculos (o mesmo vínculo em duas equipes aparece uma vez) · ${contexto(p)} · contém nomes e CNS`, cabecalho: [...ln.campos, ...ln.colunas], linhas: ln.grupos.flatMap((g) => g.linhas.map((l) => [...g.titulo, ...l])) };
    })()] : []),
    { nome: 'Sobre este relatório', titulo: 'Como este relatório foi gerado', contexto: 'Informações para conferir e refazer o resultado', cabecalho: ['Item', 'Valor'], linhas: sobre },
  ]);
  return { bytes, nome: `relatorio_${norm(p.titulo).replace(/[^a-z0-9]+/g, '-').slice(0, 50)}_${usaTodasComps(p) ? 'todas' : p.comp}.xlsx` };
}

// ---------- evolução e comparação entre competências ----------
/** Linhas do modo e do município escolhidos, de todas as competências. */
const recorteTodas = (escopo: Escopo) => linhasDoEscopo(linhas, escopo, '', cfg);
function descreverFiltroEvo(f: FiltroEvolucao) {
  return [f.categoria && `categoria ${ROTULO_CAT[f.categoria] ?? f.categoria}`, f.sigla && `tipo de equipe ${f.sigla}`].filter(Boolean).join(', ');
}
function opcoesEvolucao(ls: Linha[]) {
  const cats = new Set(ls.map((l) => l.cat)), siglas = new Set(ls.map((l) => l.eq).filter((e) => e && e !== 'SEM EQUIPE'));
  return { categorias: ORDEM_CATEGORIAS.filter(([c]) => cats.has(c as Linha['cat'])), siglas: [...siglas].sort((a, b) => a.localeCompare(b, 'pt-BR')) };
}
function exportarEvolucao(escopo: Escopo, f: FiltroEvolucao) {
  const s = serieEvolucao(recorteTodas(escopo), f);
  const filtros = descreverFiltroEvo(f);
  const contexto = `${nomeEscopo(escopo)} · ${s.length} competência(s)${filtros ? ' · filtros: ' + filtros : ''} · carga: cada vínculo contado uma vez · equipe completa = equipe da APS que atinge a composição mínima`;
  return { bytes: gerarXlsx(abasEvolucao(s, contexto)), nome: `evolucao_${norm(nomeEscopo(escopo)).replace(/[^a-z0-9]+/g, '-')}.xlsx` };
}
function exportarComparacao(escopo: Escopo, a: string, b: string, f: FiltroEvolucao) {
  const c = compararCompetencias(recorteTodas(escopo), linhas, a, b, f);
  const filtros = descreverFiltroEvo(f);
  const contexto = `${nomeEscopo(escopo)} · ${competenciaExibicao(c.a)} comparada com ${competenciaExibicao(c.b)}${filtros ? ' · filtros: ' + filtros : ''} · profissional pelo CNS, equipe pelo CNES + INE · contém nomes e CNS`;
  return { bytes: gerarXlsx(abasComparacao(c, contexto)), nome: `comparacao_${c.a}_${c.b}_${norm(nomeEscopo(escopo)).replace(/[^a-z0-9]+/g, '-')}.xlsx` };
}

// ---------- redistribuição ----------
interface PedidoRed { escopo: Escopo; comp: string; situacao?: string; referencia: Referencia; gtir: unknown; descartadas?: string[] }
const opcoesRed = (m: PedidoRed) => ({ situacao: m.situacao, referencia: m.referencia, gtir: limparPadroes(m.gtir) ?? { itens: [], validado: false }, descartadas: m.descartadas ?? [] });
function exportarRedistribuicao(m: PedidoRed & { aceitas: string[]; info: string; carimbo: Record<string, string> }) {
  const o = opcoesRed(m);
  const r = redistribuir(linhasDoEscopo(linhas, m.escopo, m.comp, cfg), o);
  const p = r.padrao;
  const cats = Object.keys(p?.categorias ?? {}) as Linha['cat'][];
  const rot = (c: string) => ROTULO_CAT[c] ?? c;
  const aceitas = new Set(m.aceitas ?? []);
  const sit = { abaixo: 'Abaixo', ok: 'No padrão', acima: 'Acima', misto: 'Sobra e falta' } as const;
  const regua = p ? `${ROTULO_REFERENCIA[m.referencia]}: ${cats.map((c) => `${p.categorias[c]} ${rot(c).toLowerCase()}`).join(', ')}${p.chMin ? ` · carga mínima ${p.chMin}h` : ''}${p.chMax ? ` · máxima ${p.chMax}h` : ''}${m.referencia === 'gtir' ? (o.gtir.validado ? ' (validado pela GTIR)' : ' (A VALIDAR PELA GTIR)') : ''}` : 'sem padrão';
  const ctxTxt = `${nomeEscopo(m.escopo)} · competência ${competenciaExibicao(m.comp)} · ${r.situacao} · ${regua}`;
  const bytes = gerarXlsx([
    { nome: 'Sugestões', titulo: `Sugestões de remanejamento · ${r.situacao}`, contexto: `${ctxTxt} · a ferramenta só sugere, a decisão é da gestão · contém nomes e CNS`,
      cabecalho: ['#', 'Decisão', 'Profissional', 'CNS', 'Categoria', 'Carga (h)', 'Vínculo', 'Código do vínculo', 'Aviso', 'De: equipe', 'De: INE/unidade', 'De: regional', 'Para: equipe', 'Para: unidade', 'Para: regional', 'Mesma regional', 'Origem antes', 'Origem depois', 'Destino antes', 'Destino depois', 'Padrão da categoria'],
      linhas: r.sugestoes.map((s, i) => [i + 1, aceitas.has(s.id) ? 'Levar adiante' : 'Para avaliar', s.prof, s.cns, rot(s.cat), s.ch, s.vin, s.vinRaw, s.aviso, s.deEquipe, s.deUnidade, s.deRegional, s.paraEquipe, s.paraUnidade, s.paraRegional, s.mesmaRegional ? 'Sim' : 'Não', s.deAntes, s.deAntes - 1, s.paraAntes, s.paraAntes + 1, p?.categorias[s.cat] ?? '']) },
    { nome: 'Equipes x padrão', titulo: `Equipes × padrão · ${r.situacao}`, contexto: ctxTxt,
      cabecalho: ['Equipe', 'INE', 'CNES', 'Unidade', 'Regional', ...cats.flatMap((c) => [`${rot(c)} (presentes)`, `${rot(c)} (diferença)`]), 'Carga total (h)', 'Membros', 'Vagas em falta', 'Profissionais a mais', 'Situação'],
      linhas: r.equipes.map((e) => [e.equipe, e.ine, e.cnes, e.unidade, e.regional, ...cats.flatMap((c) => [e.n[c] ?? 0, e.d[c] ?? 0]), e.ch, e.membros, e.falta, e.sobra, sit[e.situacao]]) },
    { nome: 'Saldo por regional', titulo: `Onde sobra e onde falta · ${r.situacao}`, contexto: ctxTxt,
      cabecalho: ['Regional', 'Equipes', 'Equipes abaixo', ...cats.flatMap((c) => [`${rot(c)}: sobra`, `${rot(c)}: falta`])],
      linhas: r.regionais.map((g) => [g.regional, g.equipes, g.abaixo, ...cats.flatMap((c) => [g.porCat[c]?.sobra ?? 0, g.porCat[c]?.falta ?? 0])]) },
    { nome: 'Sobre', titulo: 'Como esta análise foi feita', contexto: 'Informações para conferir e refazer o resultado', cabecalho: ['Item', 'Valor'], linhas: [
      ['Régua', regua], ['Padrão da rede', m.info], ['Equipes analisadas', r.equipes.length],
      ['Equipes abaixo do padrão', `${r.antes.abaixo} → ${r.depois.abaixo} com as sugestões`], ['Vagas em falta', `${r.antes.vagas} → ${r.depois.vagas} com as sugestões`],
      ['Ainda faltam', r.semSobra.map(([c, n]) => `${n} ${rot(c).toLowerCase()}`).join(', ') || '—'], ['Sugestões descartadas na tela', o.descartadas.length],
      ['Como as sugestões são escolhidas', 'Mesmo tipo de equipe e mesma categoria; a origem não fica abaixo do padrão nem da carga mínima; prefere a mesma regional e servidor; residente, estagiário e bolsista não entram; quem está em mais de uma equipe não é sugerido.'],
      ['Arquivos de origem', nomesArquivos.join(', ')], ...Object.entries(m.carimbo ?? {}),
    ] },
  ]);
  return { bytes, nome: `redistribuicao_${norm(r.situacao).replace(/[^a-z0-9]+/g, '-')}_${m.comp}.xlsx` };
}

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.tipo === 'credencial') definirCredencial(m.servidor, m.token);
    else if (m.tipo === 'logo') definirLogo(m.logo ?? null);
    else if (m.tipo === 'municipio') municipio = String(m.valor ?? '');
    else if (m.tipo === 'arquivos') {
      const fs = (m.arquivos as File[]).map((a, i): Fonte => ({ nome: a.name, caminho: m.caminhos?.[i] || a.name, tamanho: a.size, bytes: async () => new Uint8Array(await a.arrayBuffer()) }));
      await carregar(fs, m.substituir);
    } else if (m.tipo === 'restaurar') {
      let gs: ExtratoGuardado[] = [];
      try { gs = await listarGuardados(); } catch { /* navegador sem IndexedDB: segue sem base guardada */ }
      if (!gs.length) { post({ tipo: 'semBaseGuardada' }); return; }
      gs.sort((a, b) => a.caminho.localeCompare(b.caminho, 'pt-BR', { numeric: true }));
      post({ tipo: 'restaurando', arquivos: gs.length });
      await carregar(gs.map((g) => ({ nome: g.nome, caminho: g.caminho, tamanho: g.tamanhoOriginal, guardado: g, bytes: async () => descompactar(g.bytes, `O arquivo guardado ${g.caminho}`) })), true, true);
      post({ tipo: 'guardado', ...(await resumoGuardado()), ms: 0 });
    } else if (m.tipo === 'excluirArquivo') {
      await excluirArquivo(String(m.id));
    } else if (m.tipo === 'limpar') {
      try { await apagarTudo(); } catch (err) {
        if (ONDE_GUARDA !== 'neste navegador') { post({ tipo: 'erro', mensagem: `a base não foi apagada (${err instanceof Error ? err.message : String(err)})` }); return; }
      }
      guardados = []; cabBase = []; todasBase = []; linhas = []; nomesArquivos = []; post({ tipo: 'limpo' });
    }
    else if (m.tipo === 'painel') {
      const t = performance.now();
      const p = painel(linhasDoEscopo(linhas, m.escopo as Escopo, m.comp, cfg));
      // Competência anterior (quando carregada): só os totais, para a variação nos números do Dashboard.
      let anterior = null;
      if (m.anterior) {
        const a = painel(linhasDoEscopo(linhas, m.escopo as Escopo, m.anterior, cfg));
        anterior = { comp: m.anterior, profissionais: a.profissionais, unidades: a.unidades, equipesAvaliadas: a.equipesAvaliadas, equipesPendentes: a.equipesPendentes, vinculosPendentes: a.vinculosPendentes };
      }
      post({ tipo: 'painel', id: m.id, painel: p, anterior, ms: Math.round(performance.now() - t) });
    } else if (m.tipo === 'equipes') {
      const es = listaEquipes(linhasDoEscopo(linhas, m.escopo as Escopo, m.comp, cfg));
      post({ tipo: 'equipes', id: m.id, equipes: es });
    } else if (m.tipo === 'equipe') {
      const ms = membrosDe(linhas, m.chave);
      post({ tipo: 'equipe', chave: m.chave, membros: ms.map((l) => ({ prof: l.prof, cns: l.cns, cat: ROTULO_CAT[l.cat] ?? l.cat, cbo: `${l.codCbo} ${l.descCbo}`.trim(), vinRaw: l.vinRaw, vin: l.vin, ch: l.ch })) });
    } else if (m.tipo === 'regional') {
      regional = m.lista;
      cfg = montarCfg(regras);
      reprocessar('regional');
    } else if (m.tipo === 'rede') {
      rede = m.rede;
      cfg = montarCfg(regras);
      reprocessar('rede');
    } else if (m.tipo === 'usoTabelas') {
      post({ tipo: 'usoTabelas', id: m.id, uso: usoTabelas() });
    } else if (m.tipo === 'simularRede') {
      post({ tipo: 'redeSimulada', id: m.id, ...simularRede(m.rede, m.comp) });
    } else if (m.tipo === 'regras') {
      regras = m.regras;
      cfg = montarCfg(regras);
      reprocessar('regras');
    } else if (m.tipo === 'diagnostico') {
      post({ tipo: 'diagnostico', id: m.id, ...diagnosticoDe(m.escopo as Escopo, m.comp) });
    } else if (m.tipo === 'grupo') {
      const ls = linhasDoGrupo(daComp(m.comp), m.grupo, cfg);
      post({ tipo: 'grupo', grupo: m.grupo, total: ls.length, linhas: ls.slice(0, 500).map(resumoLinha) });
    } else if (m.tipo === 'simular') {
      const t = performance.now();
      const depois = processar(cabBase, todasBase, montarCfg(m.regras)).linhas;
      const noRec = recorte(m.escopo as Escopo, m.comp);
      post({ tipo: 'simulado', id: m.id, impacto: compararClassificacao(linhas, depois, noRec), ms: Math.round(performance.now() - t) });
    } else if (m.tipo === 'exportarPendencias') {
      const { bytes, nome } = exportarPendencias(m.escopo as Escopo, m.comp);
      (self as unknown as Worker).postMessage({ tipo: 'arquivo', nome, bytes }, [bytes.buffer]);
    } else if (m.tipo === 'importarRegras') {
      const texto = new TextDecoder('utf-8').decode(await (m.arquivo as File).arrayBuffer()).replace(/^\uFEFF/, '');
      let json: unknown;
      try { json = JSON.parse(texto); } catch { throw new Error(`${(m.arquivo as File).name} não é um arquivo de regras válido (JSON).`); }
      post({ tipo: 'regrasImportadas', ...importarRegras(json), nome: (m.arquivo as File).name });
    } else if (m.tipo === 'importarRegional') {
      const texto = new TextDecoder('utf-8').decode(await (m.arquivo as File).arrayBuffer()).replace(/^\uFEFF/, '');
      const aoa = Papa.parse<string[]>(texto, { skipEmptyLines: true }).data;
      post({ tipo: 'regionalImportada', ...importarRegional(aoa), nome: (m.arquivo as File).name });
    } else if (m.tipo === 'unidades') {
      post({ tipo: 'unidades', id: m.id, unidades: listaUnidades(linhasDoEscopo(linhas, m.escopo as Escopo, m.comp, cfg)) });
    } else if (m.tipo === 'unidade') {
      const ls = linhas.filter((l) => l.cnes === m.cnes && (!m.comp || l.comp === m.comp));
      const porCat: Record<string, number> = {};
      for (const c of new Map(ls.filter((l) => l.cns).map((l) => [l.cns, l.cat])).values()) porCat[ROTULO_CAT[c] ?? c] = (porCat[ROTULO_CAT[c] ?? c] ?? 0) + 1;
      post({ tipo: 'unidade', cnes: m.cnes, equipes: listaEquipes(ls).map((e) => ({ equipe: e.equipe, ine: e.ine, sigla: e.sigla, situacao: e.situacao, membros: e.membros, ch: e.ch })), categorias: Object.entries(porCat).sort((a, b) => b[1] - a[1]) });
    } else if (m.tipo === 'exportarUnidades') {
      const { bytes, nome } = exportarUnidades(m.escopo as Escopo, m.comp, m.filtro);
      (self as unknown as Worker).postMessage({ tipo: 'arquivo', nome, bytes }, [bytes.buffer]);
    } else if (m.tipo === 'relatorio') {
      const t = performance.now();
      const x = cruzarTodas(m);
      post({ tipo: 'relatorio', id: m.id, resultado: x.r, medidaCol: x.medidaCol, origemCol: x.origemCol, ms: Math.round(performance.now() - t), contexto: contexto(m), todas: usaTodasComps(m) });
    } else if (m.tipo === 'valoresCampo') {
      const semEste = { ...m.def, filtros: { ...m.def.filtros, [m.campo]: [] } };
      const cont = new Map<string, number>();
      for (const l of filtrar(baseRel({ ...m, def: semEste }), semEste, redeDe)) { const v = valorCampo(l, m.campo, redeDe(l)); cont.set(v, (cont.get(v) ?? 0) + 1); }
      post({ tipo: 'valoresCampo', campo: m.campo, valores: [...cont.entries()].sort((a, b) => ordemValor(m.campo)(a[0], b[0])) });
    } else if (m.tipo === 'detalhe') {
      const d = detalhar(baseRel(m), m.def, redeDe, m.linha, m.coluna);
      post({ tipo: 'detalhe', detalhe: { ...d, linhas: d.linhas.slice(0, 500), totalLinhas: d.linhas.length } });
    } else if (m.tipo === 'exportarDetalhe') {
      const d = detalhar(baseRel(m), m.def, redeDe, m.linha, m.coluna);
      const tira = !m.comNomes && !usaPessoais(m.def) && d.temNomes ? new Set([d.colunas.indexOf('Profissional'), d.colunas.indexOf('CNS')]) : new Set<number>();
      const bytes = gerarXlsx([{ nome: 'Detalhe', titulo: m.titulo, contexto: `${d.explicacao} ${contexto(m)}${tira.size ? ' · sem nomes e CNS' : ''}`, cabecalho: d.colunas.filter((_, i) => !tira.has(i)), linhas: d.linhas.map((r) => r.filter((_, i) => !tira.has(i))) }]);
      (self as unknown as Worker).postMessage({ tipo: 'arquivo', nome: `detalhe_${new Date().toISOString().slice(0, 10)}.xlsx`, bytes }, [bytes.buffer]);
    } else if (m.tipo === 'listaNominal') {
      const ln = listaNominal(baseRel(m), m.def, redeDe);
      // No PDF, até 5.000 vínculos; o resto fica para o XLSX.
      let resta = 5000;
      const grupos = [];
      for (const g of ln.grupos) { if (resta <= 0) break; grupos.push({ ...g, linhas: g.linhas.slice(0, resta), cortado: g.linhas.length > resta }); resta -= g.linhas.length; }
      post({ tipo: 'listaNominal', id: m.id, campos: ln.campos, colunas: ln.colunas, grupos, total: ln.vinculos, gruposTotal: ln.grupos.length });
    } else if (m.tipo === 'exportarRelatorio') {
      const { bytes, nome } = exportarRelatorio(m);
      (self as unknown as Worker).postMessage({ tipo: 'arquivo', nome, bytes }, [bytes.buffer]);
    } else if (m.tipo === 'profissionais') {
      post({ tipo: 'profissionais', id: m.id, profissionais: profissionaisDo(m.escopo as Escopo, m.comp) });
    } else if (m.tipo === 'profissional') {
      const vs = vinculosDe(m.cns, m.comp);
      post({ tipo: 'profissional', cns: m.cns, vinculos: vs.map((l) => ({ municipio: l.municipio, unidade: l.sigla !== 'À CLASSIFICAR' ? l.sigla : l.nome, nj: l.nj, cbo: `${l.codCbo} ${l.descCbo}`.trim(), cat: l.cat, vin: l.vin, vinRaw: l.vinRaw, equipe: l.equipe, eq: l.eq, ch: l.ch, rede: naRede(l, cfg),
        // códigos para classificar dali mesmo (regra do Diagnóstico) e se cada um está pendente
        codVin: codigoInicial(l.vinRaw), codCbo: l.codCbo ? l.codCbo.slice(0, 4) : '', codEq: codigoEquipe(l.eqRaw),
        pendCbo: l.cat === 'OUTRO' && !!l.codCbo && !cboRevisado(l.codCbo, cfg) })) });
    } else if (m.tipo === 'exportarProfissionais') {
      const { bytes, nome } = exportarProfissionais(m.escopo as Escopo, m.comp, m.filtro);
      (self as unknown as Worker).postMessage({ tipo: 'arquivo', nome, bytes }, [bytes.buffer]);
    } else if (m.tipo === 'evolucao') {
      const t = performance.now();
      const ls = recorteTodas(m.escopo as Escopo);
      post({ tipo: 'evolucao', id: m.id, serie: serieEvolucao(ls, m.filtro ?? {}), opcoes: opcoesEvolucao(ls), ms: Math.round(performance.now() - t) });
    } else if (m.tipo === 'comparar') {
      const t = performance.now();
      post({ tipo: 'comparacao', id: m.id, comparacao: compararCompetencias(recorteTodas(m.escopo as Escopo), linhas, m.a, m.b, m.filtro ?? {}), ms: Math.round(performance.now() - t) });
    } else if (m.tipo === 'exportarEvolucao' || m.tipo === 'exportarComparacao') {
      const { bytes, nome } = m.tipo === 'exportarEvolucao' ? exportarEvolucao(m.escopo as Escopo, m.filtro ?? {}) : exportarComparacao(m.escopo as Escopo, m.a, m.b, m.filtro ?? {});
      (self as unknown as Worker).postMessage({ tipo: 'arquivo', nome, bytes }, [bytes.buffer]);
    } else if (m.tipo === 'redistribuicao') {
      post({ tipo: 'redistribuicao', id: m.id, resultado: redistribuir(linhasDoEscopo(linhas, m.escopo as Escopo, m.comp, cfg), opcoesRed(m)) });
    } else if (m.tipo === 'exportarRedistribuicao') {
      const { bytes, nome } = exportarRedistribuicao(m);
      (self as unknown as Worker).postMessage({ tipo: 'arquivo', nome, bytes }, [bytes.buffer]);
    } else if (m.tipo === 'exportarEquipes') {
      const { bytes, nome } = exportarEquipes(m.escopo as Escopo, m.comp, m.filtro);
      (self as unknown as Worker).postMessage({ tipo: 'arquivo', nome, bytes }, [bytes.buffer]);
    }
  } catch (erro) {
    post({ tipo: 'erro', mensagem: erro instanceof Error ? erro.message : String(erro) });
  }
};
