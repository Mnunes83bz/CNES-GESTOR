// Tela. Toda conta pesada fica no worker; aqui só se desenha o que ele devolve.
import type { EquipeLinha, FiltroEquipes, FiltroProfissionais, FiltroUnidades, Painel, ProfissionalLinha, UnidadeLinha } from '../core/agregar';
import { filtrarEquipes, filtrarProfissionais, filtrarUnidades } from '../core/agregar';
import { AC, CONFIG_PADRAO } from '../config/padrao';
import { classificarEmLote, limparUnidade, TIPOS_UNIDADE, type Unidade } from '../core/regional';
import { iniciarRelatorios } from './relatorios';
import { iniciarDiagnostico } from './diagnostico';
import { iniciarConfiguracoes } from './configuracoes';
import { iniciarEvolucao } from './evolucao';
import { iniciarRedistribuicao } from './redistribuicao';
import { salvarArquivo } from './salvar';
import { competenciaExibicao } from '../core/normalizar';
import { ONDE_GUARDA } from './guardar';

declare const CODIGO_WORKER: string;
declare const ONLINE: boolean;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const fmt = (n: number) => n.toLocaleString('pt-BR');
const pct = (a: number, b: number) => (b ? ((a / b) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' : '—');

const worker = new Worker(URL.createObjectURL(new Blob([CODIGO_WORKER], { type: 'text/javascript' })));
// Versão online: o worker precisa do endereço do servidor e do token para guardar e buscar a base.
const credencial = (globalThis as { __cnesCredencial?: { servidor: string; token: string } }).__cnesCredencial;
if (credencial) worker.postMessage({ tipo: 'credencial', ...credencial });

interface Pronto {
  arquivos: { id: string; nome: string; caminho: string; linhas: number; duplicadas: number; competencias: string[]; semCompetencia: number; competenciaNome: string; novo: boolean }[];
  repetidas: { comp: string; arquivos: string[] }[];
  substituidas: string[]; perdidas: string[];
  total: number; municipios: number; listaMunicipios: string[]; colunas: { rotulo: string; ok: boolean }[]; cboReconhecido: number;
  competencias: string[]; config: { versao: string; data: string; unidades: number; regrasVinculo: number };
  tempos: { leitura: number; classificacao: number; total: number };
  restaurado?: boolean;
  excluido?: { caminho: string; competencias: string[] };
}

type Pagina = 'importar' | 'dashboard' | 'equipes' | 'profissionais' | 'unidades' | 'relatorios' | 'evolucao' | 'redistribuicao' | 'diagnostico' | 'configuracoes' | 'ajuda';
const estado = {
  pagina: 'importar' as Pagina,
  pronto: null as Pronto | null,
  escopo: 'rede',
  municipio: '',
  comp: '',
  painel: null as Painel | null,
  pedido: 0,
  buscaEquipe: '',
  etapa: '',
  equipes: null as EquipeLinha[] | null,
  pedidoEq: 0,
  filtro: {} as FiltroEquipes,
  paginaEq: 0,
  profs: null as ProfissionalLinha[] | null,
  pedidoPr: 0,
  filtroPr: {} as FiltroProfissionais,
  paginaPr: 0,
  unids: null as UnidadeLinha[] | null,
  pedidoUn: 0,
  filtroUn: {} as FiltroUnidades,
  paginaUn: 0,
  marcadas: new Set<string>(),
  regional: [] as Unidade[],
  regionalInfo: '',
  baseGuardada: '',
};

/** Totais da competência anterior, para a variação nos números do Dashboard. */
interface Anterior { comp: string; profissionais: number; unidades: number; equipesAvaliadas: number; equipesPendentes: number; vinculosPendentes: number }
const ICONE_KPI = {
  prof: '<path d="M16 19c0-2.8-2.2-5-5-5s-5 2.2-5 5M11 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M18 8v6M15 11h6"/>',
  unid: '<path d="M4 21V8l8-5 8 5v13M9 21v-6h6v6"/>',
  equipes: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M15 14.5c3 0 6 2 6 5"/>',
  pend: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.01"/>',
  vinc: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
};
/** Selo "▲ 14 vs 09/2026": verde quando melhora, vermelho quando piora (para pendências, subir é piorar). */
function variacao(d: number, ruimSobe: boolean, comp: string): string {
  const mes = competenciaExibicao(comp);
  if (!d) return `<span class="var">= igual a ${mes}</span>`;
  const cls = (d > 0) !== ruimSobe ? 'sobe' : 'desce';
  const leitura = `${d > 0 ? 'mais' : 'menos'} ${fmt(Math.abs(d))} que em ${mes}`;
  return `<span class="var ${cls}" title="${leitura}"><span aria-hidden="true">${d > 0 ? '▲' : '▼'} ${fmt(Math.abs(d))} vs ${mes}</span><span class="so-leitor">${leitura}</span></span>`;
}

// ---------- menu do celular (☰) ----------
const menuCel = window.matchMedia('(max-width:700px)');
function abrirMenu(sim: boolean) {
  document.body.classList.toggle('gaveta', sim);
  $('btnMenu').setAttribute('aria-expanded', String(sim));
  if (sim) document.querySelector<HTMLElement>('.nav [aria-current=page]')?.focus() ?? document.querySelector<HTMLElement>('.nav button')?.focus();
}
$('btnMenu').addEventListener('click', () => abrirMenu(!document.body.classList.contains('gaveta')));
$('gavetaFundo').addEventListener('click', () => { abrirMenu(false); $('btnMenu').focus(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('gaveta')) { abrirMenu(false); $('btnMenu').focus(); } });
menuCel.addEventListener('change', () => abrirMenu(false));
$('btnAvisoPendencias').addEventListener('click', () => { const c = $('cartaoPendencias'); c.scrollIntoView({ behavior: 'smooth', block: 'center' }); c.focus({ preventScroll: true }); });

// ---------- navegação ----------
function abrir(p: Pagina) {
  estado.pagina = p;
  document.querySelectorAll<HTMLButtonElement>('.nav [data-pagina]').forEach((b) => {
    if (b.dataset.pagina === p) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  $('pagImportar').classList.toggle('oculto', p !== 'importar');
  $('pagDashboard').classList.toggle('oculto', p !== 'dashboard');
  $('pagEquipes').classList.toggle('oculto', p !== 'equipes');
  $('pagProfissionais').classList.toggle('oculto', p !== 'profissionais');
  $('pagUnidades').classList.toggle('oculto', p !== 'unidades');
  $('pagRelatorios').classList.toggle('oculto', p !== 'relatorios');
  $('pagDiagnostico').classList.toggle('oculto', p !== 'diagnostico');
  $('pagEvolucao').classList.toggle('oculto', p !== 'evolucao');
  // A Evolução tem as próprias competências (De / Para); a do alto não vale ali.
  $('rotComp').classList.toggle('oculto', p === 'evolucao');
  evolucao.mostrar(p === 'evolucao');
  $('pagRedistribuicao').classList.toggle('oculto', p !== 'redistribuicao');
  redistribuicao.mostrar(p === 'redistribuicao');
  $('pagConfiguracoes').classList.toggle('oculto', p !== 'configuracoes');
  $('pagAjuda').classList.toggle('oculto', p !== 'ajuda');
  if (document.body.classList.contains('gaveta')) abrirMenu(false);
  if (p === 'ajuda') guiaVisto();
  if (p === 'configuracoes') configuracoes.pedir();
  $('barraGlobal').classList.toggle('oculto', !estado.pronto || p === 'importar' || p === 'ajuda');
  window.scrollTo({ top: 0 });
}
document.querySelectorAll<HTMLButtonElement>('.nav [data-pagina]').forEach((b) => b.addEventListener('click', () => abrir(b.dataset.pagina as Pagina)));

// ---------- seletor do topo ----------
// A barra de modo, município e competência flutua à direita do título da tela. A largura dela muda com o
// modo (o município só aparece nos modos estaduais); o cabeçalho reserva esse espaço para o texto não passar por baixo.
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--largura-barra', `${Math.ceil(e.contentRect.width)}px`)).observe($('controlesGlobais'));

// ---------- como usar (guia) ----------
// O guia tem partes só da versão online (login, Sair) e só do arquivo único; a classe do body escolhe quais aparecem.
if (typeof ONLINE !== 'undefined' && ONLINE) document.body.classList.add('em-linha');
const CHAVE_GUIA = 'cnesGestor.guiaVisto.v1';
function guiaVisto() {
  $('avisoGuia').classList.add('oculto');
  try { localStorage.setItem(CHAVE_GUIA, new Date().toISOString()); } catch { /* sem localStorage: o aviso volta na próxima vez */ }
}
try { if (!localStorage.getItem(CHAVE_GUIA)) $('avisoGuia').classList.remove('oculto'); } catch { /* sem localStorage */ }
$('avisoGuiaAbrir').addEventListener('click', () => abrir('ajuda'));
$('avisoGuiaFechar').addEventListener('click', guiaVisto);
$('btnImprimirGuia').addEventListener('click', () => window.print());
$('pagAjuda').addEventListener('click', (e) => {
  const alvo = e.target as HTMLElement;
  const ir = alvo.closest<HTMLElement>('[data-ir]');
  if (ir) { abrir(ir.dataset.ir as Pagina); return; }
  const ancora = alvo.closest<HTMLAnchorElement>('a[href^="#guia"]');
  if (ancora) { e.preventDefault(); document.getElementById(ancora.getAttribute('href')!.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
});

// ---------- importar ----------
const ETAPAS = [['leitura', 'Leitura do arquivo'], ['deduplicação', 'Deduplicação'], ['classificação', 'Classificação'], ['indicadores', 'Indicadores']];

/** Arquivo com o caminho relativo (quando veio de uma pasta), para mostrar de qual subpasta é cada extrato. */
interface Entrada { arquivo: File; caminho: string }

function enviar(lista: FileList | File[] | Entrada[], daPasta = false) {
  const cl = document.body.classList;
  if (cl.contains('em-linha') && !cl.contains('admin')) { mostrarErro('Só um administrador pode importar bases. Você vê a base que eles enviaram ao servidor.'); return; }
  let entradas: Entrada[] = [...lista].map((x) => (x instanceof File ? { arquivo: x, caminho: x.webkitRelativePath || x.name } : x));
  // Numa pasta, só os CSV interessam (o resto é ignorado em silêncio).
  if (daPasta) entradas = entradas.filter((e) => /\.csv$/i.test(e.arquivo.name));
  if (daPasta && !entradas.length) { mostrarErro('Nenhum arquivo .csv nessa pasta nem nas subpastas.'); return; }
  entradas.sort((a, b) => a.caminho.localeCompare(b.caminho, 'pt-BR', { numeric: true }));
  const arquivos = entradas.map((e) => e.arquivo);
  const invalidos = arquivos.filter((a) => !/\.csv$/i.test(a.name));
  if (invalidos.length) {
    mostrarErro(`Por enquanto esta versão lê apenas CSV. No Elasticnes, escolha Exportar → CSV. (${invalidos.map((a) => a.name).join(', ')})`);
    return;
  }
  if (!arquivos.length) return;
  $('erroImportar').classList.add('oculto');
  estado.pronto = null; estado.painel = null;
  $('cartaoProgresso').classList.remove('oculto');
  $('textoProgresso').textContent = `${arquivos.length} arquivo(s), ${(arquivos.reduce((s, a) => s + a.size, 0) / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
  desenharEtapas('leitura', 0);
  worker.postMessage({ tipo: 'arquivos', arquivos, caminhos: entradas.map((e) => e.caminho) });
}
function desenharEtapas(etapa: string, fracao: number) {
  const i = ETAPAS.findIndex(([k]) => k === etapa);
  const total = ((i + Math.min(1, fracao)) / ETAPAS.length) * 100;
  ($('barraProgresso').firstElementChild as HTMLElement).style.width = total.toFixed(0) + '%';
  $('barraProgresso').setAttribute('aria-valuenow', total.toFixed(0));
  $('etapas').innerHTML = ETAPAS.map(([k, rot], j) => `<li class="${j < i || (j === i && fracao >= 1) ? 'feito' : j === i ? 'agora' : ''}">${j < i || (j === i && fracao >= 1) ? '✓' : j === i ? '●' : '○'} ${rot}</li>`).join('');
}
function mostrarErro(msg: string) { $('erroImportar').textContent = msg; $('erroImportar').classList.remove('oculto'); }

const zona = $('zonaSoltar');
zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('sobre'); });
zona.addEventListener('dragleave', () => zona.classList.remove('sobre'));
// Pastas arrastadas: percorre as subpastas e guarda o caminho de cada arquivo.
async function lerSoltos(dt: DataTransfer): Promise<{ entradas: Entrada[]; temPasta: boolean }> {
  const raizes = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x);
  const temPasta = raizes.some((r) => r.isDirectory);
  if (!temPasta) return { entradas: [...dt.files].map((f) => ({ arquivo: f, caminho: f.name })), temPasta };
  const entradas: Entrada[] = [];
  const visitar = async (en: FileSystemEntry): Promise<void> => {
    if (en.isFile) {
      const f = await new Promise<File>((ok, erro) => (en as FileSystemFileEntry).file(ok, erro));
      entradas.push({ arquivo: f, caminho: en.fullPath.replace(/^\//, '') });
    } else if (en.isDirectory) {
      const leitor = (en as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const lote = await new Promise<FileSystemEntry[]>((ok, erro) => leitor.readEntries(ok, erro));
        if (!lote.length) break;
        for (const x of lote) await visitar(x);
      }
    }
  };
  for (const r of raizes) await visitar(r);
  return { entradas, temPasta };
}
zona.addEventListener('drop', async (e) => {
  e.preventDefault(); zona.classList.remove('sobre');
  if (!e.dataTransfer?.items.length) return;
  try { const { entradas, temPasta } = await lerSoltos(e.dataTransfer); enviar(entradas, temPasta); }
  catch { if (e.dataTransfer.files.length) enviar(e.dataTransfer.files); }
});
$('btnLimparBase').addEventListener('click', () => { const b = $<HTMLButtonElement>('btnLimparBase'); b.disabled = true; b.textContent = 'Limpando…'; worker.postMessage({ tipo: 'limpar' }); });
// Excluir um arquivo só (ex.: um recorte de teste), sem limpar o resto da base.
$('listaBases').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-excluir]');
  if (!b) return;
  const comps = b.dataset.comps ? ` (competência ${b.dataset.comps})` : '';
  const sozinho = document.querySelectorAll('#listaBases [data-excluir]').length === 1;
  if (!confirm(`Excluir ${b.dataset.caminho}${comps} da base?\n\nEle sai da base e da cópia guardada ${ONDE_GUARDA}${sozinho ? '. É o único arquivo: a base fica vazia' : '; os outros arquivos continuam'}. Para tê-lo de volta, importe o arquivo de novo.`)) return;
  document.querySelectorAll<HTMLButtonElement>('#listaBases [data-excluir], #btnLimparBase').forEach((x) => { x.disabled = true; });
  b.textContent = 'Excluindo…';
  $('erroImportar').classList.add('oculto');
  $('textoProgresso').textContent = 'Excluindo o arquivo e refazendo a base…';
  worker.postMessage({ tipo: 'excluirArquivo', id: b.dataset.excluir });
});
$('btnEscolher').addEventListener('click', () => $<HTMLInputElement>('entradaArquivo').click());
$('btnEscolherPasta').addEventListener('click', () => $<HTMLInputElement>('entradaPasta').click());
$<HTMLInputElement>('entradaPasta').addEventListener('change', (e) => { const i = e.target as HTMLInputElement; if (i.files) enviar(i.files, true); i.value = ''; });
$<HTMLInputElement>('entradaArquivo').addEventListener('change', (e) => { const i = e.target as HTMLInputElement; if (i.files) enviar(i.files); i.value = ''; });

function desenharImportado(p: Pronto) {
  desenharEtapas('indicadores', 1);
  $('textoProgresso').textContent = `Concluído em ${(p.tempos.total / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`;
  $('notaProgresso').textContent = `Leitura ${(p.tempos.leitura / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s · classificação ${(p.tempos.classificacao / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s.`;
  $('cartaoBases').classList.remove('oculto');
  const compsTexto = (a: Pronto['arquivos'][number]) => a.competencias.length ? `competência ${a.competencias.map(competenciaExibicao).join(', ')}` : 'competência não identificada';
  const alertas = (a: Pronto['arquivos'][number]) => [
    a.competenciaNome && a.competencias.length && !a.competencias.includes(a.competenciaNome) ? `Atenção: a pasta indica ${competenciaExibicao(a.competenciaNome)}, mas o arquivo é de ${a.competencias.map(competenciaExibicao).join(', ')}. Confira se o arquivo está na pasta certa.` : '',
    a.semCompetencia ? `${fmt(a.semCompetencia)} linhas sem competência.` : '',
  ].filter(Boolean);
  const trocas = [
    p.substituidas.length ? `<div class="base"><div><b>Competência ${p.substituidas.map(competenciaExibicao).join(', ')} substituída</b><small>Já estava na base; ficou a do arquivo importado agora.</small></div></div>` : '',
    p.excluido ? `<div class="base"><div><b>${esc(p.excluido.caminho)} excluído da base</b><small>${p.excluido.competencias.length ? `Competência ${p.excluido.competencias.map(competenciaExibicao).join(', ')} saiu da base e da cópia guardada.` : 'Saiu da base e da cópia guardada.'}</small></div></div>` : '',
    p.perdidas.length ? `<div class="base aviso"><div><b>Competência ${p.perdidas.map(competenciaExibicao).join(', ')} saiu da base</b><small>Ela estava no mesmo arquivo de uma competência substituída. Importe-a de novo se precisar.</small></div></div>` : '',
  ].join('');
  const excluir = (a: Pronto['arquivos'][number]) => `<button type="button" class="btn fantasma excluir so-admin" data-excluir="${esc(a.id)}" data-caminho="${esc(a.caminho)}" data-comps="${esc(a.competencias.map(competenciaExibicao).join(', '))}" aria-label="Excluir ${esc(a.caminho)} da base">Excluir</button>`;
  $('listaBases').innerHTML = trocas + (p.repetidas.length ? p.repetidas.map((r) => `<div class="base aviso"><div><b>Competência ${esc(competenciaExibicao(r.comp))} em mais de um arquivo</b><small>${r.arquivos.map(esc).join(' · ')}. Se forem downloads do mesmo mês em dias diferentes, os registros que mudaram entram duas vezes. Importe só um arquivo por competência.</small></div></div>`).join('') : '')
    + p.arquivos.map((a) => a.duplicadas === a.linhas && a.linhas > 0
    ? `<div class="base aviso"><div><b>${esc(a.caminho)}</b><small>${compsTexto(a)} · mesmo conteúdo de um arquivo já carregado: ${fmt(a.duplicadas)} linhas ignoradas.</small></div>${excluir(a)}</div>`
    : `<div class="base${alertas(a).length ? ' aviso' : ''}"><div><b>${esc(a.caminho)}</b>${a.novo ? ' <span class="selo">novo</span>' : ''}<small><b>${compsTexto(a)}</b> · ${fmt(a.linhas)} linhas${a.duplicadas ? ` · ${fmt(a.duplicadas)} duplicadas ignoradas` : ''}${alertas(a).map((t) => `<br>${esc(t)}`).join('')}</small></div>${excluir(a)}</div>`).join('')
    + `<p class="sub">Base atual: <b>${fmt(p.total)}</b> registros · ${fmt(p.municipios)} municípios · competência ${p.competencias.map(competenciaExibicao).join(', ') || 'não identificada'}.</p>`;
  $('listaColunas').innerHTML = p.colunas.map((c) => `<li><span>${esc(c.rotulo)}</span><b class="${c.ok ? 'ok' : 'falta'}">${c.ok ? 'OK' : 'Ausente'}</b></li>`).join('')
    + `<li><span>CBO com código reconhecido</span><b class="${p.cboReconhecido > 0.99 ? 'ok' : 'falta'}">${pct(p.cboReconhecido, 1)}</b></li>`;
  const faltaSus = p.colunas.find((c) => c.rotulo === 'Atende SUS' && !c.ok);
  $('notaColunas').textContent = faltaSus ? 'Sem a coluna “Atende SUS”, a rede é definida só por município, natureza e gestão.' : 'Todas as colunas usadas para definir a rede estão presentes.';
  $('cartaoColunas').classList.remove('oculto');
  $('btnIrDashboard').classList.remove('oculto');
  $('btnLimparBase').classList.remove('oculto');
  // controles do painel
  $<HTMLSelectElement>('selComp').innerHTML = p.competencias.map((c) => `<option value="${esc(c)}">${esc(competenciaExibicao(c))}</option>`).join('') || '<option value="">—</option>';
  estado.comp = p.competencias[0] ?? '';
  $<HTMLSelectElement>('selMunicipio').innerHTML = '<option value="">Todos os municípios</option>' + (p.listaMunicipios ?? []).map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
  if (estado.municipio && !(p.listaMunicipios ?? []).includes(estado.municipio)) definirMunicipio('');
  $<HTMLSelectElement>('selMunicipio').value = estado.municipio;
  pedirTudo();
}
$('btnIrDashboard').addEventListener('click', () => abrir('dashboard'));

// ---------- dashboard ----------
const NOMES_ESCOPO: Record<string, string> = { rede: 'Rede FMS Niterói', alvo_estadual: 'Vínculos estaduais dos profissionais da rede', estadual: 'Toda a base estadual' };
/** Nome do recorte para os subtítulos, com o município quando há um escolhido. */
const nomeEscopo = () => NOMES_ESCOPO[estado.escopo] + (estado.municipio && estado.escopo !== 'rede' ? ` · ${estado.municipio}` : '');
/** O município vale para todas as telas; no modo Rede ele some, porque a rede já é um município só. */
function definirMunicipio(m: string) {
  estado.municipio = m;
  $<HTMLSelectElement>('selMunicipio').value = m;
  worker.postMessage({ tipo: 'municipio', valor: m });
}
function mudarEscopo(e: string) {
  estado.escopo = e;
  $<HTMLSelectElement>('selEscopo').value = e;
  $('rotMunicipio').classList.toggle('oculto', e === 'rede');
  if (e === 'rede' && estado.municipio) definirMunicipio('');
  pedirTudo();
}
$<HTMLSelectElement>('selEscopo').addEventListener('change', (e) => mudarEscopo((e.target as HTMLSelectElement).value));
$<HTMLSelectElement>('selMunicipio').addEventListener('change', (e) => {
  definirMunicipio((e.target as HTMLSelectElement).value);
  estado.paginaEq = 0; estado.paginaPr = 0; estado.paginaUn = 0;
  pedirTudo();
});
$<HTMLSelectElement>('selComp').addEventListener('change', (e) => { estado.comp = (e.target as HTMLSelectElement).value; pedirTudo(); });
let timerBusca = 0;
$<HTMLInputElement>('buscaEquipe').addEventListener('input', (e) => {
  clearTimeout(timerBusca);
  timerBusca = window.setTimeout(() => { estado.buscaEquipe = (e.target as HTMLInputElement).value; desenharIncompletas(); }, 150);
});

function pedirPainel() {
  if (!estado.pronto) return;
  estado.pedido++;
  $('dashCarregando').classList.remove('oculto');
  // A competência imediatamente anterior que estiver carregada (as competências vêm da mais recente para a mais antiga).
  const anterior = (estado.pronto.competencias ?? []).find((c) => c < estado.comp) ?? '';
  worker.postMessage({ tipo: 'painel', id: estado.pedido, escopo: estado.escopo, comp: estado.comp, anterior });
}

function desenharPainel(p: Painel, ms: number, ant: Anterior | null) {
  if (!estado.pronto) return; // resposta atrasada de uma base que já foi substituída
  $('dashCarregando').classList.add('oculto');
  $('dashVazio').classList.add('oculto');
  $('dashConteudo').classList.remove('oculto');
  $('dashSub').textContent = `${nomeEscopo()} · competência ${competenciaExibicao(estado.comp)}`;
  $('contadorEquipes').textContent = fmt(p.equipesPendentes);
  $('contadorEquipes').classList.toggle('oculto', !p.equipesPendentes);

  const tipos = [p.equipesPendentes, p.vinculosPendentes, p.excessoCarga].filter(Boolean).length;
  $('alerta').classList.toggle('oculto', !tipos);
  $('alertaTexto').innerHTML = `<b>${tipos} tipo${tipos > 1 ? 's' : ''} de pendência</b> ${tipos > 1 ? 'afetam' : 'afeta'} os números desta competência. Resolva antes de exportar relatórios oficiais.`;

  // [título, valor, detalhe, classe, ícone, campo da competência anterior, subir é ruim?]
  const kpis: [string, number, string, string, string, keyof Omit<Anterior, 'comp'>, boolean][] = [
    ['Profissionais (CNS)', p.profissionais, `${fmt(p.registros)} vínculos`, '', ICONE_KPI.prof, 'profissionais', false],
    ['Unidades', p.unidades, estado.escopo !== 'rede' ? `${fmt(p.municipios)} municípios` : p.cnesForaTabela ? `${fmt(p.cnesForaTabela)} fora da Regional_TAB` : 'todas na Regional_TAB', '', ICONE_KPI.unid, 'unidades', false],
    ['Equipes da APS (por INE)', p.equipesAvaliadas, `${fmt(p.equipesClassificadas)} classificadas · ${pct(p.equipesClassificadas, p.equipesAvaliadas)}`, '', ICONE_KPI.equipes, 'equipesAvaliadas', false],
    ['Equipes à classificar', p.equipesPendentes, `${pct(p.equipesPendentes, p.equipesAvaliadas)} das equipes da APS`, 'destaque', ICONE_KPI.pend, 'equipesPendentes', true],
    ['Vínculos à classificar', p.vinculosPendentes, `${pct(p.vinculosPendentes, p.registros)} dos registros`, '', ICONE_KPI.vinc, 'vinculosPendentes', true],
  ];
  $('kpis').innerHTML = kpis.map(([t, v, s, c, ic, campo, ruimSobe]) => `<div class="kpi ${c}"><i class="ico" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ic}</svg></i><span>${t}</span><b>${fmt(v)}</b><small>${esc(s)}</small>${ant ? variacao(v - ant[campo], ruimSobe, ant.comp) : ''}</div>`).join('');

  const max = Math.max(1, ...p.porSituacao.map((x) => x[1]));
  $('barras').innerHTML = p.porSituacao.slice(0, 12).map(([k, v]) => `<div class="barra ${k === 'À CLASSIFICAR' ? 'pend' : ''}"><span>${esc(k)}</span><div class="trilho"><div class="preench" style="width:${((v / max) * 100).toFixed(1)}%"></div></div><b>${fmt(v)}</b></div>`).join('') || '<p class="sub">Nenhuma equipe neste recorte.</p>';

  const motivos = p.motivosIncompletas.slice(0, 2).map(([m, n]) => `${fmt(n)} ${m.toLowerCase()}`).join(' · ');
  const itens: string[] = [];
  if (p.equipesPendentes) itens.push(`<div class="pendencia"><div><b>${fmt(p.equipesPendentes)} equipes incompletas</b><small>${esc(motivos)}</small></div><button type="button" class="link" data-ir-equipes>Ver equipes</button></div>`);
  if (p.vinculosPendentes) itens.push(`<div class="pendencia"><div><b>${fmt(p.vinculosPendentes)} vínculos sem classificação</b><small>${fmt(p.vinculosPendentesTextos)} ${p.vinculosPendentesTextos === 1 ? 'código de vínculo' : 'códigos de vínculo diferentes'}</small></div><button type="button" class="link" data-ir-diag>Resolver no Diagnóstico</button></div>`);
  if (p.excessoCarga) itens.push(`<div class="pendencia"><div><b>${fmt(p.excessoCarga)} possíveis excessos de carga</b><small>acima de 60h em equipes da APS</small></div><button type="button" class="link" data-ir-prof>Conferir</button></div>`);
  $('pendencias').innerHTML = itens.join('') || '<p class="ok">Nenhuma pendência neste recorte.</p>';

  estado.painel = p;
  desenharIncompletas();
  const t = estado.pronto!.tempos;
  $('rodapeDash').textContent = `Base de ${fmt(estado.pronto!.total)} linhas processada em ${(t.total / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s · este painel em ${fmt(ms)} ms · configuração v${estado.pronto!.config.versao} · Fonte: CNES (Elasticnes)`;
}

function desenharIncompletas() {
  const p = estado.painel; if (!p) return;
  const q = estado.buscaEquipe.trim().toLowerCase();
  const lista = q ? p.incompletas.filter((e) => [e.unidade, e.equipe, e.ine, e.municipio, e.sigla].join(' ').toLowerCase().includes(q)) : p.incompletas;
  const mostra = lista.slice(0, 300);
  $('tabelaIncompletas').innerHTML = `<thead><tr><th>Município</th><th>Unidade</th><th>Equipe</th><th>INE</th><th>Tipo</th><th>Membros</th><th>O que falta</th></tr></thead><tbody>`
    + mostra.map((e) => `<tr><td>${esc(e.municipio)}</td><td>${esc(e.unidade)}</td><td>${esc(e.equipe)}</td><td class="num">${esc(e.ine)}</td><td>${esc(e.sigla)}</td><td class="num">${e.membros}</td><td>${esc(e.motivo)}</td></tr>`).join('')
    + `</tbody>`;
  $('notaIncompletas').textContent = lista.length > mostra.length ? `Mostrando ${fmt(mostra.length)} de ${fmt(lista.length)}. Use a busca para encontrar uma equipe.` : `${fmt(lista.length)} equipe(s).`;
}

$('pendencias').addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('[data-ir-diag]')) { abrir('diagnostico'); return; }
  if ((e.target as HTMLElement).closest('[data-ir-prof]')) { estado.filtroPr = { alerta: 'excesso' }; estado.paginaPr = 0; abrir('profissionais'); desenharProfs(); return; }
  if (!(e.target as HTMLElement).closest('[data-ir-equipes]')) return;
  estado.filtro = { situacao: 'À CLASSIFICAR' }; estado.paginaEq = 0;
  abrir('equipes'); desenharEquipes();
});

// ---------- classificar dali mesmo (regras do Diagnóstico) ----------
/** Texto que vira botão para criar ou editar a regra do código (vínculo, CBO ou tipo de equipe). Sem código, fica só o texto. */
function botaoRegra(tipo: 'vinculo' | 'cbo' | 'equipe', codigo: string, html: string, titulo: string) {
  return codigo ? `<button type="button" class="link regra editavel" data-regra="${tipo}|${esc(codigo)}" title="${esc(titulo)}">${html}</button>` : html;
}
document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-regra]'); if (!b) return;
  e.stopPropagation();
  const [tipo, codigo] = b.dataset.regra!.split('|');
  diagnostico.editarCodigo(tipo as 'vinculo' | 'cbo' | 'equipe', codigo);
}, true);

// ---------- ordenar as tabelas pelo cabeçalho ----------
type Tabela = 'eq' | 'pr' | 'un';
/** Coluna e sentido escolhidos em cada tabela (null = a ordem padrão da ferramenta). */
const ordens: Record<Tabela, { chave: string; dir: 1 | -1 } | null> = { eq: null, pr: null, un: null };
/** Ordena a lista pela coluna escolhida. Números comparam como números; textos em ordem alfabética (A-Z do português). */
function ordenar<T>(lista: T[], tabela: Tabela, valor: (x: T, chave: string) => unknown = (x, k) => (x as Record<string, unknown>)[k]): T[] {
  const o = ordens[tabela]; if (!o) return lista;
  return [...lista].sort((a, b) => {
    const x = valor(a, o.chave), y = valor(b, o.chave);
    const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), 'pt-BR', { numeric: true, sensitivity: 'base' });
    return r * o.dir;
  });
}
/** Cabeçalho clicável, com a setinha da coluna ordenada. */
function cab(tabela: Tabela, chave: string, rotulo: string, numero = false) {
  const o = ordens[tabela], ativo = o?.chave === chave;
  const seta = ativo ? (o!.dir > 0 ? '▲' : '▼') : '↕';
  const dica = ativo ? (o!.dir > 0 ? (numero ? 'do menor para o maior' : 'de A a Z') : (numero ? 'do maior para o menor' : 'de Z a A')) : 'clique para ordenar';
  return `<th aria-sort="${ativo ? (o!.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="ordenar${ativo ? ' ativo' : ''}" data-ordem="${tabela}|${chave}|${numero ? 1 : 0}" title="Ordenar por ${esc(rotulo.toLowerCase())}: ${dica}">${esc(rotulo)}<span class="seta" aria-hidden="true">${seta}</span></button></th>`;
}
document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ordem]'); if (!b) return;
  const [tabela, chave, numero] = b.dataset.ordem!.split('|') as [Tabela, string, string];
  const o = ordens[tabela];
  // 1º clique: textos de A a Z, números do maior para o menor; o clique seguinte inverte.
  ordens[tabela] = { chave, dir: o?.chave === chave ? (o.dir === 1 ? -1 : 1) : numero === '1' ? -1 : 1 };
  if (tabela === 'eq') { estado.paginaEq = 0; desenharEquipes(); }
  else if (tabela === 'pr') { estado.paginaPr = 0; desenharProfs(); }
  else { estado.paginaUn = 0; desenharUnidades(); }
});

// ---------- equipes ----------
const POR_PAGINA = 100;
const NOMES_SIT: Record<string, string> = { 'À CLASSIFICAR': 'À classificar', CLASSIFICADA: 'Classificadas', 'NÃO AVALIADA (fora da APS)': 'Fora da APS' };

function pedirEquipes() {
  if (!estado.pronto) return;
  estado.pedidoEq++;
  worker.postMessage({ tipo: 'equipes', id: estado.pedidoEq, escopo: estado.escopo, comp: estado.comp });
}

function opcoes(id: string, valores: string[], todos: string, atual?: string, rotulo: (v: string) => string = (v) => v) {
  const sel = $<HTMLSelectElement>(id);
  sel.innerHTML = `<option value="">${todos}</option>` + valores.map((v) => `<option value="${esc(v)}">${esc(rotulo(v))}</option>`).join('');
  sel.value = atual && valores.includes(atual) ? atual : '';
  return sel.value || undefined;
}

function desenharEquipes() {
  const es = estado.equipes; if (!es) return;
  $('eqVazio').classList.add('oculto'); $('eqConteudo').classList.remove('oculto');
  ($('btnExportarEquipes') as HTMLButtonElement).disabled = false;
  $('eqSub').textContent = `${nomeEscopo()} · competência ${competenciaExibicao(estado.comp)}`;
  const f = estado.filtro;
  const uniq = (k: keyof EquipeLinha) => [...new Set(es.map((e) => String(e[k])))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  f.tipoUnidade = opcoes('fTipoUnidade', uniq('tipoUnidade'), 'Todos', f.tipoUnidade);
  f.sigla = opcoes('fSigla', uniq('sigla'), 'Todos', f.sigla);
  f.situacao = opcoes('fSituacao', ['CLASSIFICADA', 'À CLASSIFICAR', 'NÃO AVALIADA (fora da APS)', ...uniq('situacao').filter((v) => !['À CLASSIFICAR', 'NÃO AVALIADA (fora da APS)'].includes(v))], 'Todas', f.situacao, (v) => NOMES_SIT[v] ?? v);
  $<HTMLInputElement>('fBusca').value = f.busca ?? '';

  const semSit = filtrarEquipes(es, { ...f, situacao: undefined });
  const n = (sit: string) => filtrarEquipes(semSit, { situacao: sit }).length;
  if (f.situacao && !n(f.situacao)) f.situacao = undefined;
  const chips: [string, string, number][] = [['', 'Todas', semSit.length], ['CLASSIFICADA', 'Classificadas', n('CLASSIFICADA')], ['À CLASSIFICAR', 'À classificar', n('À CLASSIFICAR')], ['NÃO AVALIADA (fora da APS)', 'Fora da APS', n('NÃO AVALIADA (fora da APS)')]];
  $('eqResumo').innerHTML = chips.filter(([v, , q]) => !v || q).map(([v, r, q]) => `<button type="button" class="chip" data-situacao="${esc(v)}" aria-pressed="${(f.situacao ?? '') === v}">${r} <b>${fmt(q)}</b></button>`).join('');

  const lista = ordenar(filtrarEquipes(es, f), 'eq');
  const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  estado.paginaEq = Math.min(estado.paginaEq, paginas - 1);
  const pagina = lista.slice(estado.paginaEq * POR_PAGINA, (estado.paginaEq + 1) * POR_PAGINA);
  const selo = (s: string) => `<span class="selo ${s === 'À CLASSIFICAR' ? 'pend' : s.startsWith('NÃO AVALIADA') ? 'fora' : ''}">${esc(NOMES_SIT[s] ?? s)}</span>`;
  $('tabelaEquipes').innerHTML = `<thead><tr>${cab('eq', 'municipio', 'Município')}${cab('eq', 'unidade', 'Unidade')}${cab('eq', 'equipe', 'Equipe')}${cab('eq', 'ine', 'INE')}${cab('eq', 'sigla', 'Tipo')}${cab('eq', 'situacao', 'Situação')}${cab('eq', 'membros', 'Membros', true)}${cab('eq', 'ch', 'CH total', true)}<th>Composição</th></tr></thead><tbody>`
    + pagina.map((e) => `<tr><td>${esc(e.municipio)}</td><td>${esc(e.unidade)}</td><td><button type="button" class="link" data-equipe="${esc(e.chave)}">${esc(e.equipe)}</button></td><td class="num">${esc(e.ine)}</td><td>${botaoRegra('equipe', e.codigoTipo, e.sigla === AC ? '<span class="selo pend">À classificar</span>' : esc(e.sigla), `Classificar o tipo de equipe ${e.codigoTipo}`)}</td><td>${selo(e.situacao)}</td><td class="num">${e.membros}</td><td class="num">${fmt(e.ch)}h</td><td style="min-width:260px">${esc(e.composicao)}</td></tr>`).join('')
    + (pagina.length ? '' : '<tr><td colspan="9" class="sub">Nenhuma equipe com esses filtros.</td></tr>') + '</tbody>';
  $('eqContagem').textContent = lista.length ? `${fmt(estado.paginaEq * POR_PAGINA + 1)}–${fmt(estado.paginaEq * POR_PAGINA + pagina.length)} de ${fmt(lista.length)} equipes` : '0 equipes';
  ($('pgAnterior') as HTMLButtonElement).disabled = estado.paginaEq === 0;
  ($('pgProxima') as HTMLButtonElement).disabled = estado.paginaEq >= paginas - 1;
}

const mudarFiltro = (k: keyof FiltroEquipes, v: string) => { estado.filtro[k] = v || undefined; estado.paginaEq = 0; desenharEquipes(); };
$('fTipoUnidade').addEventListener('change', (e) => mudarFiltro('tipoUnidade', (e.target as HTMLSelectElement).value));
$('fSigla').addEventListener('change', (e) => mudarFiltro('sigla', (e.target as HTMLSelectElement).value));
$('fSituacao').addEventListener('change', (e) => mudarFiltro('situacao', (e.target as HTMLSelectElement).value));
let timerF = 0;
$('fBusca').addEventListener('input', (e) => { clearTimeout(timerF); const v = (e.target as HTMLInputElement).value; timerF = window.setTimeout(() => mudarFiltro('busca', v), 150); });
$('btnLimparFiltros').addEventListener('click', () => { estado.filtro = {}; estado.paginaEq = 0; desenharEquipes(); });
$('eqResumo').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-situacao]'); if (b) mudarFiltro('situacao', b.dataset.situacao ?? ''); });
$('pgAnterior').addEventListener('click', () => { estado.paginaEq--; desenharEquipes(); });
$('pgProxima').addEventListener('click', () => { estado.paginaEq++; desenharEquipes(); });

const dlg = $<HTMLDialogElement>('dlgEquipe');
$('dlgFechar').addEventListener('click', () => dlg.close());
$('tabelaEquipes').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-equipe]'); if (!b) return;
  const eq = estado.equipes?.find((x) => x.chave === b.dataset.equipe); if (!eq) return;
  $('dlgTitulo').textContent = eq.equipe;
  $('dlgSub').textContent = `${eq.unidade} · ${eq.municipio} · INE ${eq.ine} · ${eq.sigla} · ${NOMES_SIT[eq.situacao] ?? eq.situacao} · ${eq.membros} profissionais, ${fmt(eq.ch)}h`;
  $('dlgMotivo').textContent = eq.motivo ? 'O que falta: ' + eq.motivo : '';
  $('dlgMotivo').classList.toggle('oculto', !eq.motivo);
  $('dlgTabela').innerHTML = '<tbody><tr><td class="sub">Carregando…</td></tr></tbody>';
  dlg.showModal();
  worker.postMessage({ tipo: 'equipe', chave: eq.chave });
});
function desenharMembros(ms: { prof: string; cns: string; cat: string; cbo: string; vinRaw: string; vin: string; ch: number }[]) {
  $('dlgTabela').innerHTML = `<thead><tr><th>Profissional</th><th>CNS</th><th>Categoria</th><th>CBO</th><th>Vínculo</th><th>Carga</th></tr></thead><tbody>`
    + ms.map((m) => `<tr><td>${esc(m.prof)}</td><td class="num">${esc(m.cns)}</td><td>${esc(m.cat)}</td><td>${esc(m.cbo)}</td><td title="${esc(m.vinRaw)}">${esc(m.vin)}</td><td class="num">${fmt(m.ch)}h</td></tr>`).join('') + '</tbody>';
}

$('btnExportarEquipes').addEventListener('click', () => {
  const b = $<HTMLButtonElement>('btnExportarEquipes'); b.disabled = true; b.textContent = 'Gerando…';
  worker.postMessage({ tipo: 'exportarEquipes', escopo: estado.escopo, comp: estado.comp, filtro: estado.filtro });
});
function baixar(nome: string, bytes: Uint8Array, tipo = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
  void salvarArquivo(nome, bytes, tipo);
  for (const id of ['btnExportarEquipes', 'btnExportarProf', 'btnExportarUnid']) { const b = $<HTMLButtonElement>(id); b.disabled = false; b.textContent = 'Exportar XLSX'; }
  diagnostico.arquivoPronto();
  evolucao.arquivoPronto();
  redistribuicao.arquivoPronto();
}

// ---------- profissionais ----------
function pedirProfs() {
  if (!estado.pronto) return;
  estado.pedidoPr++;
  worker.postMessage({ tipo: 'profissionais', id: estado.pedidoPr, escopo: estado.escopo, comp: estado.comp });
}

function desenharProfs() {
  const ps = estado.profs; if (!ps) return;
  $('prVazio').classList.add('oculto'); $('prConteudo').classList.remove('oculto');
  ($('btnExportarProf') as HTMLButtonElement).disabled = false;
  $('prSub').textContent = `${nomeEscopo()} · competência ${competenciaExibicao(estado.comp)}`;
  const f = estado.filtroPr;
  const uniq = (k: 'categorias' | 'tiposVinculo') => [...new Set(ps.flatMap((p) => p[k].split(', ')))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  f.categoria = opcoes('pCategoria', uniq('categorias'), 'Todas', f.categoria);
  f.vinculo = opcoes('pVinculo', uniq('tiposVinculo'), 'Todos', f.vinculo);
  $<HTMLInputElement>('pBusca').value = f.busca ?? '';

  const base = filtrarProfissionais(ps, { ...f, alerta: '' });
  const nMult = base.filter((p) => p.multiplo).length, nExc = base.filter((p) => p.excessoAps || p.excessoTotal).length;
  $('contadorProf').textContent = fmt(ps.filter((p) => p.excessoAps || p.excessoTotal).length);
  $('contadorProf').classList.toggle('oculto', !ps.some((p) => p.excessoAps || p.excessoTotal));
  $('prResumo').innerHTML = ([['', 'Todos', base.length], ['multiplo', 'Vínculos múltiplos', nMult], ['excesso', 'Possível excesso de carga', nExc]] as [string, string, number][])
    .map(([v, r, q]) => `<button type="button" class="chip" data-alerta="${v}" aria-pressed="${(f.alerta ?? '') === v}">${r} <b>${fmt(q)}</b></button>`).join('');

  const lista = ordenar(filtrarProfissionais(ps, f), 'pr', (p, k) => k === 'alertas' ? (p.excessoAps ? 2 : 0) + (p.excessoTotal ? 2 : 0) + (p.multiplo ? 1 : 0) : (p as unknown as Record<string, unknown>)[k]);
  const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  estado.paginaPr = Math.min(estado.paginaPr, paginas - 1);
  const pag = lista.slice(estado.paginaPr * POR_PAGINA, (estado.paginaPr + 1) * POR_PAGINA);
  const alertas = (p: ProfissionalLinha) => [
    p.multiplo ? `<span class="selo">${p.unidades > 1 ? `${p.unidades} unidades` : `${p.equipes} equipes`}</span>` : '',
    p.excessoAps ? `<span class="selo alerta">APS ${fmt(p.chAps)}h</span>` : '',
    p.excessoTotal ? `<span class="selo alerta">Estado ${fmt(p.chEstado)}h</span>` : '',
  ].filter(Boolean).join(' ');
  $('tabelaProf').innerHTML = `<thead><tr>${cab('pr', 'nome', 'Profissional')}${cab('pr', 'cns', 'CNS')}${cab('pr', 'categorias', 'Categoria')}${cab('pr', 'tiposVinculo', 'Vínculo')}${cab('pr', 'unidades', 'Unidades', true)}${cab('pr', 'equipes', 'Equipes', true)}${cab('pr', 'ch', 'Carga no recorte', true)}${cab('pr', 'chAps', 'Carga na APS', true)}${cab('pr', 'chEstado', 'Carga no estado', true)}${cab('pr', 'alertas', 'Alertas', true)}</tr></thead><tbody>`
    + pag.map((p) => `<tr><td><button type="button" class="link" data-cns="${esc(p.cns)}">${esc(p.nome)}</button></td><td class="num">${esc(p.cns)}</td><td>${esc(p.categorias)}</td><td>${esc(p.tiposVinculo)}</td><td class="num">${p.unidades}</td><td class="num">${p.equipes}</td><td class="num">${fmt(p.ch)}h</td><td class="num">${fmt(p.chAps)}h</td><td class="num">${fmt(p.chEstado)}h${p.unidadesEstado > p.unidades ? ` <small class="sub">(${p.unidadesEstado} unid.)</small>` : ''}</td><td>${alertas(p)}</td></tr>`).join('')
    + (pag.length ? '' : '<tr><td colspan="10" class="sub">Nenhum profissional com esses filtros.</td></tr>') + '</tbody>';
  $('prContagem').textContent = lista.length ? `${fmt(estado.paginaPr * POR_PAGINA + 1)}–${fmt(estado.paginaPr * POR_PAGINA + pag.length)} de ${fmt(lista.length)} profissionais` : '0 profissionais';
  ($('prAnterior') as HTMLButtonElement).disabled = estado.paginaPr === 0;
  ($('prProxima') as HTMLButtonElement).disabled = estado.paginaPr >= paginas - 1;
}

const mudarFiltroPr = (k: keyof FiltroProfissionais, v: string) => { (estado.filtroPr as Record<string, string | undefined>)[k] = v || undefined; estado.paginaPr = 0; desenharProfs(); };
$('pCategoria').addEventListener('change', (e) => mudarFiltroPr('categoria', (e.target as HTMLSelectElement).value));
$('pVinculo').addEventListener('change', (e) => mudarFiltroPr('vinculo', (e.target as HTMLSelectElement).value));
let timerP = 0;
$('pBusca').addEventListener('input', (e) => { clearTimeout(timerP); const v = (e.target as HTMLInputElement).value; timerP = window.setTimeout(() => mudarFiltroPr('busca', v), 150); });
$('btnLimparProf').addEventListener('click', () => { estado.filtroPr = {}; estado.paginaPr = 0; desenharProfs(); });
$('prResumo').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-alerta]'); if (b) mudarFiltroPr('alerta', b.dataset.alerta ?? ''); });
$('prAnterior').addEventListener('click', () => { estado.paginaPr--; desenharProfs(); });
$('prProxima').addEventListener('click', () => { estado.paginaPr++; desenharProfs(); });

const dlgP = $<HTMLDialogElement>('dlgProf');
$('dlgProfFechar').addEventListener('click', () => dlgP.close());
$('tabelaProf').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-cns]'); if (!b) return;
  const p = estado.profs?.find((x) => x.cns === b.dataset.cns); if (!p) return;
  $('dlgProfTitulo').textContent = p.nome;
  $('dlgProfSub').textContent = `CNS ${p.cns} · ${p.categorias} · ${fmt(p.chEstado)}h em ${p.unidadesEstado} unidade(s) no estado`;
  const avisos = [p.excessoAps && `Carga em equipes da APS do recorte: ${fmt(p.chAps)}h (acima de 60h).`, p.excessoTotal && `Carga somando todos os vínculos no estado: ${fmt(p.chEstado)}h (acima de 168h).`].filter(Boolean);
  $('dlgProfAlerta').textContent = avisos.join(' ');
  $('dlgProfAlerta').classList.toggle('oculto', !avisos.length);
  $('dlgProfTabela').innerHTML = '<tbody><tr><td class="sub">Carregando…</td></tr></tbody>';
  dlgP.showModal();
  profAberto = p.cns;
  worker.postMessage({ tipo: 'profissional', cns: p.cns, comp: estado.comp });
});
let profAberto = '';
function desenharVinculos(vs: { municipio: string; unidade: string; nj: string; cbo: string; cat: string; vin: string; vinRaw: string; equipe: string; eq: string; ch: number; rede: boolean; codVin: string; codCbo: string; codEq: string; pendCbo: boolean }[]) {
  const pend = '<span class="selo pend">À classificar</span>';
  $('dlgProfNota').classList.toggle('oculto', !vs.some((v) => v.codVin || v.codCbo || v.codEq));
  $('dlgProfTabela').innerHTML = `<thead><tr><th>Município</th><th>Unidade</th><th>Natureza</th><th>CBO</th><th>Vínculo</th><th>Equipe</th><th>Carga</th></tr></thead><tbody>`
    + vs.map((v) => `<tr class="${v.rede ? '' : 'fora-rede'}"><td>${esc(v.municipio)}</td><td>${esc(v.unidade)}${v.rede ? ' <span class="selo">rede</span>' : ''}</td><td>${esc(v.nj)}</td>`
      + `<td>${botaoRegra('cbo', v.codCbo, esc(v.cbo) + (v.pendCbo ? ' ' + '<span class="selo pend">sem categoria</span>' : ''), `Classificar a família de CBO ${v.codCbo}`)}</td>`
      + `<td title="${esc(v.vinRaw)}">${botaoRegra('vinculo', v.codVin, v.vin === AC ? pend : esc(v.vin), `Classificar o vínculo ${v.codVin} (${v.vinRaw})`)}</td>`
      + `<td>${esc(v.equipe)}${v.eq && v.eq !== 'SEM EQUIPE' ? ` <small class="sub">${botaoRegra('equipe', v.codEq, v.eq === AC ? pend : esc(v.eq), `Classificar o tipo de equipe ${v.codEq}`)}</small>` : ''}</td><td class="num">${fmt(v.ch)}h</td></tr>`).join('') + '</tbody>';
}
$('btnExportarProf').addEventListener('click', () => {
  const b = $<HTMLButtonElement>('btnExportarProf'); b.disabled = true; b.textContent = 'Gerando…';
  worker.postMessage({ tipo: 'exportarProfissionais', escopo: estado.escopo, comp: estado.comp, filtro: estado.filtroPr });
});

// ---------- Regional_TAB (guardada neste navegador) ----------
const CHAVE_REG = 'cnesGestor.regional.v1', CHAVE_BKP = 'cnesGestor.regional.backup.v1';
const lerJson = <T,>(k: string): T | null => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : null; } catch { return null; } };
const gravarJson = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
interface RegSalva { lista: Unidade[]; salvoEm: string; motivo: string }

function iniciarRegional() {
  const salva = lerJson<RegSalva>(CHAVE_REG);
  estado.regional = salva?.lista?.length ? salva.lista : CONFIG_PADRAO.regional;
  estado.regionalInfo = salva ? `${salva.motivo} em ${new Date(salva.salvoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : 'tabela padrão da versão 28';
  worker.postMessage({ tipo: 'regional', lista: estado.regional });
  desenharRegional();
}
function salvarRegional(lista: Unidade[], motivo: string, aviso?: string) {
  const anterior: RegSalva = { lista: estado.regional, salvoEm: new Date().toISOString(), motivo: estado.regionalInfo };
  const nova: RegSalva = { lista, salvoEm: new Date().toISOString(), motivo };
  const ok = gravarJson(CHAVE_BKP, anterior) && gravarJson(CHAVE_REG, nova);
  estado.regional = lista;
  estado.regionalInfo = `${motivo} em ${new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`;
  worker.postMessage({ tipo: 'regional', lista });
  desenharRegional();
  avisoRegional((aviso ? aviso + ' ' : '') + (estado.pronto ? 'Reprocessando a base…' : '') + (ok ? '' : ' Atenção: o navegador não deixou guardar a tabela; ela vale só até fechar a página.'));
}
function desenharRegional() {
  $('regStatus').textContent = `${fmt(estado.regional.length)} unidades · ${estado.regionalInfo} · guardada ${ONDE_GUARDA}`;
  $('cfgUnidades').textContent = fmt(estado.regional.length);
  $('btnRegDesfazer').classList.toggle('oculto', !lerJson<RegSalva>(CHAVE_BKP));
  $('listaRegionais').innerHTML = [...new Set(estado.regional.map((u) => u.regional).filter(Boolean))].sort().map((r) => `<option value="${esc(r)}">`).join('');
}
function avisoRegional(t: string) { $('regAviso').textContent = t; $('regAviso').classList.toggle('oculto', !t.trim()); }

$('btnRegExportar').addEventListener('click', () => {
  // Texto que começa com = + - @ (ou tab/CR) vira fórmula ao abrir no Excel/LibreOffice: o apóstrofo força texto.
  const q = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const csv = '\uFEFFCNES;Unidade;Regional;Sigla;Tipo\r\n' + estado.regional.map((u) => [u.cnes, u.unidade, u.regional, u.sigla, u.tipo ?? ''].map(q).join(';')).join('\r\n') + '\r\n';
  baixar(`regional_tab_${new Date().toISOString().slice(0, 10)}.csv`, new TextEncoder().encode(csv), 'text/csv;charset=utf-8');
});
$('btnRegImportar').addEventListener('click', () => $<HTMLInputElement>('entradaRegional').click());
$<HTMLInputElement>('entradaRegional').addEventListener('change', (e) => {
  const i = e.target as HTMLInputElement; const a = i.files?.[0]; i.value = '';
  if (!a) return;
  if (!/\.csv$/i.test(a.name)) { avisoRegional('A Regional_TAB é importada em CSV (o mesmo formato do botão Exportar CSV).'); return; }
  worker.postMessage({ tipo: 'importarRegional', arquivo: a });
});
$('btnRegDesfazer').addEventListener('click', () => {
  const b = lerJson<RegSalva>(CHAVE_BKP); if (!b) return;
  salvarRegional(b.lista, 'Alteração desfeita', 'A versão anterior da tabela foi restaurada.');
});
$('btnRegPadrao').addEventListener('click', () => salvarRegional(CONFIG_PADRAO.regional, 'Tabela padrão restaurada', 'A tabela padrão foi restaurada; a anterior pode ser recuperada em “Desfazer”.'));

// ---------- unidades ----------
function pedirUnidades() {
  if (!estado.pronto) return;
  estado.pedidoUn++;
  estado.marcadas.clear();
  worker.postMessage({ tipo: 'unidades', id: estado.pedidoUn, escopo: estado.escopo, comp: estado.comp });
}
function pedirTudo() { pedirPainel(); pedirEquipes(); pedirProfs(); pedirUnidades(); diagnostico.pedir(); evolucao.pedir(); redistribuicao.pedir(); if (estado.pronto) { relatorios.mostrarConteudo(); relatorios.pedir(); } }

/** Valor de cada coluna da tabela de unidades para ordenar (o que aparece na tela). */
const valorUnidade = (u: UnidadeLinha, k: string): unknown => k === 'unidade' ? (u.naTabela ? u.sigla : u.nome) : k === 'regional' ? (u.naTabela ? u.regional : '') : (u as unknown as Record<string, unknown>)[k];

function desenharUnidades() {
  const us = estado.unids; if (!us) return;
  $('unVazio').classList.add('oculto'); $('unConteudo').classList.remove('oculto');
  ($('btnExportarUnid') as HTMLButtonElement).disabled = false;
  $('unSub').textContent = `${nomeEscopo()} · competência ${competenciaExibicao(estado.comp)}`;
  const f = estado.filtroUn;
  f.regional = opcoes('uRegional', [...new Set(us.filter((u) => u.naTabela).map((u) => u.regional))].sort(), 'Todas', f.regional);
  f.tipo = opcoes('uTipo', [...new Set(us.map((u) => u.tipo))].sort(), 'Todos', f.tipo);
  $<HTMLInputElement>('uBusca').value = f.busca ?? '';
  const base = filtrarUnidades(us, { ...f, alerta: '' });
  const n = (a: FiltroUnidades['alerta']) => filtrarUnidades(base, { alerta: a }).length;
  if (f.alerta && !n(f.alerta)) f.alerta = undefined; // o alerta ativo deixou de existir (ex.: depois de cadastrar a unidade)
  const fora = filtrarUnidades(us, { alerta: 'fora' }).length;
  $('contadorUnid').textContent = fmt(fora); $('contadorUnid').classList.toggle('oculto', !fora || estado.escopo !== 'rede');
  $('unResumo').innerHTML = ([['', 'Todas', base.length], ['fora', 'Fora da Regional_TAB', n('fora')], ['tipo', 'Tipo à classificar', n('tipo')], ['baixa', 'Classificadas só pelo nome', n('baixa')]] as [string, string, number][])
    .filter(([v, , q]) => !v || q).map(([v, r, q]) => `<button type="button" class="chip" data-alerta-un="${v}" aria-pressed="${(f.alerta ?? '') === v}">${r} <b>${fmt(q)}</b></button>`).join('');
  const lista = ordenar(filtrarUnidades(us, f), 'un', valorUnidade);
  const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  estado.paginaUn = Math.min(estado.paginaUn, paginas - 1);
  const pag = lista.slice(estado.paginaUn * POR_PAGINA, (estado.paginaUn + 1) * POR_PAGINA);
  const seloTipo = (u: UnidadeLinha) => u.tipo === AC ? '<span class="selo pend editavel">À classificar</span>' : `<b class="editavel">${esc(u.tipo)}</b>`;
  const seloReg = (u: UnidadeLinha) => !u.naTabela ? '<span class="selo fora editavel">fora da tabela</span>' : u.regional === 'SEM REGIONAL' ? '<span class="selo fora editavel">sem regional</span>' : `<span class="editavel">${esc(u.regional)}</span>`;
  // As marcações valem só para o que está na lista atual (mudou o filtro, some o que saiu).
  const naLista = new Set(lista.map((u) => u.cnes));
  for (const c of estado.marcadas) if (!naLista.has(c)) estado.marcadas.delete(c);
  const todasPag = pag.length > 0 && pag.every((u) => estado.marcadas.has(u.cnes));
  $('tabelaUnid').innerHTML = `<thead><tr><th class="marca"><input type="checkbox" id="unMarcarPag" aria-label="Marcar as unidades desta página"${todasPag ? ' checked' : ''}></th>${cab('un', 'municipio', 'Município')}${cab('un', 'cnes', 'CNES')}${cab('un', 'unidade', 'Unidade')}${cab('un', 'regional', 'Regional')}${cab('un', 'tipo', 'Tipo')}${cab('un', 'fonte', 'Fonte')}${cab('un', 'equipes', 'Equipes', true)}${cab('un', 'profissionais', 'Profissionais', true)}${cab('un', 'ch', 'Carga', true)}</tr></thead><tbody>`
    + pag.map((u) => `<tr data-linha="${esc(u.cnes)}"${estado.marcadas.has(u.cnes) ? ' class="marcada"' : ''}><td class="marca"><input type="checkbox" data-marca="${esc(u.cnes)}" aria-label="Marcar ${esc(u.nome)}"${estado.marcadas.has(u.cnes) ? ' checked' : ''}></td><td>${esc(u.municipio)}</td><td class="num">${esc(u.cnes)}</td><td><button type="button" class="link" data-cnes="${esc(u.cnes)}">${esc(u.naTabela ? u.sigla : u.nome)}</button>${u.naTabela && u.sigla !== u.nome ? `<br><small class="sub">${esc(u.nome)}</small>` : ''}</td><td>${seloReg(u)}</td><td>${seloTipo(u)}</td><td><small>${esc(u.fonte)}${u.confianca && u.confianca !== '—' ? ` · ${esc(u.confianca.toLowerCase())}` : ''}</small></td><td class="num">${u.equipes}${u.equipesPendentes ? ` <span class="selo pend">${u.equipesPendentes} pend.</span>` : ''}</td><td class="num">${fmt(u.profissionais)}</td><td class="num">${fmt(u.ch)}h</td></tr>`).join('')
    + (pag.length ? '' : '<tr><td colspan="10" class="sub">Nenhuma unidade com esses filtros.</td></tr>') + '</tbody>';
  desenharLote(lista.length);
  $('unContagem').textContent = lista.length ? `${fmt(estado.paginaUn * POR_PAGINA + 1)}–${fmt(estado.paginaUn * POR_PAGINA + pag.length)} de ${fmt(lista.length)} unidades` : '0 unidades';
  ($('unAnterior') as HTMLButtonElement).disabled = estado.paginaUn === 0;
  ($('unProxima') as HTMLButtonElement).disabled = estado.paginaUn >= paginas - 1;
}
const mudarFiltroUn = (k: keyof FiltroUnidades, v: string) => { (estado.filtroUn as Record<string, string | undefined>)[k] = v || undefined; estado.paginaUn = 0; desenharUnidades(); };
$('uRegional').addEventListener('change', (e) => mudarFiltroUn('regional', (e.target as HTMLSelectElement).value));
$('uTipo').addEventListener('change', (e) => mudarFiltroUn('tipo', (e.target as HTMLSelectElement).value));
let timerU = 0;
$('uBusca').addEventListener('input', (e) => { clearTimeout(timerU); const v = (e.target as HTMLInputElement).value; timerU = window.setTimeout(() => mudarFiltroUn('busca', v), 150); });
$('btnLimparUnid').addEventListener('click', () => { estado.filtroUn = {}; estado.paginaUn = 0; desenharUnidades(); });
$('unResumo').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-alerta-un]'); if (b) mudarFiltroUn('alerta', b.dataset.alertaUn ?? ''); });
$('unAnterior').addEventListener('click', () => { estado.paginaUn--; desenharUnidades(); });
$('unProxima').addEventListener('click', () => { estado.paginaUn++; desenharUnidades(); });
$('btnExportarUnid').addEventListener('click', () => {
  const b = $<HTMLButtonElement>('btnExportarUnid'); b.disabled = true; b.textContent = 'Gerando…';
  worker.postMessage({ tipo: 'exportarUnidades', escopo: estado.escopo, comp: estado.comp, filtro: estado.filtroUn });
});

// ---------- unidades: classificar várias de uma vez ----------
$<HTMLSelectElement>('loteTipo').insertAdjacentHTML('beforeend', TIPOS_UNIDADE.map((t) => `<option value="${t}">${t}</option>`).join(''));
function listaUnFiltrada() { return estado.unids ? ordenar(filtrarUnidades(estado.unids, estado.filtroUn), 'un', valorUnidade) : []; }
function desenharLote(total: number) {
  const n = estado.marcadas.size;
  $('unLote').classList.toggle('oculto', !n);
  $('unDica').classList.toggle('oculto', !!n);
  $('unLoteQtd').textContent = `${fmt(n)} unidade${n > 1 ? 's' : ''} marcada${n > 1 ? 's' : ''}`;
  $('loteTodas').textContent = `Marcar todas as ${fmt(total)} da lista`;
  $('loteTodas').classList.toggle('oculto', n >= total);
}
$('tabelaUnid').addEventListener('change', (e) => {
  const c = e.target as HTMLInputElement;
  const lista = listaUnFiltrada();
  if (c.id === 'unMarcarPag') {
    for (const u of lista.slice(estado.paginaUn * POR_PAGINA, (estado.paginaUn + 1) * POR_PAGINA)) { if (c.checked) estado.marcadas.add(u.cnes); else estado.marcadas.delete(u.cnes); }
    desenharUnidades(); return;
  }
  const cnes = c.dataset.marca; if (!cnes) return;
  if (c.checked) estado.marcadas.add(cnes); else estado.marcadas.delete(cnes);
  c.closest('tr')?.classList.toggle('marcada', c.checked);
  const pag = lista.slice(estado.paginaUn * POR_PAGINA, (estado.paginaUn + 1) * POR_PAGINA);
  $<HTMLInputElement>('unMarcarPag').checked = pag.every((u) => estado.marcadas.has(u.cnes));
  desenharLote(lista.length);
});
$('loteTodas').addEventListener('click', () => { for (const u of listaUnFiltrada()) estado.marcadas.add(u.cnes); desenharUnidades(); });
$('loteLimpar').addEventListener('click', () => { estado.marcadas.clear(); desenharUnidades(); });
$('unLote').addEventListener('submit', (e) => {
  e.preventDefault();
  const regional = $<HTMLInputElement>('loteRegional').value, tipo = $<HTMLSelectElement>('loteTipo').value;
  if (!regional.trim() && !tipo) { avisoRegional('Escolha a regional, o tipo ou os dois antes de aplicar.'); $('cartaoRegional').scrollIntoView({ behavior: 'smooth' }); return; }
  const marcadas = (estado.unids ?? []).filter((u) => estado.marcadas.has(u.cnes));
  const r = classificarEmLote(estado.regional, marcadas.map((u) => ({ cnes: u.cnes, nome: u.nome, tipoAtual: u.tipo })), { regional, tipo });
  const partes = [regional.trim() && `regional ${regional.trim().toUpperCase()}`, tipo && `tipo ${tipo}`].filter(Boolean).join(' e ');
  salvarRegional(r.lista, `${fmt(marcadas.length)} unidades classificadas em lote`,
    `${fmt(marcadas.length)} unidade${marcadas.length > 1 ? 's' : ''} com ${partes}${r.novas ? ` (${fmt(r.novas)} entraram na Regional_TAB)` : ''}. Dá para voltar em “Desfazer última alteração”.`);
  estado.marcadas.clear();
  $<HTMLInputElement>('loteRegional').value = ''; $<HTMLSelectElement>('loteTipo').value = '';
  desenharUnidades();
  $('cartaoRegional').scrollIntoView({ behavior: 'smooth' });
});

const dlgU = $<HTMLDialogElement>('dlgUnid');
$<HTMLSelectElement>('rTipo').insertAdjacentHTML('beforeend', TIPOS_UNIDADE.map((t) => `<option value="${t}">${t}</option>`).join(''));
let unidadeAberta: UnidadeLinha | null = null;
$('dlgUnidFechar').addEventListener('click', () => dlgU.close());
$('tabelaUnid').addEventListener('click', (e) => {
  const alvo = e.target as HTMLElement;
  if (alvo.closest('input[type=checkbox]')) return; // marcar não abre a unidade
  const b = alvo.closest<HTMLElement>('[data-cnes], [data-linha]'); if (!b) return;
  if (b.tagName === 'TR' && alvo.closest('td.marca')) { const c = b.querySelector<HTMLInputElement>('[data-marca]'); if (c) { c.checked = !c.checked; c.dispatchEvent(new Event('change', { bubbles: true })); } return; }
  abrirUnidade(b.dataset.cnes ?? b.dataset.linha ?? '');
});
function abrirUnidade(cnes: string) {
  const u = estado.unids?.find((x) => x.cnes === cnes); if (!u) return;
  unidadeAberta = u;
  const reg = estado.regional.find((r) => r.cnes === u.cnes);
  $('dlgUnidTitulo').textContent = u.naTabela ? `${u.sigla} · ${u.nome}` : u.nome;
  $('dlgUnidSub').textContent = `CNES ${u.cnes} · ${u.municipio} · ${u.tipo === AC ? 'tipo à classificar' : 'tipo ' + u.tipo} · ${fmt(u.profissionais)} profissionais · ${u.equipes} equipes`;
  $('dlgUnidMotivo').textContent = `Classificação: ${u.fonte}${u.confianca && u.confianca !== '—' ? ` (confiança ${u.confianca.toLowerCase()})` : ''}. ${u.motivo}.`;
  $<HTMLInputElement>('rUnidade').value = reg?.unidade ?? u.nome;
  $<HTMLInputElement>('rSigla').value = reg?.sigla ?? '';
  $<HTMLInputElement>('rRegional').value = reg?.regional ?? '';
  // Unidade nova na tabela: já vem com o tipo que a ferramenta deduziu, para não perder a classificação.
  $<HTMLSelectElement>('rTipo').value = reg ? reg.tipo ?? '' : TIPOS_UNIDADE.includes(u.tipo) ? u.tipo : '';
  $('rSalvar').textContent = reg ? 'Salvar alterações' : 'Cadastrar na Regional_TAB';
  $('rRemover').classList.toggle('oculto', !reg);
  $('dlgUnidEquipes').innerHTML = '<tbody><tr><td class="sub">Carregando…</td></tr></tbody>'; $('dlgUnidCats').innerHTML = '';
  dlgU.showModal();
  worker.postMessage({ tipo: 'unidade', cnes: u.cnes, comp: estado.comp });
}
$('formRegional').addEventListener('submit', (e) => {
  e.preventDefault(); if (!unidadeAberta) return;
  const u = limparUnidade({ cnes: unidadeAberta.cnes, unidade: $<HTMLInputElement>('rUnidade').value, sigla: $<HTMLInputElement>('rSigla').value, regional: $<HTMLInputElement>('rRegional').value, tipo: $<HTMLSelectElement>('rTipo').value });
  if (!u) return;
  const existe = estado.regional.some((r) => r.cnes === u.cnes);
  const nome = u.sigla || u.unidade || u.cnes;
  salvarRegional(existe ? estado.regional.map((r) => (r.cnes === u.cnes ? u : r)) : [...estado.regional, u], existe ? `${nome} alterada` : `${nome} cadastrada`, existe ? `${nome} foi alterada na Regional_TAB.` : `${nome} foi cadastrada na Regional_TAB.`);
  dlgU.close();
});
$('rRemover').addEventListener('click', () => {
  if (!unidadeAberta) return;
  const r = estado.regional.find((x) => x.cnes === unidadeAberta!.cnes);
  salvarRegional(estado.regional.filter((x) => x.cnes !== unidadeAberta!.cnes), `${r?.sigla ?? unidadeAberta.cnes} removida`, `${r?.sigla ?? unidadeAberta.cnes} foi removida da Regional_TAB; é possível desfazer.`);
  dlgU.close();
});
function desenharUnidade(m: { equipes: { equipe: string; ine: string; sigla: string; situacao: string; membros: number; ch: number }[]; categorias: [string, number][] }) {
  $('dlgUnidEquipes').innerHTML = m.equipes.length
    ? `<thead><tr><th>Equipe</th><th>INE</th><th>Tipo</th><th>Situação</th><th>Membros</th><th>Carga</th></tr></thead><tbody>` + m.equipes.map((e) => `<tr><td>${esc(e.equipe)}</td><td class="num">${esc(e.ine)}</td><td>${esc(e.sigla)}</td><td>${e.situacao === AC ? '<span class="selo pend">À classificar</span>' : esc(e.situacao)}</td><td class="num">${e.membros}</td><td class="num">${fmt(e.ch)}h</td></tr>`).join('') + '</tbody>'
    : '<tbody><tr><td class="sub">Nenhuma equipe nesta unidade.</td></tr></tbody>';
  $('dlgUnidCats').innerHTML = m.categorias.map(([c, n]) => `<li><span>${esc(c)}</span><b>${fmt(n)}</b></li>`).join('');
}

// ---------- relatórios ----------
const relatorios = iniciarRelatorios({
  worker, esc, fmt,
  pronto: () => !!estado.pronto,
  escopo: () => estado.escopo,
  comp: () => estado.comp,
  setEscopo: (e) => mudarEscopo(e),
  carimbo: () => relatoriosCarimbo(),
  temVariasComps: () => (estado.pronto?.competencias.length ?? 0) > 1,
});

function relatoriosCarimbo(): Record<string, string> {
  return {
    'Configuração': `v${CONFIG_PADRAO.versao} (padrão de ${CONFIG_PADRAO.data})`,
    'Regras da GTIR': diagnostico.regras().length ? `${diagnostico.regras().length} regra(s) · ${diagnostico.info()}` : 'nenhuma regra além da configuração padrão',
    'Regional_TAB': `${estado.regional.length} unidades · ${estado.regionalInfo}`,
    'Recorte da rede': configuracoes.redeInfo(),
    'Gerado em': new Date().toLocaleString('pt-BR'),
    'Ferramenta': 'CNES Gestor 2.0',
  };
}

// ---------- diagnóstico ----------
const diagnostico = iniciarDiagnostico({
  worker, esc, fmt,
  pronto: () => !!estado.pronto,
  escopo: () => estado.escopo,
  comp: () => estado.comp,
  nomeEscopo,
  irEquipesPendentes: () => { estado.filtro = { situacao: 'À CLASSIFICAR' }; estado.paginaEq = 0; abrir('equipes'); desenharEquipes(); },
  irUnidades: (alerta) => { estado.filtroUn = { alerta }; estado.paginaUn = 0; abrir('unidades'); desenharUnidades(); },
});

// ---------- evolução ----------
const evolucao = iniciarEvolucao({
  worker, esc, fmt,
  pronto: () => !!estado.pronto,
  escopo: () => estado.escopo,
  competencias: () => estado.pronto?.competencias ?? [],
  nomeEscopo,
});

// ---------- redistribuição ----------
const redistribuicao = iniciarRedistribuicao({
  worker, esc, fmt,
  pronto: () => !!estado.pronto,
  escopo: () => estado.escopo,
  comp: () => estado.comp,
  nomeEscopo,
  abrirEquipe: (chave, titulo, sub) => {
    $('dlgTitulo').textContent = titulo; $('dlgSub').textContent = sub;
    $('dlgMotivo').classList.add('oculto');
    $('dlgTabela').innerHTML = '<tbody><tr><td class="sub">Carregando…</td></tr></tbody>';
    dlg.showModal();
    worker.postMessage({ tipo: 'equipe', chave });
  },
  irConfiguracoes: () => abrir('configuracoes'),
  carimbo: () => relatoriosCarimbo(),
});

// ---------- configurações ----------
const configuracoes = iniciarConfiguracoes({
  worker, esc, fmt,
  pronto: () => !!estado.pronto,
  comp: () => estado.comp,
  regras: () => diagnostico.regras(),
  regional: () => estado.regional,
  editarRegra: (tipo, codigo) => diagnostico.editarCodigo(tipo, codigo),
  logoMudou: () => relatorios.logoMudou(),
  baseGuardada: () => estado.baseGuardada,
});

// ---------- mensagens do worker ----------
worker.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (relatorios.onMensagem(m) || diagnostico.onMensagem(m) || configuracoes.onMensagem(m) || evolucao.onMensagem(m) || redistribuicao.onMensagem(m)) return;
  if (m.tipo === 'progresso') desenharEtapas(m.etapa, m.total ? m.feito / m.total : 0);
  else if (m.tipo === 'limpo') location.reload(); // a base só existe na memória; regras e Regional_TAB continuam guardadas
  else if (m.tipo === 'pronto') {
    estado.pronto = m as Pronto; desenharImportado(m as Pronto);
    $<HTMLButtonElement>('btnLimparBase').disabled = false;
    if (m.excluido) $('textoProgresso').textContent = 'Arquivo excluído da base';
    if (m.restaurado) { $('textoProgresso').textContent = 'Base guardada recuperada'; if (estado.pagina === 'importar') abrir('dashboard'); }
  }
  else if (m.tipo === 'restaurando') {
    $('cartaoProgresso').classList.remove('oculto');
    $('textoProgresso').textContent = `Recuperando a base guardada ${ONDE_GUARDA} (${m.arquivos} arquivo${m.arquivos > 1 ? 's' : ''})…`;
    desenharEtapas('leitura', 0);
  }
  else if (m.tipo === 'semBaseGuardada') { /* primeira vez ou base limpa: nada a fazer */ }
  else if (m.tipo === 'guardando') $('statusGuardado').textContent = `Guardando a base ${ONDE_GUARDA}…`;
  else if (m.tipo === 'guardado') {
    estado.baseGuardada = m.erro ? '' : `${[...m.competencias].sort().map(competenciaExibicao).join(', ')} · ${(m.bytes / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
    $('statusGuardado').textContent = m.erro
      ? `Não foi possível guardar a base ${ONDE_GUARDA} (${m.erro}). Ela vale até fechar a página${document.body.classList.contains('em-linha') ? ', e o resto da equipe continua vendo a base anterior' : ''}.`
      : `Guardada ${ONDE_GUARDA}: ${m.arquivos} arquivo${m.arquivos > 1 ? 's' : ''}, competência${m.competencias.length > 1 ? 's' : ''} ${m.competencias.map(competenciaExibicao).join(', ')}, ${(m.bytes / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB compactados. Volta sozinha ao abrir a página.`;
  }
  else if (m.tipo === 'painel' && m.id === estado.pedido) desenharPainel(m.painel, m.ms, m.anterior ?? null);
  else if (m.tipo === 'equipes' && m.id === estado.pedidoEq) { estado.equipes = m.equipes; desenharEquipes(); }
  else if (m.tipo === 'equipe') desenharMembros(m.membros);
  else if (m.tipo === 'profissionais' && m.id === estado.pedidoPr) { estado.profs = m.profissionais; desenharProfs(); }
  else if (m.tipo === 'profissional') desenharVinculos(m.vinculos);
  else if (m.tipo === 'unidades' && m.id === estado.pedidoUn) { estado.unids = m.unidades; desenharUnidades(); }
  else if (m.tipo === 'unidade') desenharUnidade(m);
  else if (m.tipo === 'reprocessado' && m.origem === 'regras') {
    pedirTudo();
    if (dlgP.open && profAberto) worker.postMessage({ tipo: 'profissional', cns: profAberto, comp: estado.comp }); // a janela mostra a classificação nova
    diagnostico.reprocessado(m.ms); if (estado.pagina === 'configuracoes') configuracoes.regrasMudaram();
  }
  else if (m.tipo === 'reprocessado' && m.origem === 'rede') { pedirTudo(); configuracoes.reprocessado(m.ms); }
  else if (m.tipo === 'reprocessado') { pedirTudo(); avisoRegional(`${$('regAviso').textContent!.replace(' Reprocessando a base…', '')} Base reprocessada em ${(m.ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s.`); }
  else if (m.tipo === 'regionalImportada') {
    if (!m.unidades.length) avisoRegional(`Nenhuma unidade válida em ${m.nome}. Confira se há uma coluna CNES.`);
    else salvarRegional(m.unidades, `Importada de ${m.nome}`, `${fmt(m.unidades.length)} unidades importadas${m.ignoradas ? `, ${m.ignoradas} linhas sem CNES ignoradas` : ''}${m.duplicadas ? `, ${m.duplicadas} CNES repetidos (ficou a última linha)` : ''}. A tabela anterior pode ser recuperada em “Desfazer”.`);
  }
  else if (m.tipo === 'arquivo') baixar(m.nome, m.bytes);
  else if (m.tipo === 'erro') {
    document.querySelectorAll<HTMLButtonElement>('#listaBases [data-excluir], #btnLimparBase').forEach((x) => { x.disabled = false; if (x.dataset.excluir) x.textContent = 'Excluir'; });
    mostrarErro('Não foi possível processar: ' + m.mensagem); $('dashCarregando').classList.add('oculto'); }
};
worker.onerror = (e) => mostrarErro('Erro no processamento: ' + e.message);

iniciarRegional();
abrir('importar');
worker.postMessage({ tipo: 'restaurar' }); // depois da Regional_TAB e das regras, para classificar com elas
