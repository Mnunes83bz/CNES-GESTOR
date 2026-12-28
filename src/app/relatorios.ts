// Tela Relatórios: montagem por clique ou arraste, filtros por valor, detalhe de cada número,
// modelos prontos e salvos, exportação XLSX e PDF.
import { CAMPOS, logoValido, MEDIDAS, medidasDe, modeloValido, MODELOS_PRONTOS, ROTULO_CAMPO, semValoresPessoais, usaPessoais, type CampoId, type Definicao, type MedidaId, type Modelo, type Resultado } from '../core/relatorio';
import { norm } from '../core/normalizar';
import { SETOR } from '../exportar/xlsx';
import { logoParaXlsx } from './logoXlsx';
import { noVisualizador, salvarArquivo } from './salvar';

export interface Contexto {
  worker: Worker;
  esc: (s: unknown) => string;
  fmt: (n: number) => string;
  pronto: () => boolean;
  escopo: () => string;
  comp: () => string;
  setEscopo: (e: string) => void;
  carimbo: () => Record<string, string>;
  temVariasComps: () => boolean;
}

type Zona = 'linhas' | 'colunas' | 'filtros';
interface Opcoes { percentual: 'valor' | 'linha' | 'coluna' | 'total'; ordem: 'natural' | 'maior' | 'menor'; top: number; comps: 'sel' | 'todas' }
interface ModeloSalvo extends Definicao { id: string; nome: string; escopo?: string; opcoes?: Partial<Opcoes>; descricao?: string }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const CHAVE_MODELOS = 'cnesGestor.modelos.v1', CHAVE_LOGO = 'cnesGestor.logo.v1';
const POR_PAGINA = 200;
/** Valores desenhados de uma vez na janela do filtro: por nome são dezenas de milhares e travariam a tela. */
const MAX_VALORES_FILTRO = 500;
const rotMed = (m: MedidaId) => MEDIDAS.find((x) => x.id === m)!.rotulo;

export function iniciarRelatorios(ctx: Contexto) {
  const { esc, fmt, worker } = ctx;
  const st = {
    def: { linhas: ['regional'], colunas: ['categoria'], filtros: {}, medida: 'profissionais' } as Definicao,
    op: { percentual: 'valor', ordem: 'natural', top: 0, comps: 'sel' } as Opcoes,
    modelo: 'p1',
    res: null as Resultado | null,
    // Com várias medidas: a medida e a coluna de origem de cada coluna da tabela (-1 = total).
    medidaCol: null as MedidaId[] | null,
    origemCol: null as number[] | null,
    contexto: '',
    pagina: 0,
    pedido: 0,
    filtroAberto: null as CampoId | null,
    valores: [] as [string, number][],
    marcados: new Set<string>(),
    detalhePedido: null as { linha: string[] | null; coluna: string[] | null; titulo: string; medida: MedidaId } | null,
  };

  // ---------- modelos ----------
  // A lista pode vir da configuração compartilhada da equipe: só entram modelos com campos e medidas conhecidos.
  const lerSalvos = (): ModeloSalvo[] => {
    try {
      const j: unknown = JSON.parse(localStorage.getItem(CHAVE_MODELOS) || '[]');
      return (Array.isArray(j) ? j : []).filter(modeloValido).map((m: ModeloSalvo) => ({ ...m, id: String(m.id ?? ''), filtros: m.filtros ?? {} }));
    } catch { return []; }
  };
  const gravarSalvos = (ms: ModeloSalvo[]) => { try { localStorage.setItem(CHAVE_MODELOS, JSON.stringify(ms.map(semValoresPessoais))); return true; } catch { return false; } };
  const todosModelos = (): (Modelo | ModeloSalvo)[] => [...MODELOS_PRONTOS, ...lerSalvos()];

  function popularModelos() {
    const grupos = new Map<string, (Modelo | ModeloSalvo)[]>();
    for (const m of MODELOS_PRONTOS) { if (!grupos.has(m.grupo)) grupos.set(m.grupo, []); grupos.get(m.grupo)!.push(m); }
    const salvos = lerSalvos();
    $<HTMLSelectElement>('relModelo').innerHTML = '<option value="">Personalizado (montagem livre)</option>'
      + [...grupos.entries()].map(([g, ms]) => `<optgroup label="${esc(g)}">${ms.map((m) => `<option value="${esc(m.id)}">${esc(m.nome)}</option>`).join('')}</optgroup>`).join('')
      + (salvos.length ? `<optgroup label="Meus modelos">${salvos.map((m) => `<option value="${esc(m.id)}">${esc(m.nome)}</option>`).join('')}</optgroup>` : '');
    $<HTMLSelectElement>('relModelo').value = st.modelo;
    const atual = todosModelos().find((m) => m.id === st.modelo);
    $('relModeloDescr').textContent = atual ? (atual.descricao ?? 'Modelo salvo por você.') + (atual.escopo ? ` Usa o modo “${atual.escopo === 'alvo_estadual' ? 'Vínculos estaduais da rede' : atual.escopo === 'estadual' ? 'Toda a base estadual' : 'Rede FMS Niterói'}”.` : '') : 'Montagem livre: escolha os campos abaixo.';
    $('relExcluirModelo').classList.toggle('oculto', !salvos.some((m) => m.id === st.modelo));
  }
  function aplicarModelo(id: string) {
    st.modelo = id;
    const m = todosModelos().find((x) => x.id === id);
    if (m) {
      st.def = { linhas: [...m.linhas], colunas: [...m.colunas], filtros: JSON.parse(JSON.stringify(m.filtros)), medida: m.medida, outrasMedidas: [...(m.outrasMedidas ?? [])] };
      st.op = { percentual: 'valor', ordem: 'natural', top: 0, comps: m.colunas.includes('comp') || m.linhas.includes('comp') ? 'todas' : 'sel', ...((m as ModeloSalvo).opcoes ?? {}) };
      if (m.escopo && m.escopo !== ctx.escopo()) ctx.setEscopo(m.escopo);
    }
    popularModelos(); desenharMontagem(); pedir();
  }
  $('relModelo').addEventListener('change', (e) => aplicarModelo((e.target as HTMLSelectElement).value));
  $('relSalvarModelo').addEventListener('click', () => {
    const atual = todosModelos().find((m) => m.id === st.modelo);
    const nome = (window.prompt?.('Nome do modelo:', atual && lerSalvos().some((s) => s.id === atual.id) ? atual.nome : titulo()) ?? '').trim();
    if (!nome) return;
    const salvos = lerSalvos().filter((m) => m.nome !== nome);
    const novo: ModeloSalvo = { id: 'm' + Date.now(), nome, ...JSON.parse(JSON.stringify(st.def)), escopo: ctx.escopo(), opcoes: { ...st.op } };
    gravarSalvos([...salvos, novo]); st.modelo = novo.id; popularModelos();
    if ((['profNome', 'profCns'] as CampoId[]).some((c) => st.def.filtros[c]?.length)) aviso('O modelo foi salvo sem os nomes e CNS escolhidos no filtro, porque os modelos são compartilhados. Ao abrir o modelo, escolha as pessoas de novo.');
  });
  $('relExcluirModelo').addEventListener('click', () => {
    gravarSalvos(lerSalvos().filter((m) => m.id !== st.modelo)); st.modelo = ''; popularModelos();
  });
  $('relExportarModelos').addEventListener('click', () => {
    const json = JSON.stringify({ tipo: 'cnes-gestor-modelos', versao: 1, exportadoEm: new Date().toISOString(), modelos: lerSalvos() }, null, 2);
    baixarArquivo(`modelos_relatorios_${new Date().toISOString().slice(0, 10)}.json`, new TextEncoder().encode(json), 'application/json');
  });
  $('relImportarModelos').addEventListener('click', () => $<HTMLInputElement>('entradaModelos').click());
  $<HTMLInputElement>('entradaModelos').addEventListener('change', async (e) => {
    const i = e.target as HTMLInputElement; const a = i.files?.[0]; i.value = ''; if (!a) return;
    try {
      const j = JSON.parse(await a.text());
      const validos = (Array.isArray(j?.modelos) ? j.modelos : []).filter(modeloValido);
      const nomes = new Set(validos.map((m: ModeloSalvo) => m.nome));
      gravarSalvos([...lerSalvos().filter((m) => !nomes.has(m.nome)), ...validos.map((m: ModeloSalvo, k: number) => ({ ...m, filtros: m.filtros ?? {}, id: 'm' + Date.now() + k }))]);
      popularModelos();
      aviso(`${validos.length} modelo(s) importado(s) de ${a.name}.`);
    } catch { aviso(`Não foi possível ler ${a.name}. Use um arquivo gerado por “Exportar modelos”.`); }
  });

  // ---------- montagem ----------
  // Um campo fica em Linhas ou em Colunas (não nos dois), e pode estar também em Filtros:
  // ex.: CBO nas colunas e filtrado para mostrar só alguns códigos.
  const usados = () => new Set<CampoId>([...st.def.linhas, ...st.def.colunas, ...(Object.keys(st.def.filtros) as CampoId[])]);
  const emEixo = () => new Set<CampoId>([...st.def.linhas, ...st.def.colunas]);
  const emFiltro = () => new Set<CampoId>(Object.keys(st.def.filtros) as CampoId[]);
  function desenharMontagem() {
    const u = usados();
    $('relPaleta').innerHTML = CAMPOS.map((c) => `<span class="campo ${emEixo().has(c.id) && emFiltro().has(c.id) ? 'usado' : ''}" draggable="true" data-campo="${c.id}"><small>${esc(c.grupo)}</small>${esc(c.rotulo)}</span>`).join('');
    const chip = (c: CampoId, z: Zona, k: number, n: number) => {
      const vals = z === 'filtros' ? st.def.filtros[c] ?? [] : [];
      return `<span class="chip-campo ${z === 'filtros' ? 'filtro' : ''}" draggable="true" data-campo="${esc(c)}" data-de="${z}" ${z === 'filtros' ? `data-abrir="${esc(c)}" role="button" tabindex="0" title="Escolher valores"` : ''}>${esc(ROTULO_CAMPO[c])}${z === 'filtros' ? `: <span class="valores">${vals.length ? esc(vals.length > 3 ? `${vals.length} valores (${vals.slice(0, 2).join(', ')}…)` : vals.join(', ')) : 'escolher valores'}</span>` : ''}`
        + (z !== 'filtros' ? `<button type="button" data-filtrar="${esc(c)}" class="${st.def.filtros[c]?.length ? 'filtrado' : ''}" aria-label="Filtrar valores de ${esc(ROTULO_CAMPO[c])}" title="${st.def.filtros[c]?.length ? `Filtrado: ${esc(st.def.filtros[c]!.slice(0, 50).join(', '))}${st.def.filtros[c]!.length > 50 ? '…' : ''}` : 'Filtrar valores'}">⛉${st.def.filtros[c]?.length ? `<small>${st.def.filtros[c]!.length}</small>` : ''}</button>` : '')
        + (z !== 'filtros' && k > 0 ? `<button type="button" data-mover="${esc(c)}" data-zona="${z}" data-dir="-1" aria-label="Mover ${esc(ROTULO_CAMPO[c])} para antes">◀</button>` : '')
        + (z !== 'filtros' && k < n - 1 ? `<button type="button" data-mover="${esc(c)}" data-zona="${z}" data-dir="1" aria-label="Mover ${esc(ROTULO_CAMPO[c])} para depois">▶</button>` : '')
        + `<button type="button" data-tirar="${esc(c)}" data-zona="${z}" aria-label="Tirar ${esc(ROTULO_CAMPO[c])}">✕</button></span>`;
    };
    $('zonaLinhas').innerHTML = st.def.linhas.map((c, k) => chip(c, 'linhas', k, st.def.linhas.length)).join('') || '<span class="sub">Nenhum campo: uma linha só</span>';
    $('zonaColunas').innerHTML = st.def.colunas.map((c, k) => chip(c, 'colunas', k, st.def.colunas.length)).join('') || '<span class="sub">Nenhum campo: uma coluna só</span>';
    $('zonaFiltros').innerHTML = (Object.keys(st.def.filtros) as CampoId[]).map((c, k, a) => chip(c, 'filtros', k, a.length)).join('') || '<span class="sub">Sem filtros</span>';
    document.querySelectorAll<HTMLSelectElement>('[data-add]').forEach((s) => {
      const ja = s.dataset.add === 'filtros' ? emFiltro() : emEixo();
      s.innerHTML = '<option value="">+ Adicionar</option>' + CAMPOS.filter((c) => !ja.has(c.id)).map((c) => `<option value="${c.id}">${esc(c.rotulo)}</option>`).join('');
    });
    $<HTMLSelectElement>('relMedida').value = st.def.medida;
    const ms = medidasDe(st.def);
    $('relMedidasExtra').innerHTML = ms.slice(1).map((m) => `<span class="chip-campo">${esc(rotMed(m))}<button type="button" data-tirar-medida="${esc(m)}" aria-label="Tirar ${esc(rotMed(m))}">✕</button></span>`).join('');
    $<HTMLSelectElement>('relAddMedida').innerHTML = '<option value="">+ Outra medida</option>' + MEDIDAS.filter((m) => !ms.includes(m.id)).map((m) => `<option value="${m.id}">${esc(m.rotulo)}</option>`).join('');
    const multi = ms.length > 1;
    const sp = $<HTMLSelectElement>('relPercentual');
    sp.disabled = multi; if (multi) { st.op.percentual = 'valor'; sp.title = 'Com mais de uma medida, a tabela mostra só valores.'; } else sp.title = '';
    $<HTMLSelectElement>('relPercentual').value = st.op.percentual;
    $<HTMLSelectElement>('relOrdem').value = st.op.ordem;
    $<HTMLSelectElement>('relTop').value = String(st.op.top);
    $<HTMLSelectElement>('relComps').value = st.op.comps;
    $('relRegra').textContent = ms.length > 1
      ? 'Como é contado: ' + ms.map((m) => `${rotMed(m)}: ${MEDIDAS.find((x) => x.id === m)!.regra}`).join(' ') + ' Cada medida segue a sua regra; os totais de cada uma são recontados.'
      : 'Como é contado: ' + MEDIDAS.find((m) => m.id === st.def.medida)!.regra;
  }
  $<HTMLSelectElement>('relMedida').innerHTML = MEDIDAS.map((m) => `<option value="${m.id}">${esc(m.rotulo)}</option>`).join('');

  /** Tira o campo de uma zona (ou de todas, sem zona). */
  function tirar(c: CampoId, z?: Zona) {
    if (!z || z !== 'filtros') { st.def.linhas = st.def.linhas.filter((x) => x !== c); st.def.colunas = st.def.colunas.filter((x) => x !== c); }
    if (!z || z === 'filtros') { const f = { ...st.def.filtros }; delete f[c]; st.def.filtros = f; }
  }
  /** Linhas e Colunas se excluem; Filtros convive com qualquer uma das duas. */
  function colocar(c: CampoId, z: Zona, pos?: number, de?: Zona) {
    const filtroAntes = st.def.filtros[c];
    if (z === 'filtros') {
      if (de && de !== 'filtros') tirar(c, de); // arrastou do eixo para Filtros: muda de lugar
      st.def.filtros = { ...st.def.filtros, [c]: filtroAntes ?? [] };
    } else {
      tirar(c, 'linhas');
      if (de === 'filtros') tirar(c, 'filtros');
      const arr = st.def[z]; arr.splice(pos ?? arr.length, 0, c);
    }
    alterou();
    if (z === 'filtros' && !filtroAntes?.length) abrirFiltro(c);
  }
  function alterou() { st.modelo = ''; st.pagina = 0; popularModelos(); desenharMontagem(); pedir(); }

  document.querySelectorAll<HTMLSelectElement>('[data-add]').forEach((s) => s.addEventListener('change', () => { if (s.value) colocar(s.value as CampoId, s.dataset.add as Zona); }));
  $('relConteudo').addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const tb = t.closest<HTMLElement>('[data-tirar]');
    if (tb) { tirar(tb.dataset.tirar as CampoId, tb.dataset.zona as Zona); alterou(); return; }
    const fl = t.closest<HTMLElement>('[data-filtrar]');
    if (fl) { abrirFiltro(fl.dataset.filtrar as CampoId); return; }
    const mv = t.closest<HTMLElement>('[data-mover]');
    if (mv) {
      const z = mv.dataset.zona as 'linhas' | 'colunas', c = mv.dataset.mover as CampoId, arr = st.def[z], i = arr.indexOf(c), j = i + Number(mv.dataset.dir);
      [arr[i], arr[j]] = [arr[j], arr[i]]; alterou(); return;
    }
    const ab = t.closest<HTMLElement>('[data-abrir]');
    if (ab) abrirFiltro(ab.dataset.abrir as CampoId);
  });
  $('relConteudo').addEventListener('keydown', (e) => {
    const ab = (e.target as HTMLElement).closest<HTMLElement>('[data-abrir]');
    if (ab && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); abrirFiltro(ab.dataset.abrir as CampoId); }
  });
  // arrastar
  document.addEventListener('dragstart', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-campo]');
    if (el && $('relConteudo').contains(el)) e.dataTransfer?.setData('text/plain', el.dataset.campo! + (el.dataset.de ? '|' + el.dataset.de : ''));
  });
  document.querySelectorAll<HTMLElement>('.zona').forEach((z) => {
    z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('sobre'); });
    z.addEventListener('dragleave', () => z.classList.remove('sobre'));
    z.addEventListener('drop', (e) => {
      e.preventDefault(); z.classList.remove('sobre');
      const [c, de] = (e.dataTransfer?.getData('text/plain') ?? '').split('|') as [CampoId, Zona | undefined];
      if (c && c in ROTULO_CAMPO) colocar(c, z.dataset.zona as Zona, undefined, de);
    });
  });

  $('relMedida').addEventListener('change', (e) => {
    st.def.medida = (e.target as HTMLSelectElement).value as MedidaId;
    st.def.outrasMedidas = (st.def.outrasMedidas ?? []).filter((m) => m !== st.def.medida);
    alterou();
  });
  $('relAddMedida').addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value as MedidaId; if (!v) return;
    st.def.outrasMedidas = [...(st.def.outrasMedidas ?? []), v]; alterou();
  });
  $('relMedidasExtra').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tirar-medida]'); if (!b) return;
    st.def.outrasMedidas = (st.def.outrasMedidas ?? []).filter((m) => m !== b.dataset.tirarMedida); alterou();
  });
  $('relPercentual').addEventListener('change', (e) => { st.op.percentual = (e.target as HTMLSelectElement).value as Opcoes['percentual']; desenharResultado(); });
  $('relOrdem').addEventListener('change', (e) => { st.op.ordem = (e.target as HTMLSelectElement).value as Opcoes['ordem']; st.pagina = 0; desenharResultado(); });
  $('relTop').addEventListener('change', (e) => { st.op.top = Number((e.target as HTMLSelectElement).value); st.pagina = 0; desenharResultado(); });
  $('relComps').addEventListener('change', (e) => { st.op.comps = (e.target as HTMLSelectElement).value as Opcoes['comps']; pedir(); });
  $('relLimpar').addEventListener('click', () => { st.def = { linhas: [], colunas: [], filtros: {}, medida: st.def.medida, outrasMedidas: st.def.outrasMedidas }; alterou(); });

  // ---------- filtros por valor ----------
  const dlgF = $<HTMLDialogElement>('dlgFiltro');
  function abrirFiltro(c: CampoId) {
    st.filtroAberto = c;
    $('dlgFiltroTitulo').textContent = `Filtro: ${ROTULO_CAMPO[c]}`;
    $('dlgFiltroLista').innerHTML = '<p class="sub">Carregando valores…</p>';
    $<HTMLInputElement>('dlgFiltroBusca').value = '';
    if (!dlgF.open) dlgF.showModal();
    worker.postMessage({ tipo: 'valoresCampo', campo: c, ...pedidoBase() });
  }
  /** Valores que casam com a busca, sem diferenciar acento nem maiúscula. */
  function valoresBuscados() {
    const q = norm($<HTMLInputElement>('dlgFiltroBusca').value);
    return q ? st.valores.filter(([v]) => norm(v).includes(q)) : st.valores;
  }
  function desenharValores() {
    const vs = valoresBuscados();
    $('dlgFiltroLista').innerHTML = vs.slice(0, MAX_VALORES_FILTRO).map(([v, n]) => `<label><input type="checkbox" value="${esc(v)}" ${st.marcados.has(v) ? 'checked' : ''}> <span>${esc(v)}</span><small>${fmt(n)}</small></label>`).join('') || '<p class="sub">Nenhum valor.</p>';
    if (vs.length > MAX_VALORES_FILTRO) $('dlgFiltroLista').insertAdjacentHTML('beforeend', `<p class="sub">Mostrando ${fmt(MAX_VALORES_FILTRO)} de ${fmt(vs.length)}. Use a busca para achar os outros.</p>`);
  }
  $('dlgFiltroBusca').addEventListener('input', desenharValores);
  $('dlgFiltroLista').addEventListener('change', (e) => { const i = e.target as HTMLInputElement; if (i.checked) st.marcados.add(i.value); else st.marcados.delete(i.value); });
  $('dlgFiltroTodos').addEventListener('click', () => { valoresBuscados().forEach(([v]) => st.marcados.add(v)); desenharValores(); });
  $('dlgFiltroNenhum').addEventListener('click', () => { st.marcados.clear(); desenharValores(); });
  $('dlgFiltroFechar').addEventListener('click', () => dlgF.close());
  $('dlgFiltroAplicar').addEventListener('click', () => {
    const c = st.filtroAberto; if (!c) return;
    const todos = st.marcados.size === st.valores.length;
    const f = { ...st.def.filtros, [c]: todos ? [] : [...st.marcados] };
    // Campo que está em Linhas/Colunas e voltou a "todos": sai de Filtros, sem chip vazio.
    if (todos && (st.def.linhas.includes(c) || st.def.colunas.includes(c))) delete f[c];
    st.def.filtros = f;
    dlgF.close(); alterou();
  });

  // ---------- cálculo ----------
  const pedidoBase = () => ({ def: st.def, escopo: ctx.escopo(), comp: ctx.comp(), todas: st.op.comps === 'todas' });
  let timer = 0;
  function pedir() {
    if (!ctx.pronto()) return;
    clearTimeout(timer);
    st.pedido++; // respostas de pedidos anteriores passam a ser ignoradas
    $('relCalculando').classList.remove('oculto');
    timer = window.setTimeout(() => {
      worker.postMessage({ tipo: 'relatorio', id: st.pedido, ...pedidoBase() });
    }, 60);
  }
  const titulo = () => {
    const m = medidasDe(st.def).map(rotMed).join(' e ');
    const dims = [...st.def.linhas, ...st.def.colunas].map((c) => ROTULO_CAMPO[c].toLowerCase());
    return todosModelos().find((x) => x.id === st.modelo)?.nome ?? (dims.length ? `${m} por ${dims.join(' e ')}` : m);
  };

  function ordemLinhas(r: Resultado) {
    let idx = r.linhas.map((_, i) => i);
    if (st.op.ordem !== 'natural') idx.sort((a, b) => (st.op.ordem === 'maior' ? r.totLinha[b] - r.totLinha[a] : r.totLinha[a] - r.totLinha[b]));
    if (st.op.top) idx = idx.slice(0, st.op.top);
    return idx;
  }
  const comVariacao = (r: Resultado) => medidasDe(st.def).length === 1 && st.def.colunas.length === 1 && st.def.colunas[0] === 'comp' && r.colunas.length >= 2;
  const fmtNum = (v: number, m: MedidaId = st.def.medida) => (m === 'cargaMedia' ? v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : fmt(v));
  function mostrar(v: number | null, den: number, m?: MedidaId) {
    if (v == null) return '';
    if (st.op.percentual === 'valor') return fmtNum(v, m);
    return den ? (v / den * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%' : '—';
  }

  function desenharResultado(semPaginas = false) {
    const r = st.res; if (!r) return;
    const ms = medidasDe(st.def), multi = ms.length > 1 && !!st.medidaCol;
    const med = multi ? { rotulo: ms.map(rotMed).join(' e '), regra: '' } : MEDIDAS.find((m) => m.id === st.def.medida)!;
    const aditiva = ms.every((m) => m === 'carga' || m === 'registros');
    const mc = (j: number) => (multi ? st.medidaCol![j] : st.def.medida);
    $('relTitulo').textContent = titulo();
    $('relContexto').textContent = `${med.rotulo}${st.op.percentual !== 'valor' ? ` (% ${st.op.percentual === 'linha' ? 'da linha' : st.op.percentual === 'coluna' ? 'da coluna' : 'do total'})` : ''} · ${st.contexto}`;
    ($('relXlsx') as HTMLButtonElement).disabled = false; ($('relPdf') as HTMLButtonElement).disabled = false;
    const avisos: string[] = [];
    if (r.sobreposicaoLinhas || r.sobreposicaoColunas) avisos.push(`<b>Os totais foram recontados.</b> Há ${multi ? 'itens' : med.rotulo.toLowerCase()} que aparecem em mais de uma ${r.sobreposicaoColunas ? 'coluna' : 'linha'}${r.sobreposicaoColunas && r.sobreposicaoLinhas ? ' e linha' : ''}; por isso a soma das células é maior que o total. O total mostra cada um uma vez.${multi ? ' A carga horária e os registros são somas e não têm esse efeito.' : ''}`);
    if (st.op.top && r.linhas.length > st.op.top) avisos.push(`Mostrando as ${st.op.top} primeiras de ${fmt(r.linhas.length)} linhas. A linha Total considera todas.`);
    if (r.competencias.length > 1 && !st.def.linhas.includes('comp') && !st.def.colunas.includes('comp')) avisos.push(`<b>Atenção:</b> este resultado junta ${r.competencias.length} competências. Um profissional presente nas duas conta duas vezes. Para comparar, coloque Competência nas colunas.`);
    if ((st.def.colunas.includes('comp') || st.def.linhas.includes('comp')) && !aditiva) avisos.push('Sem total entre competências: somar meses contaria a mesma pessoa, equipe ou unidade mais de uma vez.');
    if (st.def.colunas.includes('comp') && r.colunas.length < 2) avisos.push('Para comparar competências, importe duas ou mais bases (uma por competência) na tela Importar.');
    if (usaPessoais(st.def)) avisos.push('<b>Esta tabela mostra dados pessoais (nome ou CNS).</b> Eles saem no PDF e no XLSX mesmo com a caixa “Incluir a lista de profissionais” desmarcada.');
    if (r.cortado) avisos.push(`Resultado muito grande (${fmt(r.cortado.linhas)} linhas × ${fmt(r.cortado.colunas)} colunas). Foram mostradas as primeiras; use filtros.`);
    $('relAvisos').innerHTML = avisos.map((a) => `<div class="alerta">${a}</div>`).join('');

    const idx = ordemLinhas(r);
    const paginas = semPaginas ? 1 : Math.max(1, Math.ceil(idx.length / POR_PAGINA));
    st.pagina = Math.min(st.pagina, paginas - 1);
    const pag = semPaginas ? idx : idx.slice(st.pagina * POR_PAGINA, (st.pagina + 1) * POR_PAGINA);
    // Várias medidas: a medida vira o último nível das colunas e o total de cada uma já vem como coluna.
    const K = multi ? (r.colunas[0]?.length ?? 1) : st.def.colunas.length, temCols = K > 0, variacao = comVariacao(r);
    // Somar competências contaria a mesma pessoa duas vezes: sem total entre competências.
    const semTotLinha = multi || (temCols && st.def.colunas.includes('comp') && !aditiva);
    const semTotCol = st.def.linhas.includes('comp') && !aditiva;
    const nL = Math.max(1, st.def.linhas.length);
    // cabeçalho com vários níveis
    let thead = '';
    const nivel = Math.max(1, K);
    for (let k = 0; k < nivel; k++) {
      let tr = '<tr>';
      if (k === 0) tr += (st.def.linhas.length ? st.def.linhas.map((c) => `<th rowspan="${nivel}">${esc(ROTULO_CAMPO[c])}</th>`).join('') : `<th rowspan="${nivel}"></th>`);
      if (temCols) {
        let j = 0;
        while (j < r.colunas.length) {
          let span = 1;
          const pref = r.colunas[j].slice(0, k + 1).join('\u001f');
          while (j + span < r.colunas.length && r.colunas[j + span].slice(0, k + 1).join('\u001f') === pref) span++;
          const ehTot = multi && st.origemCol![j] < 0;
          tr += `<th colspan="${span}" class="${k < K - 1 ? 'grupo' : ''}${ehTot ? ' tot' : ''}" style="text-align:${k < K - 1 ? 'center' : 'right'}">${esc(r.colunas[j][k])}</th>`;
          j += span;
        }
      }
      if (k === 0) tr += (semTotLinha ? '' : `<th rowspan="${nivel}" class="tot" style="text-align:right">${temCols ? 'Total' : esc(med.rotulo)}</th>`) + (variacao ? `<th rowspan="${nivel}" style="text-align:right">Variação</th><th rowspan="${nivel}" style="text-align:right">Variação %</th>` : '');
      thead += tr + '</tr>';
    }
    const den = (i: number, j: number) => (st.op.percentual === 'linha' ? r.totLinha[i] : st.op.percentual === 'coluna' ? (j < 0 ? r.total : r.totColuna[j]) : r.total);
    let anterior: string[] = [];
    const corpo = pag.map((i) => {
      const lv = r.linhas[i];
      const rot = st.def.linhas.length ? lv.map((v, k) => {
        const rep = st.op.ordem === 'natural' && k < lv.length - 1 && anterior.slice(0, k + 1).join('\u001f') === lv.slice(0, k + 1).join('\u001f');
        return `<td class="rot ${rep ? 'rep' : ''}">${esc(v)}</td>`;
      }).join('') : '<td class="rot"><b>Todos</b></td>';
      anterior = lv;
      const cels = temCols ? r.valores[i].map((v, j) => `<td class="cel${multi && st.origemCol![j] < 0 ? ' tot' : ''}">${v == null ? '' : `<button type="button" data-i="${i}" data-j="${j}">${mostrar(v, den(i, j), mc(j))}</button>`}</td>`).join('') : '';
      const tot = semTotLinha ? '' : `<td class="cel tot"><button type="button" data-i="${i}" data-j="-1">${mostrar(r.totLinha[i], den(i, -1))}</button></td>`;
      let va = '';
      if (variacao) {
        const a = r.valores[i][r.colunas.length - 2] ?? 0, b = r.valores[i][r.colunas.length - 1] ?? 0, d = b - a;
        va = `<td class="var ${d > 0 ? 'pos' : d < 0 ? 'neg' : ''}">${d > 0 ? '+' : ''}${fmtNum(d)}</td><td class="var ${d > 0 ? 'pos' : d < 0 ? 'neg' : ''}">${a ? `${d > 0 ? '+' : ''}${(d / a * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—'}</td>`;
      }
      return `<tr>${rot}${cels}${tot}${va}</tr>`;
    }).join('');
    const ultimaPagina = st.pagina === paginas - 1;
    const linhaTotal = st.def.linhas.length && ultimaPagina && !semTotCol ? `<tr class="linha-total"><td colspan="${nL}">Total</td>${temCols ? r.totColuna.map((v, j) => `<td class="cel tot"><button type="button" data-i="-1" data-j="${j}">${mostrar(v, st.op.percentual === 'linha' ? r.total : st.op.percentual === 'coluna' ? v : r.total, mc(j))}</button></td>`).join('') : ''}${semTotLinha ? '' : `<td class="cel tot"><button type="button" data-i="-1" data-j="-1">${mostrar(r.total, r.total)}</button></td>`}${variacao ? (() => { const a = r.totColuna.at(-2) ?? 0, b = r.totColuna.at(-1) ?? 0, d = b - a; return `<td class="var">${d > 0 ? '+' : ''}${fmtNum(d)}</td><td class="var">${a ? `${d > 0 ? '+' : ''}${(d / a * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—'}</td>`; })() : ''}</tr>` : '';
    $('relTabela').innerHTML = `<thead>${thead}</thead><tbody>${corpo}${linhaTotal}</tbody>`;
    $('relContagem').textContent = idx.length > POR_PAGINA ? `Linhas ${fmt(st.pagina * POR_PAGINA + 1)}–${fmt(st.pagina * POR_PAGINA + pag.length)} de ${fmt(idx.length)} · clique num número para ver de onde ele vem` : `${fmt(idx.length)} linha(s) · clique num número para ver de onde ele vem`;
    ($('relAnterior') as HTMLButtonElement).disabled = st.pagina === 0;
    ($('relProxima') as HTMLButtonElement).disabled = st.pagina >= paginas - 1;
    const q = r.qualidade;
    const pl = (n: number, um: string, varios: string) => `${fmt(n)} ${n === 1 ? um : varios}`;
    const itens = [q.vinculosAC && pl(q.vinculosAC, 'registro com vínculo à classificar', 'registros com vínculo à classificar'), q.equipesAC && pl(q.equipesAC, 'equipe à classificar', 'equipes à classificar'), q.unidadesForaTabela && pl(q.unidadesForaTabela, 'unidade fora da Regional_TAB', 'unidades fora da Regional_TAB'), q.unidadesTipoAC && pl(q.unidadesTipoAC, 'unidade com tipo à classificar', 'unidades com tipo à classificar'), q.categoriaOutro && pl(q.categoriaOutro, 'registro na categoria “Outros”', 'registros na categoria “Outros”')].filter(Boolean);
    $('relQualidade').textContent = `Qualidade dos dados neste resultado (${fmt(r.linhasConsideradas)} registros): ` + (itens.length ? itens.join(' · ') + '.' : 'nenhuma pendência.');
  }
  $('relAnterior').addEventListener('click', () => { st.pagina--; desenharResultado(); });
  $('relProxima').addEventListener('click', () => { st.pagina++; desenharResultado(); });

  // ---------- detalhe ----------
  const dlgD = $<HTMLDialogElement>('dlgDetalhe');
  $('relTabela').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-i]'); if (!b || !st.res) return;
    const i = Number(b.dataset.i), jTab = Number(b.dataset.j);
    // Com várias medidas, a coluna da tabela aponta para uma coluna de origem e uma medida.
    const multi = !!st.medidaCol && st.medidaCol.length > 0;
    const j = multi && jTab >= 0 ? st.origemCol![jTab] : jTab;
    const medidaDet = multi && jTab >= 0 ? st.medidaCol![jTab] : st.def.medida;
    const linha = i < 0 ? null : st.res.linhas[i], coluna = j < 0 || !st.def.colunas.length ? null : (multi ? st.res.colunas[jTab].slice(0, st.def.colunas.length) : st.res.colunas[j]);
    const partes = [...(linha && st.def.linhas.length ? st.def.linhas.map((c, k) => `${ROTULO_CAMPO[c]}: ${linha[k]}`) : []), ...(coluna && st.def.colunas.length ? st.def.colunas.map((c, k) => `${ROTULO_CAMPO[c]}: ${coluna[k]}`) : [])];
    const tit = (partes.length ? partes.join(' · ') : 'Total geral') + (multi ? ` · ${rotMed(medidaDet)}` : '');
    st.detalhePedido = { linha, coluna, titulo: tit, medida: medidaDet };
    $('dlgDetTitulo').textContent = tit;
    $('dlgDetSub').textContent = 'Carregando…'; $('dlgDetTabela').innerHTML = ''; $('dlgDetNota').textContent = '';
    dlgD.showModal();
    worker.postMessage({ tipo: 'detalhe', ...pedidoBase(), def: { ...st.def, medida: medidaDet }, linha, coluna });
  });
  $('dlgDetFechar').addEventListener('click', () => dlgD.close());
  $('dlgDetExportar').addEventListener('click', () => {
    if (!st.detalhePedido) return;
    worker.postMessage({ tipo: 'exportarDetalhe', ...pedidoBase(), def: { ...st.def, medida: st.detalhePedido.medida }, linha: st.detalhePedido.linha, coluna: st.detalhePedido.coluna, titulo: `${titulo()} — ${st.detalhePedido.titulo}`, comNomes: $<HTMLInputElement>('relComNomes').checked });
  });

  // ---------- exportação ----------
  $('relXlsx').addEventListener('click', () => {
    if (!st.res) return;
    worker.postMessage({ tipo: 'exportarRelatorio', ...pedidoBase(), titulo: titulo(), percentual: st.op.percentual, carimbo: ctx.carimbo(), variacao: comVariacao(st.res), comNomes: $<HTMLInputElement>('relComNomes').checked });
  });
  // PDF: a janela abre no clique (senão o navegador bloqueia); com a lista de nomes, o conteúdo chega depois do worker.
  // Dentro do visualizador do Claude (ex.: no celular) não há janela nova: o PDF sai como página .html
  // que abre a impressão do aparelho, onde se escolhe "Salvar como PDF" ou compartilhar.
  let pdfPendente: { w: Window | null; id: number } | null = null;
  let pedidoLista = 0;
  $('relPdf').addEventListener('click', () => {
    if (!st.res) return;
    const w = noVisualizador() ? null : window.open('', '_blank');
    if (!w && !noVisualizador()) { aviso('O navegador bloqueou a janela do PDF. Permita janelas pop-up para este arquivo.'); return; }
    if (!$<HTMLInputElement>('relComNomes').checked) { escreverPdf(w, null); return; }
    w?.document.write('<p style="font-family:Arial">Montando a lista de profissionais…</p>');
    pedidoLista++; pdfPendente = { w, id: pedidoLista };
    worker.postMessage({ tipo: 'listaNominal', id: pedidoLista, ...pedidoBase() });
  });
  function escreverPdf(w: Window | null, lista: { campos: string[]; colunas: string[]; grupos: { titulo: string[]; linhas: (string | number)[][]; profissionais: number; vinculos: number; horas: number; cortado: boolean }[]; total: number; gruposTotal: number } | null) {
    const r = st.res; if (!r) return;
    const logo = (() => { try { const l = localStorage.getItem(CHAVE_LOGO); return logoValido(l) ? l : ''; } catch { return ''; } })();
    // O PDF leva todas as linhas: desenha sem paginação, copia e volta à página atual.
    const pg = st.pagina; st.pagina = 0; desenharResultado(true);
    const tabela = $('relTabela').cloneNode(true) as HTMLElement;
    st.pagina = pg; desenharResultado();
    tabela.querySelectorAll('button').forEach((b) => b.replaceWith(document.createTextNode(b.textContent ?? '')));
    const msP = medidasDe(st.def);
    const med = msP.length > 1
      ? { rotulo: msP.map(rotMed).join(' e '), regra: msP.map((m) => `${rotMed(m)}: ${MEDIDAS.find((x) => x.id === m)!.regra}`).join(' ') }
      : MEDIDAS.find((m) => m.id === st.def.medida)!;
    const car = ctx.carimbo();
    const anexo = lista ? (() => {
      const mostrados = lista.grupos.reduce((n, g) => n + g.linhas.length, 0);
      const corpoGrupo = (g: (typeof lista.grupos)[number]) => `<section class="grupo-lista">
        ${g.titulo.length ? `<h4>${g.titulo.map((v, k) => `<span class="campo-g">${esc(lista.campos[k])}:</span> ${esc(v)}`).join(' <span class="sep">›</span> ')}</h4>` : ''}
        <p class="sub-g">${fmt(g.profissionais)} profissiona${g.profissionais === 1 ? 'l' : 'is'} · ${fmt(g.vinculos)} vínculo${g.vinculos === 1 ? '' : 's'} · ${fmt(g.horas)}h</p>
        <table class="lista"><thead><tr>${lista.colunas.map((c) => `<th${c === 'Carga (h)' ? ' class="n"' : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${g.linhas.map((l) => `<tr>${l.map((v) => `<td${typeof v === 'number' ? ' class="n"' : ''}>${esc(typeof v === 'number' ? fmt(v) : v)}</td>`).join('')}</tr>`).join('')}</tbody></table>
        ${g.cortado ? '<p class="nota">Lista interrompida aqui (limite do PDF). A lista completa sai no XLSX.</p>' : ''}
      </section>`;
      return `<h3 class="anexo">Profissionais que formam este relatório</h3>
      <p class="nota" style="margin:0 0 8px">${fmt(lista.total)} vínculos em ${fmt(lista.gruposTotal)} grupo${lista.gruposTotal === 1 ? '' : 's'}${lista.campos.length ? ` (por ${lista.campos.join(' › ').toLowerCase()})` : ''}, em ordem de nome. O mesmo vínculo listado em duas equipes aparece uma vez. Contém nomes e CNS: documento de uso restrito.${lista.total > mostrados ? ` Mostrando ${fmt(mostrados)}; a lista completa sai no XLSX.` : ''}</p>
      ${lista.grupos.map(corpoGrupo).join('')}`;
    })() : '';
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo())}</title><style>
      @page{size:A4 landscape;margin:12mm}body{font-family:Arial,sans-serif;color:#173143;font-size:10px}
      header{display:flex;gap:14px;align-items:center;border-bottom:2px solid #13334c;padding-bottom:8px;margin-bottom:10px}
      header img{max-height:46px;max-width:160px}.logo-vazio{width:120px;height:40px;border:1px dashed #9db3bd;color:#6b8291;font-size:9px;display:flex;align-items:center;justify-content:center}
      h1{font-size:15px;margin:0}h2{font-size:11px;margin:2px 0 0;font-weight:normal;color:#4f6575}
      table{border-collapse:collapse;width:100%}th,td{border:1px solid #d3dfdb;padding:3px 5px}th{background:#13334c;color:#fff}
      td.cel,td.var,th.tot{text-align:right}.tot{font-weight:bold;background:#f3f7f6}th.tot{color:#13334c}tr.linha-total td{font-weight:bold;background:#f3f7f6}
      td.rot.rep{color:transparent}.nota{margin-top:8px;color:#4f6575}footer{margin-top:10px;color:#4f6575;font-size:9px;border-top:1px solid #d3dfdb;padding-top:6px}
      thead{display:table-header-group}tr{page-break-inside:avoid}
      h3.anexo{page-break-before:always;font-size:13px;margin:0 0 4px}
      .grupo-lista{margin:0 0 12px}.grupo-lista h4{font-size:11px;margin:10px 0 2px;padding:4px 6px;background:#e8f0ee;border-left:3px solid #13334c;page-break-after:avoid}
      .grupo-lista .campo-g{color:#4f6575;font-weight:normal}.grupo-lista .sep{color:#9db3bd}
      .grupo-lista .sub-g{margin:0 0 4px;color:#4f6575;font-size:9px;page-break-after:avoid}
      table.lista th{background:#f3f7f6;color:#13334c;text-align:left;font-weight:bold}table.lista td,table.lista th{border:0;border-bottom:1px solid #e3ece9;padding:2px 5px}
      table.lista .n{text-align:right}</style></head><body>
      <header>${logo ? `<img src="${esc(logo)}" alt="Logotipo">` : '<div class="logo-vazio">LOGOTIPO</div>'}<div><h1>${esc(titulo())}</h1><h2>Fundação Municipal de Saúde de Niterói · GTIR</h2></div></header>
      <p><b>${esc(med.rotulo)}</b>${st.op.percentual !== 'valor' ? ' (%)' : ''} · ${esc(st.contexto)}</p>
      ${tabela.outerHTML}
      <p class="nota"><b>Como é contado:</b> ${esc(med.regra)} ${r.sobreposicaoLinhas || r.sobreposicaoColunas ? 'Os totais são recontados; a soma das células pode ser maior que o total.' : ''}</p>
      <p class="nota">${esc($('relQualidade').textContent)}</p>
      ${usaPessoais(st.def) && !lista ? '<p class="nota">Contém nome ou CNS de profissionais: documento de uso restrito.</p>' : ''}
      ${anexo}
      <footer>Fonte: CNES (Elasticnes) · ${esc(SETOR)} · ${Object.entries(car).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(' · ')}</footer>
      <script>window.onload=function(){setTimeout(function(){window.print()},200)}<\/script></body></html>`;
    if (w) { w.document.open(); w.document.write(html); w.document.close(); return; }
    void salvarArquivo(`relatorio_${titulo().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'cnes'}.html`, html, 'text/html');
  }

  // logotipo
  let versaoLogo = 0;
  function desenharLogo() {
    let tem = false; try { tem = !!localStorage.getItem(CHAVE_LOGO); } catch { /* sem armazenamento */ }
    $('relLogoStatus').textContent = tem ? 'carregado' : 'nenhum (o PDF mostra um espaço reservado)';
    $('relLogoRemover').classList.toggle('oculto', !tem);
    // O mesmo logotipo vai para o topo das planilhas XLSX (o worker gera as planilhas e não lê o localStorage).
    const v = ++versaoLogo;
    const l = (() => { try { const x = localStorage.getItem(CHAVE_LOGO); return logoValido(x) ? x : ''; } catch { return ''; } })();
    void logoParaXlsx(l).then((logo) => { if (v === versaoLogo) worker.postMessage({ tipo: 'logo', logo }); });
  }
  $('relLogo').addEventListener('click', () => $<HTMLInputElement>('entradaLogo').click());
  $<HTMLInputElement>('entradaLogo').addEventListener('change', (e) => {
    const i = e.target as HTMLInputElement; const a = i.files?.[0]; i.value = ''; if (!a) return;
    if (a.size > 400 * 1024) { aviso('A imagem do logotipo deve ter no máximo 400 KB.'); return; }
    const fr = new FileReader();
    fr.onload = () => { if (!logoValido(String(fr.result))) { aviso('Escolha um arquivo de imagem (PNG, JPG, GIF, WEBP ou SVG).'); return; } try { localStorage.setItem(CHAVE_LOGO, String(fr.result)); } catch { aviso('O navegador não deixou guardar o logotipo.'); } desenharLogo(); };
    fr.readAsDataURL(a);
  });
  $('relLogoRemover').addEventListener('click', () => { try { localStorage.removeItem(CHAVE_LOGO); } catch { /* */ } desenharLogo(); });

  function aviso(t: string) { $('relAvisos').insertAdjacentHTML('afterbegin', `<div class="alerta">${esc(t)}</div>`); }
  function baixarArquivo(nome: string, bytes: Uint8Array, tipo: string) { void salvarArquivo(nome, bytes, tipo); }

  popularModelos(); desenharMontagem(); desenharLogo();

  return {
    pedir,
    logoMudou: desenharLogo,
    mostrarConteudo() { $('relVazio').classList.add('oculto'); $('relConteudo').classList.remove('oculto'); },
    onMensagem(m: { tipo: string; [k: string]: unknown }): boolean {
      if (m.tipo === 'relatorio') {
        if (m.id !== st.pedido) return true;
        st.res = m.resultado as Resultado; st.contexto = m.contexto as string;
        st.medidaCol = (m.medidaCol as MedidaId[] | null) ?? null; st.origemCol = (m.origemCol as number[] | null) ?? null;
        $('relCalculando').classList.add('oculto');
        desenharResultado();
        return true;
      }
      if (m.tipo === 'valoresCampo') {
        const c = m.campo as CampoId; if (c !== st.filtroAberto) return true;
        st.valores = m.valores as [string, number][];
        const atual = st.def.filtros[c] ?? [];
        st.marcados = new Set(atual.length ? atual : st.valores.map(([v]) => v));
        desenharValores();
        return true;
      }
      if (m.tipo === 'listaNominal') {
        if (pdfPendente && m.id === pdfPendente.id) { const p = pdfPendente; pdfPendente = null; if (!p.w?.closed) escreverPdf(p.w, m as never); }
        return true;
      }
      if (m.tipo === 'detalhe') {
        const d = m.detalhe as { colunas: string[]; linhas: (string | number)[][]; explicacao: string; totalLinhas: number };
        $('dlgDetSub').textContent = d.explicacao + ' ' + st.contexto;
        $('dlgDetTabela').innerHTML = `<thead><tr>${d.colunas.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${d.linhas.map((l) => `<tr>${l.map((v) => `<td${typeof v === 'number' ? ' class="num"' : ''}>${esc(typeof v === 'number' ? fmt(v) : v)}</td>`).join('')}</tr>`).join('')}</tbody>`;
        $('dlgDetNota').textContent = d.totalLinhas > d.linhas.length ? `Mostrando ${fmt(d.linhas.length)} de ${fmt(d.totalLinhas)}. A exportação traz todos.` : '';
        return true;
      }
      return false;
    },
  };
}
