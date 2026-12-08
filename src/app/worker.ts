// Roda fora da tela: lê os arquivos, classifica e responde às consultas das telas.
// A tela nunca recebe as 97 mil linhas; recebe só os números de que precisa.
import Papa from 'papaparse';
import { CONFIG_PADRAO } from '../config/padrao';
import { filtrarEquipes, linhasDoEscopo, listaEquipes, ORDEM_CATEGORIAS, painel, type Escopo, type FiltroEquipes } from '../core/agregar';
import { competenciaExibicao, norm } from '../core/normalizar';
import { gerarXlsx } from '../exportar/xlsx';
import { processar, type Linha } from '../core/processar';

const cfg = CONFIG_PADRAO;
let linhas: Linha[] = [];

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

async function lerCsv(arquivo: File, onLinhas: (n: number) => void): Promise<string[][]> {
  // Sempre UTF-8 (com ou sem BOM): o extrato do Elasticnes vem assim.
  // A v28 lia como Latin-1 e estragava os acentos.
  let texto = new TextDecoder('utf-8').decode(await arquivo.arrayBuffer());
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

async function carregar(arquivos: File[]) {
  const t0 = performance.now();
  const totalBytes = arquivos.reduce((s, a) => s + a.size, 0);
  const lidos: { nome: string; cab: string[]; linhas: string[][] }[] = [];
  let bytesAntes = 0;
  for (const a of arquivos) {
    const aoa = await lerCsv(a, (n) => passo('leitura', bytesAntes + Math.min(a.size, (n / 100000) * a.size), totalBytes));
    bytesAntes += a.size;
    passo('leitura', bytesAntes, totalBytes);
    lidos.push({ nome: a.name, cab: aoa[0] ?? [], linhas: aoa.slice(1) });
  }
  const tLeitura = performance.now() - t0;

  // União das colunas por nome normalizado e marcação de duplicatas por arquivo.
  passo('deduplicação', 0, 1);
  const cab: string[] = [];
  const pos = new Map<string, number>();
  for (const f of lidos) for (const h of f.cab) { const k = norm(h); if (k && !pos.has(k)) { pos.set(k, cab.length); cab.push(h); } }
  const vistas = new Set<string>();
  const todas: string[][] = [];
  const resumoArquivos = lidos.map((f) => {
    const mapa = f.cab.map((h) => pos.get(norm(h)));
    let dup = 0;
    for (const r of f.linhas) {
      const nova = new Array<string>(cab.length).fill('');
      mapa.forEach((d, o) => { if (d !== undefined) nova[d] = r[o] ?? ''; });
      const k = nova.join('\u0001');
      if (vistas.has(k)) { dup++; continue; }
      vistas.add(k); todas.push(nova);
    }
    return { nome: f.nome, linhas: f.linhas.length, duplicadas: dup };
  });
  passo('deduplicação', 1, 1);

  passo('classificação', 0, 1);
  const t1 = performance.now();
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
    total: linhas.length,
    municipios: new Set(linhas.map((l) => l.municipio)).size,
    colunas,
    cboReconhecido: linhas.length ? comCbo / linhas.length : 0,
    competencias,
    config: { versao: cfg.versao, data: cfg.data, unidades: cfg.regional.length, regrasVinculo: Object.keys(cfg.vinculos).length },
    tempos: { leitura: Math.round(tLeitura), classificacao: Math.round(tClass), total: Math.round(performance.now() - t0) },
  });
}

const NOMES_ESCOPO: Record<string, string> = { rede: 'Rede FMS Niterói', alvo_estadual: 'Vínculos estaduais dos profissionais da rede', estadual: 'Toda a base estadual' };
const ROTULO_CAT = Object.fromEntries(ORDEM_CATEGORIAS);
const membrosDe = (ls: Linha[], chave: string) => ls.filter((l) => l.chaveEquipe === chave)
  .sort((a, b) => ORDEM_CATEGORIAS.findIndex(([c]) => c === a.cat) - ORDEM_CATEGORIAS.findIndex(([c]) => c === b.cat) || a.prof.localeCompare(b.prof, 'pt-BR'));

function exportarEquipes(escopo: Escopo, comp: string, f: FiltroEquipes) {
  const ls = linhasDoEscopo(linhas, escopo, comp, cfg);
  const es = filtrarEquipes(listaEquipes(ls), f);
  const chaves = new Set(es.map((e) => e.chave));
  const filtros = [f.tipoUnidade && `tipo de unidade ${f.tipoUnidade}`, f.sigla && `tipo de equipe ${f.sigla}`, f.situacao && `situação ${f.situacao === 'CLASSIFICADA' ? 'classificadas' : f.situacao}`, f.busca && `busca "${f.busca}"`].filter(Boolean);
  const contexto = `${NOMES_ESCOPO[escopo]} · competência ${competenciaExibicao(comp)} · ${es.length} equipes${filtros.length ? ' · filtros: ' + filtros.join(', ') : ''}`;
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
  return { bytes, nome: `equipes_${norm(NOMES_ESCOPO[escopo]).replace(/[^a-z0-9]+/g, '-')}_${comp}.xlsx` };
}

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.tipo === 'arquivos') await carregar(m.arquivos);
    else if (m.tipo === 'painel') {
      const t = performance.now();
      const p = painel(linhasDoEscopo(linhas, m.escopo as Escopo, m.comp, cfg));
      post({ tipo: 'painel', id: m.id, painel: p, ms: Math.round(performance.now() - t) });
    } else if (m.tipo === 'equipes') {
      const es = listaEquipes(linhasDoEscopo(linhas, m.escopo as Escopo, m.comp, cfg));
      post({ tipo: 'equipes', id: m.id, equipes: es });
    } else if (m.tipo === 'equipe') {
      const ms = membrosDe(linhas, m.chave);
      post({ tipo: 'equipe', chave: m.chave, membros: ms.map((l) => ({ prof: l.prof, cns: l.cns, cat: ROTULO_CAT[l.cat] ?? l.cat, cbo: `${l.codCbo} ${l.descCbo}`.trim(), vinRaw: l.vinRaw, vin: l.vin, ch: l.ch })) });
    } else if (m.tipo === 'exportarEquipes') {
      const { bytes, nome } = exportarEquipes(m.escopo as Escopo, m.comp, m.filtro);
      (self as unknown as Worker).postMessage({ tipo: 'arquivo', nome, bytes }, [bytes.buffer]);
    }
  } catch (erro) {
    post({ tipo: 'erro', mensagem: erro instanceof Error ? erro.message : String(erro) });
  }
};
