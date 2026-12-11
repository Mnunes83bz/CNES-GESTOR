// Tela Redistribuição: cada equipe contra o padrão do seu tipo, saldo por regional e sugestões "de → para".
// Também cuida do cartão "Padrão da rede por tipo de equipe" em Configurações (quem guarda o padrão é esta tela).
import { ORDEM_CATEGORIAS } from '../core/agregar';
import type { Categoria } from '../config/padrao';
import { competenciaExibicao } from '../core/normalizar';
import { limparPadroes, PADROES_EXEMPLO, PADROES_PORTARIA, ROTULO_REFERENCIA, type Padrao, type Padroes, type Referencia, type Resultado, type Sugestao } from '../core/redistribuicao';
import { logoValido } from '../core/relatorio';
import { SETOR } from '../exportar/xlsx';
import { noVisualizador, salvarArquivo } from './salvar';

export interface Contexto {
  worker: Worker;
  esc: (s: unknown) => string;
  fmt: (n: number) => string;
  pronto: () => boolean;
  escopo: () => string;
  comp: () => string;
  nomeEscopo: () => string;
  abrirEquipe: (chave: string, titulo: string, sub: string) => void;
  irConfiguracoes: () => void;
  carimbo: () => Record<string, string>;
}

export const CHAVE_PADROES = 'cnesGestor.padroes.v1';
const CHAVE_PADROES_BKP = 'cnesGestor.padroes.backup.v1';
const CHAVE_LOGO = 'cnesGestor.logo.v1';
interface Salvo { padroes: Padroes; salvoEm: string; motivo: string }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ROT: Record<string, string> = Object.fromEntries(ORDEM_CATEGORIAS);
/** Categorias editáveis no padrão (as que fazem sentido numa equipe da APS). */
const CATS_EDITOR: Categoria[] = ['MEDICO', 'ENFERMEIRO', 'TEC_AUX_ENFERMAGEM', 'ACS', 'DENTISTA', 'AUX_TEC_SB', 'PSICOLOGO', 'ASSISTENTE_SOCIAL', 'NUTRICIONISTA', 'FISIOTERAPEUTA'];
const ler = (k: string): Salvo | null => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as Salvo : null; } catch { return null; } };
const gravar = (k: string, v: Salvo) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const dataCurta = (iso: string) => { const d = new Date(iso); return isNaN(+d) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };
const NOME_SIT = { abaixo: 'Abaixo', ok: 'No padrão', acima: 'Acima', misto: 'Sobra e falta' } as const;
const plural = (n: number, s: string, p: string) => (n === 1 ? s : p);
/** "3 médicos", "1 enfermeiro", "2 téc./aux. enf." */
const qtd = (n: number, rotulo: string) => { const r = rotulo.toLowerCase(); return `${n} ${n === 1 || r.includes('.') || r === 'acs' || r.endsWith('s') ? r : r.endsWith('l') ? r.slice(0, -1) + 'is' : r + 's'}`; };

export function iniciarRedistribuicao(ctx: Contexto) {
  const { esc, fmt, worker } = ctx;
  const st = {
    padroes: PADROES_EXEMPLO as Padroes,
    info: 'exemplo inicial',
    ref: 'gtir' as Referencia,
    situacao: '',
    aba: 'equipes' as 'equipes' | 'regional' | 'sugestoes',
    res: null as Resultado | null,
    pedido: 0,
    visivel: false,
    aceitas: new Set<string>(),
    descartadas: [] as string[],
    rascunho: null as Padroes | null,
  };

  // ---------------------------------------------------------------- padrão guardado
  function carregar() {
    const s = ler(CHAVE_PADROES);
    const p = limparPadroes(s?.padroes);
    st.padroes = p ?? PADROES_EXEMPLO;
    st.info = p && s ? `${s.motivo} em ${dataCurta(s.salvoEm)}` : 'exemplo inicial';
    st.rascunho = null;
    desenharEditor();
  }
  function salvar(p: Padroes, motivo: string, aviso: string) {
    const ok = gravar(CHAVE_PADROES_BKP, ler(CHAVE_PADROES) ?? { padroes: st.padroes, salvoEm: new Date().toISOString(), motivo: st.info })
      && gravar(CHAVE_PADROES, { padroes: p, salvoEm: new Date().toISOString(), motivo });
    st.padroes = p; st.info = `${motivo} em ${dataCurta(new Date().toISOString())}`; st.rascunho = null;
    desenharEditor();
    avisoEditor(aviso + (ok ? '' : ' Atenção: o navegador não deixou guardar; vale só até fechar a página.'));
    pedir();
  }
  const statusPadrao = (p: Padroes) => p.validado
    ? `<span class="selo">Validado pela GTIR${p.validadoPor ? ` · ${esc(p.validadoPor)}` : ''}</span>`
    : '<span class="selo pend">A validar pela GTIR</span>';

  // ---------------------------------------------------------------- editor (Configurações)
  function desenharEditor() {
    const p = st.rascunho ?? st.padroes;
    $('cfPdStatus').innerHTML = statusPadrao(p);
    const num = (i: number, campo: string, v: number | undefined) => `<input type="number" min="0" max="${campo.startsWith('ch') ? 5000 : 99}" step="1" inputmode="numeric" data-i="${i}" data-campo="${campo}" value="${v ?? ''}" aria-label="${esc(campo)}">`;
    $('cfPdTabela').innerHTML = `<thead><tr><th>Tipo de equipe</th>${CATS_EDITOR.map((c) => `<th class="c">${esc(ROT[c])}</th>`).join('')}<th class="c">CH mín.</th><th class="c">CH máx.</th><th class="so-admin"></th></tr></thead><tbody>`
      + (p.itens.length ? p.itens.map((it, i) => `<tr><td><b>${esc(it.situacao)}</b></td>${CATS_EDITOR.map((c) => `<td class="c">${num(i, c, it.categorias[c])}</td>`).join('')}<td class="c">${num(i, 'chMin', it.chMin)}</td><td class="c">${num(i, 'chMax', it.chMax)}</td><td class="so-admin"><button type="button" class="btn fantasma" data-remover="${i}" aria-label="Tirar ${esc(it.situacao)}">Tirar</button></td></tr>`).join('')
        : `<tr><td colspan="${CATS_EDITOR.length + 4}" class="sub">Nenhum tipo de equipe no padrão.</td></tr>`) + '</tbody>';
    // Quem não é administrador (versão online) só vê.
    const leitura = document.body.classList.contains('em-linha') && !document.body.classList.contains('admin');
    $('cfPdTabela').querySelectorAll('input').forEach((x) => { x.disabled = leitura; });
    const existentes = new Set(p.itens.map((x) => x.situacao));
    const opcoes = [...new Set([...(st.res?.situacoes.map(([s]) => s) ?? []), ...PADROES_PORTARIA.map((x) => x.situacao)])].filter((s) => !existentes.has(s));
    $<HTMLSelectElement>('cfPdNovo').innerHTML = opcoes.map((s) => `<option>${esc(s)}</option>`).join('');
    $<HTMLButtonElement>('cfPdAdicionar').disabled = !opcoes.length;
    $<HTMLInputElement>('cfPdValidado').checked = p.validado;
    $<HTMLInputElement>('cfPdPor').value = p.validadoPor ?? '';
    $('cfPdPorRot').classList.toggle('oculto', !p.validado);
    $<HTMLButtonElement>('cfPdSalvar').disabled = !st.rascunho;
    $('cfPdDesfazer').classList.toggle('oculto', !ler(CHAVE_PADROES_BKP));
  }
  function avisoEditor(t: string) { $('cfPdAviso').textContent = t; $('cfPdAviso').classList.toggle('oculto', !t); }
  const editar = (f: (p: Padroes) => void) => {
    const p: Padroes = structuredClone(st.rascunho ?? st.padroes);
    f(p);
    // Mudou a régua: a validação anterior deixa de valer, a menos que a pessoa marque de novo.
    st.rascunho = p; desenharEditor(); avisoEditor('');
  };
  $('cfPdTabela').addEventListener('change', (e) => {
    const x = e.target as HTMLInputElement; if (!x.dataset.campo) return;
    editar((p) => {
      const it = p.itens[Number(x.dataset.i)]; const v = x.value === '' ? undefined : Math.max(0, Math.round(Number(x.value)));
      if (x.dataset.campo === 'chMin' || x.dataset.campo === 'chMax') { if (v) it[x.dataset.campo] = v; else delete it[x.dataset.campo]; }
      else { const c = x.dataset.campo as Categoria; if (v) it.categorias[c] = v; else delete it.categorias[c]; }
      if (st.padroes.validado) { p.validado = false; delete p.validadoPor; delete p.validadoEm; }
    });
  });
  $('cfPdTabela').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-remover]'); if (!b) return;
    editar((p) => { p.itens.splice(Number(b.dataset.remover), 1); });
  });
  $('cfPdAdicionar').addEventListener('click', () => {
    const s = $<HTMLSelectElement>('cfPdNovo').value; if (!s) return;
    // Começa pelo mínimo da portaria, quando houver, para a GTIR ajustar.
    const base = PADROES_PORTARIA.find((x) => x.situacao === s);
    editar((p) => { p.itens.push({ situacao: s, categorias: { ...(base?.categorias ?? { MEDICO: 1, ENFERMEIRO: 1 }) }, ...(base?.chMin ? { chMin: base.chMin } : {}) }); });
  });
  $('cfPdValidado').addEventListener('change', (e) => editar((p) => {
    p.validado = (e.target as HTMLInputElement).checked;
    if (p.validado) p.validadoEm = new Date().toISOString(); else { delete p.validadoPor; delete p.validadoEm; }
  }));
  $('cfPdPor').addEventListener('input', (e) => { const v = (e.target as HTMLInputElement).value; const p = structuredClone(st.rascunho ?? st.padroes); p.validadoPor = v; st.rascunho = p; $<HTMLButtonElement>('cfPdSalvar').disabled = false; });
  $('cfPdSalvar').addEventListener('click', () => {
    const p = limparPadroes(st.rascunho); if (!p) return;
    salvar(p, p.validado ? 'Padrão validado pela GTIR' : 'Padrão alterado', p.validado ? 'Padrão salvo e marcado como validado pela GTIR.' : 'Padrão salvo. Ele continua marcado “a validar pela GTIR”.');
  });
  $('cfPdExemplo').addEventListener('click', () => salvar(PADROES_EXEMPLO, 'Exemplo inicial restaurado', 'O padrão voltou ao exemplo inicial (a validar pela GTIR). Para recuperar o anterior, use “Desfazer última alteração”.'));
  $('cfPdDesfazer').addEventListener('click', () => {
    const b = ler(CHAVE_PADROES_BKP); const p = limparPadroes(b?.padroes); if (!p) return;
    salvar(p, 'Alteração desfeita', 'A versão anterior do padrão foi restaurada.');
  });

  // ---------------------------------------------------------------- pedidos
  function pedir() {
    if (!ctx.pronto() || !st.visivel) return;
    st.pedido++;
    worker.postMessage({ tipo: 'redistribuicao', id: st.pedido, escopo: ctx.escopo(), comp: ctx.comp(), situacao: st.situacao, referencia: st.ref, gtir: st.padroes, descartadas: st.descartadas });
  }
  $<HTMLSelectElement>('rdRef').addEventListener('change', (e) => { st.ref = (e.target as HTMLSelectElement).value as Referencia; st.descartadas = []; st.aceitas.clear(); pedir(); });
  $<HTMLSelectElement>('rdSituacao').addEventListener('change', (e) => { st.situacao = (e.target as HTMLSelectElement).value; st.descartadas = []; st.aceitas.clear(); pedir(); });
  $('rdVerPadrao').addEventListener('click', () => { ctx.irConfiguracoes(); setTimeout(() => $('cfPadroes').scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); });
  function trocarAba(a: typeof st.aba) {
    st.aba = a;
    document.querySelectorAll<HTMLButtonElement>('#rdAbas [data-aba]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.aba === a)));
    $('rdPEquipes').classList.toggle('oculto', a !== 'equipes');
    $('rdPRegional').classList.toggle('oculto', a !== 'regional');
    $('rdPSugestoes').classList.toggle('oculto', a !== 'sugestoes');
  }
  $('rdAbas').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-aba]'); if (b) trocarAba(b.dataset.aba as typeof st.aba); });
  $('rdKpis').addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('[data-ir-sugestoes]')) trocarAba('sugestoes'); });

  // ---------------------------------------------------------------- desenho
  const cats = () => Object.keys(st.res?.padrao?.categorias ?? {}) as Categoria[];
  const rotCat = (c: string) => ROT[c] ?? c;
  function desenhar(r: Resultado) {
    st.res = r; st.situacao = r.situacao;
    $('rdVazio').classList.add('oculto'); $('rdConteudo').classList.remove('oculto');
    $('rdSub').textContent = `${ctx.nomeEscopo()} · competência ${competenciaExibicao(ctx.comp())}${r.situacao ? ` · ${r.situacao}` : ''}`;
    $<HTMLSelectElement>('rdSituacao').innerHTML = r.situacoes.map(([s, n]) => `<option value="${esc(s)}"${s === r.situacao ? ' selected' : ''}>${esc(s)} (${fmt(n)})</option>`).join('') || '<option value="">Nenhuma equipe classificada</option>';
    $<HTMLSelectElement>('rdRef').value = st.ref;
    if (document.body.contains($('cfPdNovo'))) desenharEditor();
    // Aviso sobre a régua em uso.
    const aviso = st.ref === 'gtir'
      ? (st.padroes.validado ? '' : `<b>Padrão em validação pela GTIR.</b> A régua usada aqui é um exemplo e pode mudar. ${r.padrao ? `Para ${esc(r.situacao)}: ${descreverPadrao(r.padrao)}.` : ''} A ferramenta só sugere: a decisão é da gestão.`)
      : st.ref === 'portaria'
        ? `<b>Mínimo da portaria.</b> ${r.padrao ? `Para ${esc(r.situacao)}: ${descreverPadrao(r.padrao)}.` : ''} É o piso para a equipe existir e receber o custeio, por isso quase toda equipe da rede aparece “acima” dele. EAP: Portaria GM/MS 2.539/2019. eSF: PNAB. eMulti: Portaria GM/MS 635/2023.`
        : `<b>Mediana da rede.</b> A régua é a equipe “do meio” deste recorte${r.padrao ? `: ${descreverPadrao(r.padrao)}` : ''}. Mostra quem está fora do comum na própria rede, não o que a GTIR definiu.`;
    $('rdAviso').innerHTML = aviso; $('rdAviso').classList.toggle('oculto', !aviso);
    const semPadrao = !r.padrao || !r.equipes.length;
    $('rdSemPadrao').classList.toggle('oculto', !semPadrao);
    $('rdResultado').classList.toggle('oculto', semPadrao);
    $<HTMLButtonElement>('rdXlsx').disabled = semPadrao; $<HTMLButtonElement>('rdPdf').disabled = semPadrao;
    if (semPadrao) {
      $('rdSemPadrao').innerHTML = !r.situacao ? 'Nenhuma equipe classificada neste recorte.'
        : st.ref === 'gtir' ? `Ainda não há padrão da rede para <b>${esc(r.situacao)}</b>. Cadastre em <button type="button" class="link" id="rdIrPadrao">Configurações → Padrão da rede</button>, ou compare com a mediana da rede.`
          : `Não há mínimo de portaria cadastrado para <b>${esc(r.situacao)}</b>. Use o padrão da rede ou a mediana.`;
      $('rdIrPadrao')?.addEventListener('click', () => $('rdVerPadrao').click());
      return;
    }
    desenharKpis(r); desenharFaixa(r); desenharTabela(r); desenharRegional(r); desenharSugestoes(r);
    $('rdRodape').textContent = `Régua: ${ROTULO_REFERENCIA[st.ref]}${st.ref === 'gtir' ? ` (${st.info}${st.padroes.validado ? ', validado' : ', a validar pela GTIR'})` : ''}. Profissionais contados por equipe (pelo INE); carga é a soma das cargas dos membros. Nada é alterado no CNES.`;
  }
  const descreverPadrao = (p: Padrao) => [
    ...Object.entries(p.categorias).map(([c, n]) => qtd(n!, rotCat(c))),
    p.chMin && p.chMax ? `carga de ${p.chMin}h a ${p.chMax}h` : p.chMin ? `carga mínima de ${p.chMin}h` : p.chMax ? `carga máxima de ${p.chMax}h` : '',
  ].filter(Boolean).join(', ');

  function desenharKpis(r: Resultado) {
    const acima = r.equipes.filter((e) => e.situacao === 'acima' || e.situacao === 'misto').length;
    const sobra = r.equipes.reduce((s, e) => s + e.sobra, 0);
    const k = (cls: string, t: string, v: string, sub: string, extra = '') => `<div class="kpi ${cls}"${extra}><span>${t}</span><b>${v}</b><small>${sub}</small></div>`;
    $('rdKpis').innerHTML = [
      k('rd-ruim', 'Equipes abaixo do padrão', fmt(r.antes.abaixo), `de ${fmt(r.equipes.length)} equipes ${esc(r.situacao)}`),
      k('rd-sobra', 'Equipes com sobra', fmt(acima), `${fmt(sobra)} ${plural(sobra, 'profissional', 'profissionais')} além do padrão`),
      k('', 'Vagas em falta', fmt(r.antes.vagas), 'soma das categorias abaixo do padrão'),
      k('destaque rd-clicavel', `Com as ${fmt(r.sugestoes.length)} sugestões`, `${fmt(r.antes.vagas)} <i class="rd-seta" aria-hidden="true">→</i><span class="so-leitor"> para </span> ${fmt(r.depois.vagas)}`, 'vagas em falta, sem contratar ninguém', ' data-ir-sugestoes role="button" tabindex="0"'),
    ].join('');
  }
  function desenharFaixa(r: Resultado) {
    const p = r.padrao!;
    const es = [...r.equipes].sort((a, b) => b.ch - a.ch);
    const max = Math.max(...es.map((e) => e.ch), p.chMax ?? 0, 1) * 1.05;
    const pc = (v: number) => (v / max) * 100;
    const banda = p.chMin || p.chMax ? `<div class="rd-banda" style="left:${pc(p.chMin ?? 0)}%;width:${pc(p.chMax ?? max) - pc(p.chMin ?? 0)}%"></div>` : '';
    const cor = (ch: number) => (p.chMin && ch < p.chMin ? 'baixo' : p.chMax && ch > p.chMax ? 'alto' : 'ok');
    $('rdFaixaSub').textContent = p.chMin || p.chMax
      ? `A faixa verde é a carga do padrão (${p.chMin ? `${fmt(p.chMin)}h` : '0h'} a ${p.chMax ? `${fmt(p.chMax)}h` : 'sem teto'}). Fora dela, a equipe está abaixo ou acima.`
      : 'Soma das cargas dos membros de cada equipe. O padrão não tem faixa de carga: só a composição conta.';
    $('rdFaixa').innerHTML = es.map((e) => `<div class="l"><span title="${esc(e.unidade)}">${esc(e.equipe)}</span><div class="trilho">${banda}<div class="b ${cor(e.ch)}" style="width:${pc(e.ch)}%"></div></div><span class="num">${fmt(e.ch)}h</span></div>`).join('');
  }
  function desenharTabela(r: Resultado) {
    const p = r.padrao!, cs = cats();
    $('rdTabela').innerHTML = `<thead><tr><th>Equipe</th><th>Unidade</th><th>Regional</th>${cs.map((c) => `<th class="c">${esc(rotCat(c))}<br><small>padrão ${p.categorias[c]}</small></th>`).join('')}<th class="c">Carga</th><th>Situação</th></tr></thead><tbody>`
      + r.equipes.map((e) => `<tr><td><button type="button" class="link" data-equipe="${esc(e.chave)}">${esc(e.equipe)}</button><br><small class="sub">INE ${esc(e.ine)}</small></td><td>${esc(e.unidade)}</td><td>${esc(e.regional)}</td>${cs.map((c) => {
        const d = e.d[c] ?? 0, cls = d < 0 ? 'baixo' : d > 0 ? 'alto' : 'ok';
        return `<td class="c"><span class="rd-cel ${cls}">${e.n[c] ?? 0}/${p.categorias[c]}${d ? `<small>${d > 0 ? '+' : '−'}${Math.abs(d)}</small>` : ''}</span></td>`;
      }).join('')}<td class="c num"><span class="rd-cel ${p.chMin && e.ch < p.chMin ? 'baixo' : p.chMax && e.ch > p.chMax ? 'alto' : p.chMin || p.chMax ? 'ok' : ''}">${fmt(e.ch)}h</span></td><td><span class="rd-selo ${e.situacao}">${NOME_SIT[e.situacao]}</span></td></tr>`).join('') + '</tbody>';
  }
  $('rdTabela').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-equipe]'); if (!b) return;
    const eq = st.res?.equipes.find((x) => x.chave === b.dataset.equipe); if (!eq) return;
    ctx.abrirEquipe(eq.chave, eq.equipe, `${eq.unidade} · ${eq.regional} · INE ${eq.ine} · ${eq.situacaoCnes} · ${eq.membros} profissionais, ${fmt(eq.ch)}h · ${NOME_SIT[eq.situacao]} do padrão`);
  });
  function desenharRegional(r: Resultado) {
    const cs = cats();
    const intens = (v: number) => Math.min(v, 5);
    $('rdRegional').innerHTML = `<thead><tr><th>Regional</th>${cs.map((c) => `<th class="c">${esc(rotCat(c))}</th>`).join('')}<th class="c">Equipes abaixo</th></tr></thead><tbody>`
      + r.regionais.map((g) => `<tr><td><b>${esc(g.regional)}</b></td>${cs.map((c) => {
        const x = g.porCat[c] ?? { sobra: 0, falta: 0 };
        return `<td class="c"><span class="rd-par"><span class="s i${intens(x.sobra)}" title="${x.sobra} a mais">${x.sobra ? `+${x.sobra}` : '0'}</span><span class="f i${intens(x.falta)}" title="${x.falta} a menos">${x.falta ? `−${x.falta}` : '0'}</span></span></td>`;
      }).join('')}<td class="c">${fmt(g.abaixo)} de ${fmt(g.equipes)}</td></tr>`).join('') + '</tbody>';
    // Pares de unidades, a partir das sugestões.
    const pares = new Map<string, { de: string; deReg: string; para: string; paraReg: string; cats: Map<string, number> }>();
    for (const s of r.sugestoes) {
      if (s.mesmaUnidade) continue;
      const k = `${s.deUnidade}|${s.paraUnidade}`;
      if (!pares.has(k)) pares.set(k, { de: s.deUnidade, deReg: s.deRegional, para: s.paraUnidade, paraReg: s.paraRegional, cats: new Map() });
      const p = pares.get(k)!; p.cats.set(s.cat, (p.cats.get(s.cat) ?? 0) + 1);
    }
    const lista = [...pares.values()].sort((a, b) => [...b.cats.values()].reduce((x, y) => x + y, 0) - [...a.cats.values()].reduce((x, y) => x + y, 0)).slice(0, 12);
    const desc = (m: Map<string, number>) => [...m.entries()].map(([c, n]) => qtd(n, rotCat(c))).join(' · ');
    $('rdPares').innerHTML = lista.length ? lista.map((p) => `<div class="rd-parunid"><div><small>Sobra em</small><b>${esc(p.de)}</b><small>${esc(p.deReg)}</small></div><div class="rd-seta" aria-hidden="true">→</div><div><small>Falta em</small><b>${esc(p.para)}</b><small>${esc(p.paraReg)}</small></div><div class="rd-parcats">${esc(desc(p.cats))}${p.deReg === p.paraReg ? ' · <span class="rd-tag mesma">mesma regional</span>' : ''}</div></div>`).join('')
      : '<p class="sub">Nenhuma unidade com sobra do que falta em outra.</p>';
  }
  function desenharSugestoes(r: Resultado) {
    const mesmas = r.sugestoes.filter((s) => s.mesmaRegional).length;
    $('rdNSug').textContent = String(r.sugestoes.length);
    const resta = r.semSobra.map(([c, n]) => qtd(n, rotCat(c))).join(', ');
    $('rdAntesDepois').innerHTML = `
      <div class="rd-ad"><span>Equipes abaixo do padrão</span><div><s>${fmt(r.antes.abaixo)}</s> → ${fmt(r.depois.abaixo)}</div><span>${fmt(mesmas)} de ${fmt(r.sugestoes.length)} mudanças na mesma regional</span></div>
      <div class="rd-ad"><span>Vagas em falta</span><div><s>${fmt(r.antes.vagas)}</s> → ${fmt(r.depois.vagas)}</div><span>${r.antes.vagas ? `${Math.round((1 - r.depois.vagas / r.antes.vagas) * 100)}% resolvido com quem já está na rede` : 'nenhuma falta'}</span></div>
      <div class="rd-ad"><span>Ainda faltam (contratar ou outra solução)</span><div>${fmt(r.depois.vagas)} ${plural(r.depois.vagas, 'vaga', 'vagas')}</div><span>${resta ? esc(resta) : 'nada'}</span></div>`;
    $('rdDescartadas').classList.toggle('oculto', !st.descartadas.length);
    $('rdDescartadas').innerHTML = st.descartadas.length ? `${st.descartadas.length} ${plural(st.descartadas.length, 'sugestão descartada', 'sugestões descartadas')}. <button type="button" class="link" id="rdRecolocar">Recolocar</button>` : '';
    $('rdRecolocar')?.addEventListener('click', () => { st.descartadas = []; pedir(); });
    $('rdSugestoes').innerHTML = r.sugestoes.length ? r.sugestoes.map((s, i) => {
      const ok = st.aceitas.has(s.id);
      return `<div class="rd-sug${ok ? ' aceita' : ''}"><div class="idx">${i + 1}</div>
        <div class="q"><b>${esc(s.prof)}</b><small>${esc(rotCat(s.cat))} · ${fmt(s.ch)}h</small><span class="rd-tag" title="${esc(s.vinRaw)}">${esc(s.vin)}${s.aviso ? ` · ⚠ ${esc(s.aviso)}` : ''}</span></div>
        <div class="de"><b>${esc(s.deEquipe)}</b><small>${esc(s.deUnidade)} · ${esc(s.deRegional)}</small></div>
        <div class="rd-seta" aria-hidden="true">→</div>
        <div class="pa"><b>${esc(s.paraEquipe)}</b><small>${esc(s.paraUnidade)} · ${esc(s.paraRegional)}</small> <span class="rd-tag ${s.mesmaRegional ? 'mesma' : ''}">${s.mesmaUnidade ? 'mesma unidade' : s.mesmaRegional ? 'mesma regional' : 'outra regional'}</span></div>
        <div class="ef"><span class="o">Origem fica com <b>${s.deAntes - 1}</b> (era ${s.deAntes})</span><span class="d">Destino passa a <b>${s.paraAntes + 1}</b> (era ${s.paraAntes})</span><small>padrão: ${r.padrao!.categorias[s.cat]}</small></div>
        <div class="ac"><button type="button" class="sim" data-aceitar="${esc(s.id)}" aria-pressed="${ok}" aria-label="Levar adiante a sugestão ${i + 1}">✓</button><button type="button" data-descartar="${esc(s.id)}" aria-label="Descartar a sugestão ${i + 1} e procurar outra">✕</button></div></div>`;
    }).join('') : '<p class="vazio" style="padding:24px">Nenhuma sugestão: não há sobra da categoria que falta em equipes do mesmo tipo, ou as faltas já estão resolvidas.</p>';
  }
  $('rdSugestoes').addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const a = t.closest<HTMLElement>('[data-aceitar]'), d = t.closest<HTMLElement>('[data-descartar]');
    if (a) { const id = a.dataset.aceitar!; if (st.aceitas.has(id)) st.aceitas.delete(id); else st.aceitas.add(id); if (st.res) desenharSugestoes(st.res); }
    if (d) { st.descartadas.push(d.dataset.descartar!); st.aceitas.delete(d.dataset.descartar!); pedir(); }
  });

  // ---------------------------------------------------------------- exportar
  $('rdXlsx').addEventListener('click', () => {
    const b = $<HTMLButtonElement>('rdXlsx'); b.disabled = true; b.textContent = 'Gerando…';
    worker.postMessage({ tipo: 'exportarRedistribuicao', escopo: ctx.escopo(), comp: ctx.comp(), situacao: st.situacao, referencia: st.ref, gtir: st.padroes, descartadas: st.descartadas, aceitas: [...st.aceitas], info: st.info, carimbo: ctx.carimbo() });
  });
  $('rdPdf').addEventListener('click', () => {
    const r = st.res; if (!r?.padrao) return;
    const w = noVisualizador() ? null : window.open('', '_blank');
    if (!w && !noVisualizador()) { $('rdAviso').classList.remove('oculto'); $('rdAviso').textContent = 'O navegador bloqueou a janela do PDF. Permita janelas pop-up para este arquivo.'; return; }
    const html = pdf(r);
    if (w) { w.document.open(); w.document.write(html); w.document.close(); return; }
    void salvarArquivo(`redistribuicao_${r.situacao.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}_${ctx.comp()}.html`, html, 'text/html');
  });
  function pdf(r: Resultado): string {
    const p = r.padrao!, cs = cats();
    const logo = (() => { try { const l = localStorage.getItem(CHAVE_LOGO); return logoValido(l) ? l : ''; } catch { return ''; } })();
    const titulo = `Redistribuição de profissionais · ${r.situacao}`;
    const decisao = (s: Sugestao) => (st.aceitas.has(s.id) ? 'Levar adiante' : 'Para avaliar');
    const regua = `${ROTULO_REFERENCIA[st.ref]}: ${descreverPadrao(p)}${st.ref === 'gtir' ? (st.padroes.validado ? ' (validado pela GTIR)' : ' (A VALIDAR PELA GTIR)') : ''}`;
    const sugs = st.aceitas.size ? r.sugestoes.filter((s) => st.aceitas.has(s.id)) : r.sugestoes;
    const car = ctx.carimbo();
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>
      @page{size:A4 landscape;margin:12mm}body{font-family:Arial,sans-serif;color:#173143;font-size:10px}
      header{display:flex;gap:14px;align-items:center;border-bottom:2px solid #13334c;padding-bottom:8px;margin-bottom:10px}
      header img{max-height:46px;max-width:160px}.logo-vazio{width:120px;height:40px;border:1px dashed #9db3bd;color:#6b8291;font-size:9px;display:flex;align-items:center;justify-content:center}
      h1{font-size:15px;margin:0}h2{font-size:11px;margin:2px 0 0;font-weight:normal;color:#4f6575}h3{font-size:12px;margin:14px 0 6px}
      .kpis{display:flex;gap:8px;margin:8px 0}.kpis div{flex:1;border:1px solid #d3dfdb;border-radius:6px;padding:6px 8px}.kpis b{display:block;font-size:16px}
      .aviso{background:#fff7e6;border:1px solid #f1d39a;padding:6px 8px;border-radius:6px}
      table{border-collapse:collapse;width:100%}th,td{border:1px solid #d3dfdb;padding:3px 5px;text-align:left}th{background:#13334c;color:#fff}
      td.c{text-align:center}.baixo{color:#8c2a17;font-weight:bold}.alto{color:#14506a;font-weight:bold}
      thead{display:table-header-group}tr{page-break-inside:avoid}.quebra{page-break-before:always}
      footer{margin-top:10px;color:#4f6575;font-size:9px;border-top:1px solid #d3dfdb;padding-top:6px}</style></head><body>
      <header>${logo ? `<img src="${esc(logo)}" alt="Logotipo">` : '<div class="logo-vazio">LOGOTIPO</div>'}<div><h1>${esc(titulo)}</h1><h2>Fundação Municipal de Saúde de Niterói · GTIR · ${esc(ctx.nomeEscopo())} · competência ${esc(competenciaExibicao(ctx.comp()))}</h2></div></header>
      <p class="aviso"><b>Régua:</b> ${esc(regua)}. A ferramenta só sugere: a decisão é da gestão. Nada foi alterado no CNES.</p>
      <div class="kpis"><div>Equipes abaixo do padrão<b>${r.antes.abaixo} → ${r.depois.abaixo}</b></div><div>Vagas em falta<b>${r.antes.vagas} → ${r.depois.vagas}</b></div><div>Sugestões<b>${r.sugestoes.length}</b>${r.sugestoes.filter((s) => s.mesmaRegional).length} na mesma regional</div><div>Ainda faltam<b>${r.depois.vagas}</b>${esc(r.semSobra.map(([c, n]) => qtd(n, rotCat(c))).join(', ') || '—')}</div></div>
      <h3>Sugestões de remanejamento${st.aceitas.size ? ' marcadas para levar adiante' : ''}</h3>
      <table><thead><tr><th>#</th><th>Profissional</th><th>Categoria</th><th>Carga</th><th>Vínculo</th><th>De (equipe · unidade · regional)</th><th>Para (equipe · unidade · regional)</th><th>Efeito</th><th>Decisão</th></tr></thead><tbody>
      ${sugs.map((s, i) => `<tr><td>${i + 1}</td><td>${esc(s.prof)}</td><td>${esc(rotCat(s.cat))}</td><td>${s.ch}h</td><td>${esc(s.vin)}${s.aviso ? ` (${esc(s.aviso)})` : ''}</td><td>${esc(s.deEquipe)} · ${esc(s.deUnidade)} · ${esc(s.deRegional)}</td><td>${esc(s.paraEquipe)} · ${esc(s.paraUnidade)} · ${esc(s.paraRegional)}</td><td>origem ${s.deAntes}→${s.deAntes - 1}, destino ${s.paraAntes}→${s.paraAntes + 1}</td><td>${decisao(s)}</td></tr>`).join('') || '<tr><td colspan="9">Nenhuma sugestão.</td></tr>'}
      </tbody></table>
      <h3 class="quebra">Equipes × padrão</h3>
      <table><thead><tr><th>Equipe</th><th>INE</th><th>Unidade</th><th>Regional</th>${cs.map((c) => `<th>${esc(rotCat(c))} (${p.categorias[c]})</th>`).join('')}<th>Carga</th><th>Situação</th></tr></thead><tbody>
      ${r.equipes.map((e) => `<tr><td>${esc(e.equipe)}</td><td>${esc(e.ine)}</td><td>${esc(e.unidade)}</td><td>${esc(e.regional)}</td>${cs.map((c) => { const d = e.d[c] ?? 0; return `<td class="c ${d < 0 ? 'baixo' : d > 0 ? 'alto' : ''}">${e.n[c] ?? 0}${d ? ` (${d > 0 ? '+' : ''}${d})` : ''}</td>`; }).join('')}<td class="c">${e.ch}h</td><td>${NOME_SIT[e.situacao]}</td></tr>`).join('')}
      </tbody></table>
      <p>Contém nomes de profissionais: documento de uso restrito.</p>
      <footer>Fonte: CNES (Elasticnes) · ${esc(SETOR)} · ${Object.entries(car).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(' · ')}</footer>
      <script>window.onload=function(){setTimeout(function(){window.print()},200)}<\/script></body></html>`;
  }

  carregar();
  return {
    mostrar(sim: boolean) { st.visivel = sim; if (sim) pedir(); },
    pedir,
    /** Configurações recarregadas (ex.: cópia restaurada ou mudança de outra pessoa da equipe). */
    recarregar() { carregar(); pedir(); },
    infoPadrao: () => `${st.padroes.validado ? 'validado pela GTIR' : 'a validar pela GTIR'} · ${st.info}`,
    arquivoPronto() { const b = $<HTMLButtonElement>('rdXlsx'); b.textContent = 'Exportar XLSX'; b.disabled = !st.res?.padrao; },
    onMensagem(m: { tipo: string; id?: number; resultado?: Resultado }): boolean {
      if (m.tipo === 'redistribuicao') { if (m.id === st.pedido && m.resultado) desenhar(m.resultado); return true; }
      return false;
    },
  };
}
