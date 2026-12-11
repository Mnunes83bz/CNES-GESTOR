// Tela Diagnóstico: mostra o que está sem classificação e deixa a GTIR criar regras
// (vínculo, CBO e tipo de equipe) sem mexer no código. Toda regra mostra antes o que muda nos números.
import { CONFIG_PADRAO } from '../config/padrao';
import { salvarArquivo } from './salvar';
import { CATEGORIAS, gravarRegra, limparRegra, NOME_TIPO_REGRA, TIPOS_VINCULO, type GrupoPendencia, type Impacto, type Regra, type TipoRegra } from '../core/regras';

export interface Contexto {
  worker: Worker;
  esc: (s: unknown) => string;
  fmt: (n: number) => string;
  pronto: () => boolean;
  escopo: () => string;
  comp: () => string;
  nomeEscopo: () => string;
  irEquipesPendentes: () => void;
  irUnidades: (alerta: 'fora' | 'tipo') => void;
}

interface Diag {
  vinculos: GrupoPendencia[]; cbos: GrupoPendencia[]; equipes: GrupoPendencia[];
  alcance: { registros: number; registrosRecorte: number }[];
  registros: number;
  outras: { equipesPendentes: number; motivos: [string, number][]; unidadesFora: number; unidadesTipo: number };
}
interface Salvas { regras: Regra[]; salvoEm: string; motivo: string }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const CHAVE = 'cnesGestor.regras.v1', CHAVE_BKP = 'cnesGestor.regras.backup.v1';
const ler = (k: string): Salvas | null => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as Salvas) : null; } catch { return null; } };
const gravar = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const SIGLAS = [...new Set(Object.values(CONFIG_PADRAO.tiposEquipe))];
const ROTULO_CAT = Object.fromEntries(CATEGORIAS);
const OUTRO_VALOR = '__outro__';
const dataCurta = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function iniciarDiagnostico(ctx: Contexto) {
  const { esc, fmt, worker } = ctx;
  const st = {
    regras: [] as Regra[],
    info: '',
    diag: null as Diag | null,
    pedido: 0,
    simulacao: 0,
    // regra em edição: um grupo de pendência, uma regra existente, ou várias famílias de CBO de uma vez
    edicao: null as null | { tipo: TipoRegra; codigos: string[]; grupo?: GrupoPendencia; original?: Regra },
    impactoOk: false,
    selCbo: new Set<string>(),
  };

  // ---------- regras guardadas neste navegador ----------
  function carregar() {
    const s = ler(CHAVE);
    st.regras = s?.regras ?? [];
    st.info = s ? `${s.motivo} em ${dataCurta(s.salvoEm)}` : 'nenhuma regra criada';
    worker.postMessage({ tipo: 'regras', regras: st.regras });
    desenharRegras();
  }
  function salvar(regras: Regra[], motivo: string, aviso: string) {
    const ok = gravar(CHAVE_BKP, { regras: st.regras, salvoEm: new Date().toISOString(), motivo: st.info } satisfies Salvas)
      && gravar(CHAVE, { regras, salvoEm: new Date().toISOString(), motivo } satisfies Salvas);
    st.regras = regras;
    st.info = `${motivo} em ${dataCurta(new Date().toISOString())}`;
    worker.postMessage({ tipo: 'regras', regras });
    desenharRegras();
    avisar(aviso + (ctx.pronto() ? ' Reprocessando a base…' : '') + (ok ? '' : ' Atenção: o navegador não deixou guardar as regras; elas valem só até fechar a página.'));
  }
  function avisar(t: string) { $('rgAviso').textContent = t; $('rgAviso').classList.toggle('oculto', !t.trim()); }

  function desenharRegras() {
    const n = st.regras.length;
    $('rgStatus').textContent = `${n ? `${fmt(n)} regra${n > 1 ? 's' : ''}` : 'Nenhuma regra'} · ${st.info} · guardadas neste navegador`;
    $('btnRgDesfazer').classList.toggle('oculto', !ler(CHAVE_BKP));
    $('cfgRegras').textContent = n ? `${fmt(n)} regra${n > 1 ? 's' : ''}` : 'nenhuma regra';
    ($('btnRgPadrao') as HTMLButtonElement).disabled = !n;
    ($('btnRgExportar') as HTMLButtonElement).disabled = !n;
    const alc = st.diag?.alcance;
    const valor = (r: Regra) => (r.tipo === 'cbo' ? ROTULO_CAT[r.valor] ?? r.valor : r.valor);
    $('tabelaRegras').innerHTML = n
      ? `<thead><tr><th>Tipo</th><th>Código</th><th>Classificar como</th><th>Justificativa</th><th>Criada em</th><th>Registros</th><th>No recorte</th><th></th></tr></thead><tbody>`
        + st.regras.map((r, i) => `<tr><td>${NOME_TIPO_REGRA[r.tipo]}</td><td class="num">${esc(r.codigo)}</td><td><b>${esc(valor(r))}</b></td><td style="min-width:240px">${esc(r.nota)}</td><td>${dataCurta(r.criadaEm)}</td><td class="num">${alc && alc.length === n ? fmt(alc[i].registros) : '—'}</td><td class="num">${alc && alc.length === n ? fmt(alc[i].registrosRecorte) : '—'}</td><td style="white-space:nowrap"><button type="button" class="link" data-editar="${i}">Editar</button> · <button type="button" class="link" data-remover="${i}">Remover</button></td></tr>`).join('') + '</tbody>'
      : '<tbody><tr><td class="sub">Nenhuma regra criada. Os números seguem só a configuração padrão (decisões da GTIR de 07/12/2026).</td></tr></tbody>';
  }

  $('tabelaRegras').addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const ed = t.closest<HTMLElement>('[data-editar]'), rm = t.closest<HTMLElement>('[data-remover]');
    if (ed) { const r = st.regras[+ed.dataset.editar!]; if (r) abrirRegra({ tipo: r.tipo, codigos: [r.codigo], original: r }); }
    if (rm) {
      const r = st.regras[+rm.dataset.remover!]; if (!r) return;
      salvar(st.regras.filter((x) => x !== r), `Regra ${NOME_TIPO_REGRA[r.tipo].toLowerCase()} ${r.codigo} removida`, `A regra ${NOME_TIPO_REGRA[r.tipo].toLowerCase()} ${r.codigo} → ${r.valor} foi removida; é possível desfazer.`);
    }
  });
  $('btnRgExportar').addEventListener('click', () => {
    const json = JSON.stringify({ ferramenta: 'CNES Gestor 2.0', exportadoEm: new Date().toISOString(), regras: st.regras }, null, 2);
    void salvarArquivo(`regras_cnes_gestor_${new Date().toISOString().slice(0, 10)}.json`, json, 'application/json');
  });
  $('btnRgImportar').addEventListener('click', () => $<HTMLInputElement>('entradaRegras').click());
  $<HTMLInputElement>('entradaRegras').addEventListener('change', (e) => {
    const i = e.target as HTMLInputElement; const a = i.files?.[0]; i.value = '';
    if (a) worker.postMessage({ tipo: 'importarRegras', arquivo: a });
  });
  $('btnRgDesfazer').addEventListener('click', () => { const b = ler(CHAVE_BKP); if (b) salvar(b.regras, 'Alteração desfeita', 'A versão anterior das regras foi restaurada.'); });
  $('btnRgPadrao').addEventListener('click', () => salvar([], 'Todas as regras removidas', 'Todas as regras foram removidas; é possível desfazer.'));

  // ---------- pendências ----------
  function pedir() {
    if (!ctx.pronto()) return;
    st.pedido++;
    worker.postMessage({ tipo: 'diagnostico', id: st.pedido, escopo: ctx.escopo(), comp: ctx.comp() });
  }

  const textos = (g: GrupoPendencia) => g.textos.map(([t, n]) => `${esc(t)}${g.textos.length > 1 ? ` <small class="sub">(${fmt(n)})</small>` : ''}`).join('<br>');
  const onde = (g: GrupoPendencia) => `${g.principais.map(([m, n]) => `${esc(m)} (${fmt(n)})`).join(', ')}${g.municipios > g.principais.length ? ` <small class="sub">e mais ${fmt(g.municipios - g.principais.length)}</small>` : ''}`;
  function tabelaGrupos(id: string, gs: GrupoPendencia[], vazio: string, selecao = false) {
    $(id).innerHTML = gs.length
      ? `<thead><tr>${selecao ? '<th><input type="checkbox" id="cboTodos" aria-label="Selecionar todas"></th>' : ''}<th>Código</th><th>Como aparece no CNES</th><th>Registros</th><th>No recorte</th><th>Profissionais</th><th>Onde aparece</th><th></th></tr></thead><tbody>`
        + gs.map((g, i) => `<tr>${selecao ? `<td><input type="checkbox" data-sel="${esc(g.codigo)}" ${st.selCbo.has(g.codigo) ? 'checked' : ''} aria-label="Selecionar ${esc(g.codigo)}"></td>` : ''}<td class="num">${esc(g.codigo || '—')}</td><td style="min-width:260px">${textos(g)}</td><td class="num">${fmt(g.registros)}</td><td class="num">${g.registrosRecorte ? `<b>${fmt(g.registrosRecorte)}</b>` : '0'}</td><td class="num">${fmt(g.profissionais)}</td><td style="min-width:200px"><small>${onde(g)}</small></td><td>${g.codigo ? `<button type="button" class="btn claro" style="min-height:36px;padding:6px 12px" data-grupo="${id}:${i}">Classificar</button>` : '<small class="sub">sem código no CNES</small>'}</td></tr>`).join('') + '</tbody>'
      : `<tbody><tr><td class="ok">${vazio}</td></tr></tbody>`;
  }

  function desenhar() {
    const d = st.diag; if (!d) return;
    $('dgVazio').classList.add('oculto'); $('dgConteudo').classList.remove('oculto');
    ($('btnExportarDiag') as HTMLButtonElement).disabled = false;
    $('dgSub').textContent = `Base toda da competência · ${fmt(d.registros)} registros · recorte: ${ctx.nomeEscopo()}`;
    const soma = (gs: GrupoPendencia[], k: 'registros' | 'registrosRecorte') => gs.reduce((s, g) => s + g[k], 0);
    $('dgKpis').innerHTML = [
      ['Vínculos sem classificação', fmt(soma(d.vinculos, 'registros')), `${fmt(d.vinculos.length)} códigos · ${fmt(soma(d.vinculos, 'registrosRecorte'))} no recorte`, soma(d.vinculos, 'registrosRecorte') ? 'destaque' : ''],
      ['CBOs não revisados', fmt(d.cbos.length), `famílias · ${fmt(soma(d.cbos, 'registros'))} registros em “Outros”`, ''],
      ['Tipos de equipe não reconhecidos', fmt(d.equipes.length), `${fmt(soma(d.equipes, 'registros'))} registros`, soma(d.equipes, 'registrosRecorte') ? 'destaque' : ''],
      ['Regras da GTIR em uso', fmt(st.regras.length), st.info, ''],
    ].map(([t, v, s, c]) => `<div class="kpi ${c}"><span>${t}</span><b>${v}</b><small>${esc(s)}</small></div>`).join('');
    tabelaGrupos('dgVinculos', d.vinculos, 'Todos os vínculos da base têm classificação.');
    for (const c of [...st.selCbo]) if (!d.cbos.some((g) => g.codigo === c)) st.selCbo.delete(c);
    tabelaGrupos('dgCbos', d.cbos, 'Todas as famílias de CBO da base foram revisadas.', true);
    $('dgCbosNota').textContent = d.cbos.length ? 'Marcar como “Outros” não muda nenhum número: só registra que a família foi revisada e a tira desta lista.' : '';
    atualizarSelCbo();
    tabelaGrupos('dgEquipes', d.equipes, 'Todos os tipos de equipe da base são reconhecidos.');
    const o = d.outras;
    const itens: string[] = [];
    if (o.equipesPendentes) itens.push(`<div class="pendencia"><div><b>${fmt(o.equipesPendentes)} equipes à classificar no recorte</b><small>${esc(o.motivos.map(([m, n]) => `${fmt(n)} ${m.toLowerCase()}`).join(' · '))}</small></div><button type="button" class="link" data-ir="equipes">Ver equipes</button></div>`);
    if (o.unidadesFora) itens.push(`<div class="pendencia"><div><b>${fmt(o.unidadesFora)} unidades fora da Regional_TAB</b><small>sem regional e sem sigla nos relatórios</small></div><button type="button" class="link" data-ir="fora">Cadastrar</button></div>`);
    if (o.unidadesTipo) itens.push(`<div class="pendencia"><div><b>${fmt(o.unidadesTipo)} unidades com tipo à classificar</b><small>defina o tipo na Regional_TAB</small></div><button type="button" class="link" data-ir="tipo">Ver unidades</button></div>`);
    $('dgOutras').innerHTML = itens.join('') || '<p class="ok">Nenhuma outra pendência no recorte.</p>';
    const n = d.vinculos.length + d.equipes.length;
    $('contadorDiag').textContent = fmt(n);
    $('contadorDiag').classList.toggle('oculto', !n);
    desenharRegras();
  }

  $('dgOutras').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ir]'); if (!b) return;
    if (b.dataset.ir === 'equipes') ctx.irEquipesPendentes(); else ctx.irUnidades(b.dataset.ir as 'fora' | 'tipo');
  });
  for (const id of ['dgVinculos', 'dgCbos', 'dgEquipes']) $(id).addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-grupo]'); if (!b || !st.diag) return;
    const [tab, i] = b.dataset.grupo!.split(':');
    const gs = tab === 'dgVinculos' ? st.diag.vinculos : tab === 'dgCbos' ? st.diag.cbos : st.diag.equipes;
    const g = gs[+i]; if (g) abrirRegra({ tipo: g.tipo, codigos: [g.codigo], grupo: g });
  });
  $('dgCbos').addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'cboTodos') { st.selCbo = t.checked ? new Set(st.diag?.cbos.map((g) => g.codigo)) : new Set(); desenhar(); return; }
    const c = t.dataset.sel; if (!c) return;
    if (t.checked) st.selCbo.add(c); else st.selCbo.delete(c);
    atualizarSelCbo();
  });
  function atualizarSelCbo() {
    const b = $<HTMLButtonElement>('btnCboRevisar');
    b.disabled = !st.selCbo.size;
    b.textContent = st.selCbo.size ? `Marcar ${fmt(st.selCbo.size)} como “Outros”` : 'Marcar selecionadas como “Outros”';
  }
  $('btnCboRevisar').addEventListener('click', () => { if (st.selCbo.size) abrirRegra({ tipo: 'cbo', codigos: [...st.selCbo] }); });
  $('btnExportarDiag').addEventListener('click', () => {
    const b = $<HTMLButtonElement>('btnExportarDiag'); b.disabled = true; b.textContent = 'Gerando…';
    worker.postMessage({ tipo: 'exportarPendencias', escopo: ctx.escopo(), comp: ctx.comp() });
  });

  // ---------- criar ou editar regra ----------
  const dlg = $<HTMLDialogElement>('dlgRegra');
  $('dlgRegraFechar').addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => { st.edicao = null; });

  function abrirRegra(ed: NonNullable<typeof st.edicao>) {
    st.edicao = ed;
    const varias = ed.codigos.length > 1;
    $('dlgRegraTitulo').textContent = ed.original ? `Editar regra de ${NOME_TIPO_REGRA[ed.tipo].toLowerCase()}` : varias ? `Revisar ${fmt(ed.codigos.length)} famílias de CBO` : `Classificar ${ed.grupo?.titulo.toLowerCase() ?? NOME_TIPO_REGRA[ed.tipo].toLowerCase()}`;
    $('dlgRegraSub').textContent = ed.grupo ? `${fmt(ed.grupo.registros)} registros na base · ${fmt(ed.grupo.registrosRecorte)} no recorte · ${fmt(ed.grupo.profissionais)} profissionais` : varias ? ed.codigos.join(', ') : '';
    const cod = $<HTMLInputElement>('rgCodigo');
    cod.value = varias ? ed.codigos.join(', ') : ed.codigos[0];
    cod.readOnly = varias;
    const sel = $<HTMLSelectElement>('rgValor');
    const opcoes: [string, string][] = ed.tipo === 'vinculo'
      ? [...new Set([...TIPOS_VINCULO, ...Object.values(CONFIG_PADRAO.vinculos).filter((v) => v !== 'À CLASSIFICAR'), ...st.regras.filter((r) => r.tipo === 'vinculo').map((r) => r.valor)])].map((v) => [v, v])
      : ed.tipo === 'cbo' ? CATEGORIAS : [...new Set([...SIGLAS, ...st.regras.filter((r) => r.tipo === 'equipe').map((r) => r.valor)])].map((v) => [v, v]);
    sel.innerHTML = '<option value="">Escolha…</option>' + opcoes.map(([v, r]) => `<option value="${esc(v)}">${esc(r)}</option>`).join('')
      + (ed.tipo === 'cbo' ? '' : `<option value="${OUTRO_VALOR}">${ed.tipo === 'vinculo' ? 'Outro tipo de vínculo…' : 'Outra sigla…'}</option>`);
    sel.value = varias ? 'OUTRO' : ed.original?.valor && opcoes.some(([v]) => v === ed.original!.valor) ? ed.original.valor : '';
    sel.disabled = varias;
    $<HTMLInputElement>('rgOutro').value = '';
    $('rgOutroRotulo').classList.add('oculto');
    $<HTMLInputElement>('rgNota').value = ed.original?.nota ?? '';
    $('rgDica').textContent = ed.tipo === 'vinculo'
      ? 'Use o código completo (ex.: 010500) ou um prefixo (09 alcança 090100 e 090200). Quando duas regras servem, vale a de código mais longo. Uma regra substitui a configuração padrão do mesmo código.'
      : ed.tipo === 'cbo'
        ? (varias ? 'Estas famílias continuam em “Outros”: nenhum número muda. A regra só registra que foram revisadas.' : 'Com 4 dígitos a regra vale para a família toda; com 6 caracteres, só para aquele código (o código vence a família). Mudar a categoria pode mudar a situação das equipes.')
        : 'As siglas ESF, EAP, ESB, EMULTI, ECR, EAPP e EMAESM são avaliadas pela composição. Uma sigla nova fica como “fora da APS”.';
    $('rgErro').classList.add('oculto');
    $('rgRegistros').innerHTML = ed.grupo ? '<tbody><tr><td class="sub">Carregando…</td></tr></tbody>' : '';
    $('rgRegistrosNota').textContent = ed.grupo ? '' : 'Abra a regra a partir de uma pendência para ver os registros.';
    if (ed.grupo) worker.postMessage({ tipo: 'grupo', comp: ctx.comp(), grupo: { tipo: ed.grupo.tipo, codigo: ed.grupo.codigo } });
    st.impactoOk = false;
    ($('rgSalvar') as HTMLButtonElement).disabled = true;
    dlg.showModal();
    simular();
  }

  /** Regras candidatas a partir do formulário, ou a mensagem de erro. */
  function candidatas(paraSimular: boolean): Regra[] | string {
    const ed = st.edicao; if (!ed) return 'Nada em edição.';
    let valor = $<HTMLSelectElement>('rgValor').value;
    if (valor === OUTRO_VALOR) valor = $<HTMLInputElement>('rgOutro').value;
    if (!valor) return '';
    const nota = paraSimular ? 'simulação' : $<HTMLInputElement>('rgNota').value;
    const codigos = ed.codigos.length > 1 ? ed.codigos : [$<HTMLInputElement>('rgCodigo').value];
    let regras = ed.original ? st.regras.filter((r) => r !== ed.original) : st.regras;
    for (const c of codigos) {
      const r = limparRegra({ tipo: ed.tipo, codigo: c, valor, nota, criadaEm: ed.original?.criadaEm });
      if (typeof r === 'string') return r;
      regras = gravarRegra(regras, r);
    }
    return regras;
  }

  let timer = 0;
  function simular() {
    clearTimeout(timer);
    st.impactoOk = false;
    ($('rgSalvar') as HTMLButtonElement).disabled = true;
    const c = candidatas(true);
    $('rgErro').textContent = typeof c === 'string' ? c : '';
    $('rgErro').classList.toggle('oculto', typeof c !== 'string' || !c);
    $('rgImpactoLista').innerHTML = '';
    if (typeof c === 'string') { $('rgImpactoTexto').textContent = 'Escolha a classificação para ver o efeito nos números.'; return; }
    if (!ctx.pronto()) { $('rgImpactoTexto').textContent = 'Sem base carregada: não dá para calcular o efeito, mas a regra pode ser salva.'; st.impactoOk = true; validarSalvar(); return; }
    $('rgImpactoTexto').textContent = 'Calculando o efeito na base…';
    timer = window.setTimeout(() => { st.simulacao++; worker.postMessage({ tipo: 'simular', id: st.simulacao, regras: c, escopo: ctx.escopo(), comp: ctx.comp() }); }, 300);
  }
  function validarSalvar() {
    ($('rgSalvar') as HTMLButtonElement).disabled = !st.impactoOk || $<HTMLInputElement>('rgNota').value.trim().length < 3;
  }
  function desenharImpacto(im: Impacto, ms: number) {
    const ed = st.edicao; if (!ed) return;
    const t = im.registros
      ? `Muda a classificação de ${fmt(im.registros)} registros (${fmt(im.registrosRecorte)} no recorte), de ${fmt(im.profissionais)} profissionais.${im.equipes ? ` ${fmt(im.equipes)} equipe(s) mudam de situação (${fmt(im.equipesRecorte)} no recorte).` : ' Nenhuma equipe muda de situação.'}`
      : ed.tipo === 'cbo' && $<HTMLSelectElement>('rgValor').value === 'OUTRO'
        ? 'Nenhum número muda: os registros continuam em “Outros”. A família sai da lista de pendências.'
        : 'Nenhum registro da base muda com esta regra. Confira o código.';
    $('rgImpactoTexto').textContent = `${t} (calculado em ${(ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s sobre todas as competências importadas)`;
    $('rgImpactoLista').innerHTML = [...im.mudancas.slice(0, 6).map(([m, n]) => `<li><span>${esc(m)}</span><b>${fmt(n)} reg.</b></li>`), ...im.situacoes.slice(0, 6).map(([m, n]) => `<li><span>Equipe: ${esc(m)}</span><b>${fmt(n)} eq.</b></li>`)].join('');
    st.impactoOk = true;
    validarSalvar();
  }
  $('rgCodigo').addEventListener('input', simular);
  $('rgValor').addEventListener('change', () => {
    const outro = $<HTMLSelectElement>('rgValor').value === OUTRO_VALOR;
    $('rgOutroRotulo').classList.toggle('oculto', !outro);
    if (outro) $<HTMLInputElement>('rgOutro').focus();
    simular();
  });
  $('rgOutro').addEventListener('input', simular);
  $('rgNota').addEventListener('input', validarSalvar);
  $('formRegra').addEventListener('submit', (e) => {
    e.preventDefault();
    const ed = st.edicao; if (!ed || !st.impactoOk) return;
    const c = candidatas(false);
    if (typeof c === 'string') { $('rgErro').textContent = c; $('rgErro').classList.remove('oculto'); return; }
    const valor = $<HTMLSelectElement>('rgValor').value === OUTRO_VALOR ? $<HTMLInputElement>('rgOutro').value.trim().toUpperCase() : $<HTMLSelectElement>('rgValor').value;
    const desc = ed.codigos.length > 1 ? `${ed.codigos.length} famílias de CBO marcadas como revisadas` : `Regra ${NOME_TIPO_REGRA[ed.tipo].toLowerCase()} ${$<HTMLInputElement>('rgCodigo').value.trim()} → ${ed.tipo === 'cbo' ? ROTULO_CAT[valor] ?? valor : valor}`;
    if (ed.codigos.length > 1) st.selCbo.clear();
    salvar(c, ed.original ? `${desc} alterada` : `${desc} criada`, `${desc} ${ed.original ? 'alterada' : 'salva'}.`);
    dlg.close();
  });

  function desenharRegistros(m: { total: number; linhas: { municipio: string; unidade: string; prof: string; cbo: string; vinRaw: string; equipe: string; eqRaw: string; ch: number; rede: boolean }[] }) {
    const ed = st.edicao; if (!ed) return;
    const col = ed.tipo === 'vinculo' ? 'Vínculo no CNES' : ed.tipo === 'cbo' ? 'CBO' : 'Tipo de equipe no CNES';
    const v = (l: (typeof m.linhas)[number]) => (ed.tipo === 'vinculo' ? l.vinRaw : ed.tipo === 'cbo' ? l.cbo : l.eqRaw);
    $('rgRegistros').innerHTML = `<thead><tr><th>Município</th><th>Unidade</th><th>Profissional</th><th>${col}</th><th>${ed.tipo === 'cbo' ? 'Vínculo' : 'CBO'}</th><th>Equipe</th><th>Carga</th></tr></thead><tbody>`
      + m.linhas.map((l) => `<tr class="${l.rede ? '' : 'fora-rede'}"><td>${esc(l.municipio)}</td><td>${esc(l.unidade)}${l.rede ? ' <span class="selo">rede</span>' : ''}</td><td>${esc(l.prof)}</td><td>${esc(v(l))}</td><td>${esc(ed.tipo === 'cbo' ? l.vinRaw : l.cbo)}</td><td>${esc(l.equipe)}</td><td class="num">${fmt(l.ch)}h</td></tr>`).join('') + '</tbody>';
    $('rgRegistrosNota').textContent = m.total > m.linhas.length ? `Mostrando ${fmt(m.linhas.length)} de ${fmt(m.total)} registros.` : `${fmt(m.total)} registro(s).`;
  }

  carregar();

  return {
    pedir,
    regras: () => st.regras,
    info: () => st.info,
    /** Abre o diálogo de regra para um código (usado pela tela Configurações). */
    editarCodigo(tipo: TipoRegra, codigo: string) {
      const original = st.regras.find((r) => r.tipo === tipo && r.codigo === codigo);
      // Aberta de outra tela (Profissionais, Equipes): se o código é uma pendência, mostra os registros dela.
      const grupo = original ? undefined : st.diag?.[tipo === 'vinculo' ? 'vinculos' : tipo === 'cbo' ? 'cbos' : 'equipes'].find((g) => g.codigo === codigo);
      abrirRegra({ tipo, codigos: [codigo], original, grupo });
    },
    reprocessado(ms: number) { avisar(`${$('rgAviso').textContent!.replace(' Reprocessando a base…', '')} Base reprocessada em ${(ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s.`); },
    arquivoPronto() { const b = $<HTMLButtonElement>('btnExportarDiag'); b.disabled = !st.diag; b.textContent = 'Exportar pendências (XLSX)'; },
    onMensagem(m: { tipo: string; [k: string]: unknown }): boolean {
      if (m.tipo === 'diagnostico') { if (m.id === st.pedido) { st.diag = m as unknown as Diag; desenhar(); } return true; }
      if (m.tipo === 'simulado') { if (m.id === st.simulacao) desenharImpacto(m.impacto as Impacto, m.ms as number); return true; }
      if (m.tipo === 'grupo') { desenharRegistros(m as never); return true; }
      if (m.tipo === 'regrasImportadas') {
        const rs = m.regras as Regra[];
        if (!rs.length) avisar(`Nenhuma regra válida em ${m.nome}.`);
        else salvar(rs, `Importadas de ${m.nome}`, `${fmt(rs.length)} regras importadas${m.ignoradas ? `, ${m.ignoradas} inválidas ignoradas` : ''}. As regras anteriores podem ser recuperadas em “Desfazer”.`);
        return true;
      }
      return false;
    },
  };
}
