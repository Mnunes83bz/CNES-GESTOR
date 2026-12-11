// Tela Evolução: gráficos mês a mês e comparação entre duas competências.
// Respeita o modo de análise e o município do alto da tela; a competência do alto não vale aqui.
import type { Comparacao, EquipeMov, FiltroEvolucao, PontoEvolucao, ProfMov } from '../core/evolucao';
import { competenciaExibicao } from '../core/normalizar';

export interface Contexto {
  worker: Worker;
  esc: (s: unknown) => string;
  fmt: (n: number) => string;
  pronto: () => boolean;
  escopo: () => string;
  competencias: () => string[];
  nomeEscopo: () => string;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
// Cores das séries (validadas para daltonismo e contraste sobre branco): azul = principal, laranja = pendente.
const AZUL = '#1a7fa3', LARANJA = '#c2702a';

type Lista = 'entraram' | 'sairam' | 'mudaram' | 'equipesMudaram' | 'equipesNovas' | 'equipesEncerradas';
const LISTAS: [Lista, string][] = [
  ['entraram', 'Entraram'], ['sairam', 'Saíram'], ['mudaram', 'Mudaram de unidade ou carga'],
  ['equipesMudaram', 'Equipes que mudaram de situação'], ['equipesNovas', 'Equipes novas'], ['equipesEncerradas', 'Equipes que saíram'],
];
const MOSTRAR = 300;

export function iniciarEvolucao(ctx: Contexto) {
  const { esc, fmt, worker } = ctx;
  const st = {
    aba: 'mes' as 'mes' | 'comparar',
    filtro: {} as FiltroEvolucao,
    a: '', b: '',
    serie: null as PontoEvolucao[] | null,
    comp: null as Comparacao | null,
    pedido: 0,
    lista: 'entraram' as Lista,
    busca: '',
    visivel: false,
  };
  const n = (v: number) => fmt(Math.round(v));
  const sinal = (d: number, un = '') => (d > 0 ? '+' : d < 0 ? '−' : '') + fmt(Math.abs(Math.round(d))) + un;
  /** Diferença com cor: verde quando melhora, vermelho quando piora (para pendências, cair é melhorar). */
  const delta = (d: number, un = '', caiBem = false) => `<span class="delta ${d === 0 ? '' : (d > 0) !== caiBem ? 'sobe' : 'desce'}">${sinal(d, un)}</span>`;

  // ---------- pedidos ao worker ----------
  function pedir() {
    if (!ctx.pronto() || !st.visivel) return;
    const comps = ctx.competencias();
    // Padrão da comparação: a penúltima contra a última.
    if (!comps.includes(st.b)) st.b = comps[0] ?? '';
    if (!comps.includes(st.a) || st.a === st.b) st.a = comps.find((c) => c < st.b) ?? comps[1] ?? st.b;
    preencherComps(comps);
    st.pedido++;
    worker.postMessage({ tipo: 'evolucao', id: st.pedido, escopo: ctx.escopo(), filtro: st.filtro });
    if (comps.length > 1) worker.postMessage({ tipo: 'comparar', id: st.pedido, escopo: ctx.escopo(), a: st.a, b: st.b, filtro: st.filtro });
  }
  function preencherComps(comps: string[]) {
    const op = (sel: string) => comps.map((c) => `<option value="${esc(c)}"${c === sel ? ' selected' : ''}>${esc(competenciaExibicao(c))}</option>`).join('');
    $<HTMLSelectElement>('evA').innerHTML = op(st.a);
    $<HTMLSelectElement>('evB').innerHTML = op(st.b);
    const uma = comps.length < 2;
    $('evUmaComp').classList.toggle('oculto', !uma);
    $('evUmaComp').textContent = uma ? `A base tem só a competência ${competenciaExibicao(comps[0] ?? '')}. Importe outros meses (uma subpasta por competência) para ver a evolução e comparar.` : '';
    $<HTMLButtonElement>('evAbaComp').disabled = uma;
    if (uma && st.aba === 'comparar') trocarAba('mes');
  }

  // ---------- abas e filtros ----------
  function trocarAba(a: 'mes' | 'comparar') {
    st.aba = a;
    document.querySelectorAll<HTMLButtonElement>('#evAbas [data-aba]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.aba === a)));
    $('evMes').classList.toggle('oculto', a !== 'mes');
    $('evComparar').classList.toggle('oculto', a !== 'comparar');
    $('evRotA').classList.toggle('oculto', a !== 'comparar');
    $('evRotB').classList.toggle('oculto', a !== 'comparar');
    subtitulo();
  }
  $('evAbas').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-aba]'); if (b && !b.disabled) trocarAba(b.dataset.aba as 'mes' | 'comparar'); });
  $('evAbas').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const alvo = st.aba === 'mes' ? 'comparar' : 'mes';
    if ($<HTMLButtonElement>(alvo === 'mes' ? 'evAbaMes' : 'evAbaComp').disabled) return;
    trocarAba(alvo); $(alvo === 'mes' ? 'evAbaMes' : 'evAbaComp').focus();
  });
  $<HTMLSelectElement>('evCategoria').addEventListener('change', (e) => { st.filtro.categoria = (e.target as HTMLSelectElement).value || undefined; pedir(); });
  $<HTMLSelectElement>('evSigla').addEventListener('change', (e) => { st.filtro.sigla = (e.target as HTMLSelectElement).value || undefined; pedir(); });
  $<HTMLSelectElement>('evA').addEventListener('change', (e) => { st.a = (e.target as HTMLSelectElement).value; pedir(); });
  $<HTMLSelectElement>('evB').addEventListener('change', (e) => { st.b = (e.target as HTMLSelectElement).value; pedir(); });
  $('evLimpar').addEventListener('click', () => { st.filtro = {}; pedir(); });
  $('evExportar').addEventListener('click', () => {
    const b = $<HTMLButtonElement>('evExportar'); b.disabled = true; b.textContent = 'Gerando…';
    if (st.aba === 'mes') worker.postMessage({ tipo: 'exportarEvolucao', escopo: ctx.escopo(), filtro: st.filtro });
    else worker.postMessage({ tipo: 'exportarComparacao', escopo: ctx.escopo(), a: st.a, b: st.b, filtro: st.filtro });
  });
  let timer = 0;
  $<HTMLInputElement>('cpBusca').addEventListener('input', (e) => { clearTimeout(timer); timer = window.setTimeout(() => { st.busca = (e.target as HTMLInputElement).value; desenharLista(); }, 150); });
  $('cpListas').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-lista]'); if (!b) return; st.lista = b.dataset.lista as Lista; desenharComparacao(); });

  function opcoes(id: string, vs: [string, string][], todos: string, atual?: string) {
    const ok = !!atual && vs.some(([v]) => v === atual);
    $<HTMLSelectElement>(id).innerHTML = `<option value="">${todos}</option>` + vs.map(([v, r]) => `<option value="${esc(v)}"${v === atual ? ' selected' : ''}>${esc(r)}</option>`).join('');
    return ok ? atual : undefined;
  }
  function subtitulo() {
    const f = [st.filtro.categoria && $<HTMLSelectElement>('evCategoria').selectedOptions[0]?.text, st.filtro.sigla].filter(Boolean).join(' · ');
    const comps = ctx.competencias();
    const periodo = st.aba === 'comparar' ? `${competenciaExibicao(st.a)} comparada com ${competenciaExibicao(st.b)}` : comps.length ? `${competenciaExibicao(comps.at(-1)!)} a ${competenciaExibicao(comps[0])}` : '';
    $('evSub').textContent = [ctx.nomeEscopo(), periodo, f].filter(Boolean).join(' · ');
  }

  // ---------- mês a mês ----------
  function desenharSerie(s: PontoEvolucao[], ms: number) {
    $('evVazio').classList.add('oculto'); $('evConteudo').classList.remove('oculto');
    $<HTMLButtonElement>('evExportar').disabled = false; $('evExportar').textContent = 'Exportar XLSX';
    subtitulo();
    const u = s.at(-1), p = s.at(-2);
    const kpi = (t: string, v: string, sub: string) => `<div class="kpi"><span>${t}</span><b>${v}</b><small>${sub}</small></div>`;
    const ref = p ? ` desde ${competenciaExibicao(p.comp)}` : '';
    $('evKpis').innerHTML = u ? [
      kpi(`Profissionais em ${competenciaExibicao(u.comp)}`, n(u.profissionais), p ? `${delta(u.profissionais - p.profissionais)}${ref}` : 'uma competência só'),
      kpi('Carga horária', n(u.carga) + 'h', p ? `${delta(u.carga - p.carga, 'h')}${ref}` : `${n(u.vinculos)} vínculos`),
      kpi('Equipes completas', `${n(u.equipesCompletas)} <small style="display:inline;font-size:14px">de ${n(u.equipesAps)}</small>`, p ? `${delta(u.equipesCompletas - p.equipesCompletas)}${ref}` : 'equipes da APS'),
      kpi('Equipes à classificar', n(u.equipesPendentes), p ? `${delta(u.equipesPendentes - p.equipesPendentes, '', true)}${ref}` : 'equipes da APS'),
    ].join('') : '';
    $('evGraficos').innerHTML = [
      cartaoGrafico('Profissionais (CNS)', 'Cada profissional contado uma vez por competência.', s, [{ nome: 'Profissionais', cor: AZUL, v: (x) => x.profissionais }]),
      cartaoGrafico('Carga horária (h)', 'Soma das horas; o mesmo vínculo em duas equipes conta uma vez.', s, [{ nome: 'Carga horária', cor: AZUL, v: (x) => x.carga, un: 'h' }]),
      cartaoGrafico('Equipes da APS', 'Completas: atingem a composição mínima. À classificar: ainda não.', s, [
        { nome: 'Completas', cor: AZUL, v: (x) => x.equipesCompletas }, { nome: 'À classificar', cor: LARANJA, v: (x) => x.equipesPendentes }]),
    ].join('');
    ligarDicas();
    const COLS: [string, (x: PontoEvolucao) => number, string?, boolean?][] = [
      ['Profissionais', (x) => x.profissionais], ['Vínculos', (x) => x.vinculos], ['Carga (h)', (x) => x.carga, 'h'], ['Unidades', (x) => x.unidades],
      ['Equipes da APS', (x) => x.equipesAps], ['Completas', (x) => x.equipesCompletas], ['À classificar', (x) => x.equipesPendentes, '', true],
    ];
    $('evTabela').innerHTML = `<thead><tr><th>Competência</th>${COLS.map(([r]) => `<th>${r}</th>`).join('')}<th>% completas</th></tr></thead><tbody>`
      + [...s].reverse().map((x) => {
        const ant = s[s.indexOf(x) - 1];
        return `<tr><td><b>${esc(competenciaExibicao(x.comp))}</b></td>${COLS.map(([, f, un, caiBem]) => `<td class="num">${n(f(x))}${ant && f(x) !== f(ant) ? ` <small>${delta(f(x) - f(ant), un, caiBem)}</small>` : ''}</td>`).join('')}<td class="num">${x.equipesAps ? ((x.equipesCompletas / x.equipesAps) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' : '—'}</td></tr>`;
      }).join('') + '</tbody>';
    $('evRodape').textContent = `${s.length} competência(s) · calculado em ${fmt(ms)} ms · Fonte: CNES (Elasticnes)`;
  }

  interface Serie { nome: string; cor: string; v: (x: PontoEvolucao) => number; un?: string }
  /** Gráfico de linha em SVG: um eixo só, grade discreta, rótulo no último ponto e dica ao passar o mouse. */
  function cartaoGrafico(titulo: string, nota: string, s: PontoEvolucao[], series: Serie[]) {
    const W = 360, H = 190, m = { e: 40, d: 44, t: 12, b: 26 };
    const vals = series.flatMap((x) => s.map(x.v));
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (lo === hi) { lo = Math.max(0, lo - Math.max(1, lo * 0.1)); hi = hi + Math.max(1, hi * 0.1); }
    const passo = degrau((hi - lo) / 4);
    lo = Math.max(0, Math.floor(lo / passo) * passo); hi = Math.ceil(hi / passo) * passo;
    const x = (i: number) => (s.length === 1 ? m.e + (W - m.e - m.d) / 2 : m.e + (i * (W - m.e - m.d)) / (s.length - 1));
    const y = (v: number) => m.t + (1 - (v - lo) / (hi - lo || 1)) * (H - m.t - m.b);
    const grade: string[] = [];
    for (let v = lo; v <= hi + passo / 2; v += passo) grade.push(`<line class="grade" x1="${m.e}" x2="${W - m.d}" y1="${y(v)}" y2="${y(v)}"/><text class="eixo" x="${m.e - 8}" y="${y(v) + 4}" text-anchor="end">${curto(v)}</text>`);
    // No máximo ~8 rótulos de competência no eixo, para não encavalar.
    const cada = Math.ceil(s.length / 8);
    const eixoX = s.map((p, i) => (i % cada === 0 || i === s.length - 1) ? `<text class="eixo" x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(competenciaExibicao(p.comp))}</text>` : '').join('');
    const linhas = series.map((se) => {
      const pts = s.map((p, i) => `${x(i).toFixed(1)},${y(se.v(p)).toFixed(1)}`);
      const ult = s.length - 1;
      return (s.length > 1 ? `<polyline class="linha" stroke="${se.cor}" points="${pts.join(' ')}"/>` : '')
        + s.map((p, i) => `<circle class="ponto" cx="${x(i)}" cy="${y(se.v(p))}" r="${i === ult ? 5 : 4}" fill="${se.cor}"/>`).join('')
        + `<text class="rotulo" x="${x(ult) + 9}" y="${y(se.v(s[ult])) + 4}">${curto(se.v(s[ult]))}</text>`;
    }).join('');
    const larg = s.length > 1 ? (W - m.e - m.d) / (s.length - 1) : W - m.e - m.d;
    const alvos = s.map((_, i) => `<rect class="alvo" data-i="${i}" x="${x(i) - larg / 2}" y="${m.t}" width="${larg}" height="${H - m.t - m.b}"/>`).join('');
    const dados = esc(JSON.stringify(s.map((p) => ({ c: competenciaExibicao(p.comp), x: x(s.indexOf(p)), y: Math.min(...series.map((se) => y(se.v(p)))), v: series.map((se) => [se.nome, se.v(p), se.un ?? '']) }))));
    const legenda = series.length > 1 ? `<div class="legenda">${series.map((se) => `<span><i style="background:${se.cor}"></i>${esc(se.nome)}</span>`).join('')}</div>` : '';
    const resumo = series.map((se) => `${se.nome}: ${s.map((p) => `${competenciaExibicao(p.comp)} ${fmt(se.v(p))}`).join(', ')}`).join('; ');
    return `<section class="cartao"><h2>${esc(titulo)}</h2><p class="sub" style="margin-bottom:4px">${esc(nota)}</p>${legenda}
      <div class="grafico" data-pontos="${dados}" data-w="${W}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(titulo + '. ' + resumo)}">${grade.join('')}${eixoX}
      <line class="guia" x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" visibility="hidden"/>${linhas}${alvos}</svg><div class="dica oculto"></div></div></section>`;
  }
  function degrau(bruto: number) {
    const p = Math.pow(10, Math.floor(Math.log10(Math.max(bruto, 1e-9))));
    const r = bruto / p;
    return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * p;
  }
  const curto = (v: number) => (Math.abs(v) >= 10000 ? (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil' : fmt(Math.round(v)));
  function ligarDicas() {
    document.querySelectorAll<HTMLElement>('#evGraficos .grafico').forEach((g) => {
      const pts = JSON.parse(g.dataset.pontos!) as { c: string; x: number; y: number; v: [string, number, string][] }[];
      const svg = g.querySelector('svg')!, guia = svg.querySelector<SVGLineElement>('.guia')!, dica = g.querySelector<HTMLElement>('.dica')!;
      const W = Number(g.dataset.w);
      const mostrar = (i: number) => {
        const p = pts[i], k = svg.getBoundingClientRect().width / W;
        guia.setAttribute('x1', String(p.x)); guia.setAttribute('x2', String(p.x)); guia.setAttribute('visibility', 'visible');
        dica.innerHTML = `<b>${esc(p.c)}</b>${p.v.map(([nome, v, un]) => `${esc(nome)}: ${fmt(v)}${un}`).join('<br>')}`;
        dica.style.left = `${Math.min(Math.max(p.x * k, 70), svg.getBoundingClientRect().width - 70)}px`; dica.style.top = `${p.y * k - 10}px`;
        dica.classList.remove('oculto');
      };
      const esconder = () => { guia.setAttribute('visibility', 'hidden'); dica.classList.add('oculto'); };
      svg.querySelectorAll<SVGRectElement>('.alvo').forEach((r) => { r.addEventListener('mouseenter', () => mostrar(Number(r.dataset.i))); });
      svg.addEventListener('mouseleave', esconder);
    });
  }

  // ---------- comparar ----------
  function desenharComparacao() {
    const c = st.comp; if (!c) return;
    subtitulo();
    const A = competenciaExibicao(c.a), B = competenciaExibicao(c.b);
    const incompletas = c.equipesMudaram.filter((e) => e.mudanca === 'Ficou incompleta').length;
    const completas = c.equipesMudaram.filter((e) => e.mudanca === 'Ficou completa').length;
    const kpi = (t: string, v: number, sub: string, cls = '') => `<div class="kpi ${cls}"><span>${t}</span><b>${fmt(v)}</b><small>${sub}</small></div>`;
    $('cpKpis').innerHTML = [
      kpi('Profissionais que entraram', c.entraram.length, `estão em ${B} e não em ${A}`),
      kpi('Profissionais que saíram', c.sairam.length, `estavam em ${A} e não em ${B}`),
      kpi('Mudaram de unidade ou carga', c.mudaram.length, `${fmt(c.profsIguais)} continuam iguais`),
      kpi('Equipes que ficaram incompletas', incompletas, `${fmt(completas)} ${completas === 1 ? 'ficou completa' : 'ficaram completas'}`, incompletas ? 'destaque' : ''),
      kpi('Equipes novas / que saíram', c.equipesNovas.length + c.equipesEncerradas.length, `${fmt(c.equipesNovas.length)} novas · ${fmt(c.equipesEncerradas.length)} saíram`),
    ].join('');
    const IND: [string, keyof PontoEvolucao, string?, boolean?][] = [['Profissionais (CNS)', 'profissionais'], ['Vínculos', 'vinculos'], ['Carga horária', 'carga', 'h'], ['Unidades', 'unidades'], ['Equipes da APS', 'equipesAps'], ['Equipes completas', 'equipesCompletas'], ['Equipes à classificar', 'equipesPendentes', '', true]];
    $('cpResumo').innerHTML = `<thead><tr><th>Indicador</th><th>${esc(A)}</th><th>${esc(B)}</th><th>Diferença</th><th>Variação</th></tr></thead><tbody>`
      + IND.map(([r, k, un, caiBem]) => {
        const va = c.pontoA[k] as number, vb = c.pontoB[k] as number;
        return `<tr><td>${r}</td><td class="num">${n(va)}${un ?? ''}</td><td class="num">${n(vb)}${un ?? ''}</td><td class="num">${delta(vb - va, un, caiBem)}</td><td class="num">${va ? ((vb - va) / va * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1, signDisplay: 'exceptZero' }) + '%' : '—'}</td></tr>`;
      }).join('') + '</tbody>';
    $('cpListas').innerHTML = LISTAS.map(([k, r]) => `<button type="button" class="chip" data-lista="${k}" aria-pressed="${k === st.lista}">${r} <b>${fmt(c[k].length)}</b></button>`).join('');
    desenharLista();
  }

  function selo(m: string) {
    const cls = m === 'Ficou incompleta' || m === 'Saiu do CNES' || m === 'Saiu' || m.startsWith('Carga caiu') ? 'ruim' : m === 'Ficou completa' || m === 'Nova' || m === 'Entrou' || m.startsWith('Carga subiu') ? 'bom' : 'neutro';
    return `<span class="selo-mud ${cls}">${esc(m)}</span>`;
  }
  function desenharLista() {
    const c = st.comp; if (!c) return;
    const A = competenciaExibicao(c.a), B = competenciaExibicao(c.b);
    const q = st.busca.trim().toLowerCase();
    const eq = st.lista.startsWith('equipes');
    const todos = c[st.lista] as (ProfMov | EquipeMov)[];
    const achados = q ? todos.filter((x) => Object.values(x).join(' ').toLowerCase().includes(q)) : todos;
    const mostra = achados.slice(0, MOSTRAR);
    let cab: string[], linha: (x: never) => string;
    if (!eq) {
      const p = st.lista;
      cab = ['Profissional', 'CNS', 'Categoria', ...(p === 'mudaram' ? ['O que mudou', `Unidades em ${A}`, `Unidades em ${B}`, `Carga ${A}`, `Carga ${B}`] : p === 'entraram' ? [`Unidades em ${B}`, `Carga ${B}`, 'De onde veio'] : [`Unidades em ${A}`, `Carga ${A}`, 'Para onde foi'])];
      linha = (x: ProfMov) => `<tr><td>${esc(x.nome)}</td><td class="num">${esc(x.cns)}</td><td>${esc(x.categorias)}</td>${p === 'mudaram'
        ? `<td>${selo(x.mudanca)}</td><td>${esc(x.unidadesA)}</td><td>${esc(x.unidadesB)}</td><td class="num">${fmt(x.chA)}h</td><td class="num">${fmt(x.chB)}h</td>`
        : p === 'entraram' ? `<td>${esc(x.unidadesB)}</td><td class="num">${fmt(x.chB)}h</td><td>${esc(x.outroLugar)}</td>` : `<td>${esc(x.unidadesA)}</td><td class="num">${fmt(x.chA)}h</td><td>${esc(x.outroLugar)}</td>`}</tr>`;
    } else {
      const mud = st.lista === 'equipesMudaram';
      cab = [...(mud ? ['O que mudou'] : []), 'Município', 'Unidade', 'Equipe', 'INE', 'Tipo', `Situação em ${A}`, `Situação em ${B}`, `Membros ${A} → ${B}`, `Carga ${A} → ${B}`, ...(mud ? [`O que falta em ${B}`] : [])];
      linha = (x: EquipeMov) => `<tr>${mud ? `<td>${selo(x.mudanca)}</td>` : ''}<td>${esc(x.municipio)}</td><td>${esc(x.unidade)}</td><td>${esc(x.equipe)}</td><td class="num">${esc(x.ine)}</td><td>${esc(x.sigla)}</td><td>${esc(x.situacaoA || '—')}</td><td>${esc(x.situacaoB || '—')}</td><td class="num">${fmt(x.membrosA)} → ${fmt(x.membrosB)}</td><td class="num">${fmt(x.chA)}h → ${fmt(x.chB)}h</td>${mud ? `<td>${esc(x.motivo)}</td>` : ''}</tr>`;
    }
    $('cpTabela').innerHTML = `<thead><tr>${cab.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${mostra.map((x) => linha(x as never)).join('') || `<tr><td colspan="${cab.length}" class="sub">Nada nesta lista${q ? ' com essa busca' : ''}.</td></tr>`}</tbody>`;
    $('cpNotaLista').textContent = achados.length > mostra.length ? `Mostrando ${fmt(mostra.length)} de ${fmt(achados.length)}. Use a busca, ou exporte o XLSX com a lista completa.` : `${fmt(achados.length)} na lista.`;
  }

  return {
    /** A tela ficou visível (ou não): só calcula quando alguém olha. */
    mostrar(v: boolean) { st.visivel = v; if (v) pedir(); },
    pedir,
    onMensagem(m: { tipo: string; [k: string]: unknown }): boolean {
      if (m.tipo === 'evolucao') {
        if (m.id !== st.pedido) return true;
        const o = m.opcoes as { categorias: [string, string][]; siglas: string[] };
        st.filtro.categoria = opcoes('evCategoria', o.categorias, 'Todas', st.filtro.categoria);
        st.filtro.sigla = opcoes('evSigla', o.siglas.map((s) => [s, s]), 'Todos', st.filtro.sigla);
        st.serie = m.serie as PontoEvolucao[]; desenharSerie(st.serie, m.ms as number);
        return true;
      }
      if (m.tipo === 'comparacao') { if (m.id === st.pedido) { st.comp = m.comparacao as Comparacao; desenharComparacao(); } return true; }
      return false;
    },
    arquivoPronto() { const b = $<HTMLButtonElement>('evExportar'); b.disabled = false; b.textContent = 'Exportar XLSX'; },
  };
}
