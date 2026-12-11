// Tela Configurações: recorte da rede, tabelas de classificação em uso, logotipo (PDF e XLSX),
// cópia de segurança de tudo o que fica guardado no navegador e limpeza desses dados.
import { AC, CONFIG_PADRAO, type Config } from '../config/padrao';
import { limparUnidade } from '../core/regional';
import { logoValido, modeloValido } from '../core/relatorio';
import { salvarArquivo } from './salvar';
import { limparPadroes } from '../core/redistribuicao';
import { aplicarRegras, CATEGORIAS, importarRegras, NOME_TIPO_REGRA, type Regra, type TipoRegra } from '../core/regras';

export interface Contexto {
  worker: Worker;
  esc: (s: unknown) => string;
  fmt: (n: number) => string;
  pronto: () => boolean;
  comp: () => string;
  regras: () => Regra[];
  regional: () => Config['regional'];
  editarRegra: (tipo: TipoRegra, codigo: string) => void;
  logoMudou: () => void;
  baseGuardada: () => string;
}

type Rede = Config['rede'];
interface RedeSalva { rede: Rede; salvoEm: string; motivo: string }
interface Contagem { registros: number; profissionais: number; unidades: number }
interface Uso { registros: number; exemplo: string }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const CHAVE_REDE = 'cnesGestor.rede.v1';
const CHAVE_REDE_BKP = 'cnesGestor.rede.backup.v1';
const CHAVE_LOGO = 'cnesGestor.logo.v1';
const CHAVE_COPIA_BKP = 'cnesGestor.copia.backup.v1';
/** O que entra na cópia de segurança. As cópias de "Desfazer" ficam de fora. */
const GUARDADOS: [string, string][] = [
  ['cnesGestor.regional.v1', 'Regional_TAB'],
  ['cnesGestor.regras.v1', 'Regras da GTIR'],
  ['cnesGestor.modelos.v1', 'Modelos de relatório'],
  [CHAVE_LOGO, 'Logotipo'],
  [CHAVE_REDE, 'Recorte da rede'],
  ['cnesGestor.padroes.v1', 'Padrão da rede (Redistribuição)'],
];
const NATUREZAS = ['PÚBLICO', 'PRIVADO', 'SEM FINS LUCRATIVOS'];
const ROTULO_CAT: Record<string, string> = Object.fromEntries(CATEGORIAS);
const dataCurta = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const lerTexto = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const gravarTexto = (k: string, v: string) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };
const apagar = (k: string) => { try { localStorage.removeItem(k); } catch { /* sem armazenamento */ } };
const lerJson = <T,>(k: string): T | null => { const v = lerTexto(k); if (!v) return null; try { return JSON.parse(v) as T; } catch { return null; } };
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} KB`);
const mesmaRede = (a: Rede, b: Rede) => a.municipio === b.municipio && a.natureza === b.natureza && a.gestao === b.gestao && a.exigeAtendeSus === b.exigeAtendeSus;

/** Recorte da rede salvo, validado. Fora do padrão só o que for válido. */
export function limparRede(x: unknown): Rede | null {
  const r = x as Partial<Rede> | null;
  if (!r || typeof r !== 'object') return null;
  const municipio = String(r.municipio ?? '').trim().toUpperCase();
  const natureza = String(r.natureza ?? '').trim().toUpperCase();
  const gestao = String(r.gestao ?? '').trim().toUpperCase();
  if (!municipio || !NATUREZAS.includes(natureza) || !gestao) return null;
  return { municipio, natureza, gestao, exigeAtendeSus: r.exigeAtendeSus !== false };
}

/** Confere uma cópia de segurança e devolve só o que é válido, com um resumo. */
export function lerCopia(json: unknown): { itens: [string, string][]; resumo: string[]; ignorados: string[] } {
  const c = json as { ferramenta?: string; dados?: Record<string, unknown> } | null;
  if (!c || c.ferramenta !== 'CNES Gestor 2.0' || !c.dados || typeof c.dados !== 'object') throw new Error('Este arquivo não é uma cópia de segurança do CNES Gestor 2.0.');
  const itens: [string, string][] = [], resumo: string[] = [], ignorados: string[] = [];
  for (const [chave, nome] of GUARDADOS) {
    const v = c.dados[chave];
    if (v === undefined || v === null) continue;
    if (chave === 'cnesGestor.regional.v1') {
      const s = v as { lista?: unknown[]; salvoEm?: string; motivo?: string };
      const lista = (Array.isArray(s.lista) ? s.lista : []).map((u) => limparUnidade(u as never)).filter((u) => !!u);
      if (!lista.length) { ignorados.push(nome); continue; }
      itens.push([chave, JSON.stringify({ lista, salvoEm: new Date().toISOString(), motivo: 'Restaurada da cópia de segurança' })]);
      resumo.push(`Regional_TAB com ${lista.length} unidades`);
    } else if (chave === 'cnesGestor.regras.v1') {
      try {
        const { regras, ignoradas } = importarRegras(v);
        itens.push([chave, JSON.stringify({ regras, salvoEm: new Date().toISOString(), motivo: 'Restauradas da cópia de segurança' })]);
        resumo.push(`${regras.length} regra(s) da GTIR${ignoradas ? ` (${ignoradas} inválida(s) ignorada(s))` : ''}`);
      } catch { ignorados.push(nome); }
    } else if (chave === 'cnesGestor.modelos.v1') {
      const ms = Array.isArray(v) ? v.filter(modeloValido) : [];
      if (!ms.length) { ignorados.push(nome); continue; }
      itens.push([chave, JSON.stringify(ms)]);
      resumo.push(`${ms.length} modelo(s) de relatório`);
    } else if (chave === CHAVE_LOGO) {
      if (!logoValido(v)) { ignorados.push(nome); continue; }
      itens.push([chave, v]);
      resumo.push('logotipo');
    } else if (chave === CHAVE_REDE) {
      const rede = limparRede((v as { rede?: unknown }).rede);
      if (!rede) { ignorados.push(nome); continue; }
      itens.push([chave, JSON.stringify({ rede, salvoEm: new Date().toISOString(), motivo: 'Restaurado da cópia de segurança' })]);
      resumo.push(`recorte da rede (${rede.municipio}, ${rede.natureza.toLowerCase()}, gestão ${rede.gestao.toLowerCase()})`);
    } else if (chave === 'cnesGestor.padroes.v1') {
      const p = limparPadroes((v as { padroes?: unknown }).padroes);
      if (!p) { ignorados.push(nome); continue; }
      itens.push([chave, JSON.stringify({ padroes: p, salvoEm: new Date().toISOString(), motivo: 'Restaurado da cópia de segurança' })]);
      resumo.push(`padrão da rede (${p.itens.length} tipo(s) de equipe, ${p.validado ? 'validado' : 'a validar'})`);
    }
  }
  return { itens, resumo, ignorados };
}

export function iniciarConfiguracoes(ctx: Contexto) {
  const { esc, fmt, worker } = ctx;
  const st = {
    rede: CONFIG_PADRAO.rede as Rede,
    redeInfo: '',
    simulacao: 0,
    aba: 'vinculo' as TipoRegra,
    uso: null as null | Record<TipoRegra, Record<string, Uso>>,
    pedidoUso: 0,
    confirmarPadrao: 0,
  };

  // ---------- recorte da rede ----------
  function carregarRede() {
    const s = lerJson<RedeSalva>(CHAVE_REDE);
    const r = limparRede(s?.rede);
    st.rede = r ?? CONFIG_PADRAO.rede;
    st.redeInfo = r && s ? `${s.motivo} em ${dataCurta(s.salvoEm)}` : 'recorte padrão';
    worker.postMessage({ tipo: 'rede', rede: st.rede });
    preencherRede(st.rede);
  }
  function preencherRede(r: Rede) {
    $<HTMLInputElement>('cfMunicipio').value = r.municipio;
    $<HTMLSelectElement>('cfNatureza').value = r.natureza;
    const g = $<HTMLSelectElement>('cfGestao');
    if (![...g.options].some((o) => o.value === r.gestao)) g.insertAdjacentHTML('beforeend', `<option>${esc(r.gestao)}</option>`);
    g.value = r.gestao;
    $<HTMLInputElement>('cfAtendeSus').checked = r.exigeAtendeSus;
    $('cfRedeStatus').textContent = `${st.redeInfo} · ${mesmaRede(r, CONFIG_PADRAO.rede) ? 'igual ao padrão' : 'diferente do padrão'}`;
    ($('cfRedePadrao') as HTMLButtonElement).disabled = mesmaRede(st.rede, CONFIG_PADRAO.rede);
    simularRede();
  }
  const redeDoForm = (): Rede | null => limparRede({
    municipio: $<HTMLInputElement>('cfMunicipio').value, natureza: $<HTMLSelectElement>('cfNatureza').value,
    gestao: $<HTMLSelectElement>('cfGestao').value, exigeAtendeSus: $<HTMLInputElement>('cfAtendeSus').checked,
  });
  function simularRede() {
    const r = redeDoForm();
    const mudou = !!r && !mesmaRede(r, st.rede);
    ($('cfRedeSalvar') as HTMLButtonElement).disabled = !mudou;
    if (!r) { $('cfRedeEfeito').textContent = 'Preencha o município e a gestão.'; return; }
    if (!ctx.pronto()) { $('cfRedeEfeito').textContent = 'Sem base carregada: não dá para mostrar o efeito, mas o recorte pode ser salvo.'; return; }
    $('cfRedeEfeito').textContent = 'Calculando…';
    worker.postMessage({ tipo: 'simularRede', id: ++st.simulacao, rede: r, comp: ctx.comp() });
  }
  function desenharEfeito(m: { antes: Contagem; depois: Contagem; municipios: string[]; gestoes: string[] }) {
    const r = redeDoForm(); if (!r) return;
    const t = (c: Contagem) => `${fmt(c.profissionais)} profissionais, ${fmt(c.unidades)} unidades, ${fmt(c.registros)} registros`;
    $('cfRedeEfeito').innerHTML = mesmaRede(r, st.rede)
      ? `Na competência escolhida, a rede tem ${esc(t(m.antes))}.`
      : `Hoje: ${esc(t(m.antes))}.<br><b>Com este recorte: ${esc(t(m.depois))}.</b>${m.depois.registros ? '' : ' Nenhum registro entra: confira o município e a gestão.'}`;
    $('cfMunicipios').innerHTML = m.municipios.map((v) => `<option value="${esc(v)}">`).join('');
    const g = $<HTMLSelectElement>('cfGestao'), atual = g.value;
    const gs = [...new Set(['MUNICIPAL', 'ESTADUAL', 'DUPLA', ...m.gestoes, atual].filter(Boolean))];
    if (gs.join() !== [...g.options].map((o) => o.value).join()) { g.innerHTML = gs.map((v) => `<option>${esc(v)}</option>`).join(''); g.value = atual; }
  }
  function salvarRede(r: Rede, motivo: string) {
    const ok = gravarTexto(CHAVE_REDE_BKP, lerTexto(CHAVE_REDE) ?? JSON.stringify({ rede: st.rede, salvoEm: new Date().toISOString(), motivo: st.redeInfo }))
      && gravarTexto(CHAVE_REDE, JSON.stringify({ rede: r, salvoEm: new Date().toISOString(), motivo } satisfies RedeSalva));
    st.rede = r; st.redeInfo = `${motivo} em ${dataCurta(new Date().toISOString())}`;
    worker.postMessage({ tipo: 'rede', rede: r });
    preencherRede(r);
    avisoRede((ctx.pronto() ? 'Recorte salvo. Reprocessando a base…' : 'Recorte salvo.') + (ok ? '' : ' Atenção: o navegador não deixou guardar; vale só até fechar a página.'));
  }
  function avisoRede(t: string) { $('cfRedeAviso').textContent = t; $('cfRedeAviso').classList.toggle('oculto', !t); }
  for (const id of ['cfMunicipio', 'cfNatureza', 'cfGestao', 'cfAtendeSus']) $(id).addEventListener(id === 'cfMunicipio' ? 'input' : 'change', simularRede);
  $('formRede').addEventListener('submit', (e) => { e.preventDefault(); const r = redeDoForm(); if (r) salvarRede(r, 'Recorte alterado'); });
  $('cfRedePadrao').addEventListener('click', () => salvarRede(CONFIG_PADRAO.rede, 'Recorte padrão restaurado'));

  // ---------- tabelas em uso ----------
  function pedirUso() { if (ctx.pronto()) worker.postMessage({ tipo: 'usoTabelas', id: ++st.pedidoUso }); }
  function desenharTabelas() {
    const regras = ctx.regras();
    const cfg = aplicarRegras({ ...CONFIG_PADRAO, regional: ctx.regional() }, regras);
    const regra = (t: TipoRegra, c: string) => regras.find((r) => r.tipo === t && r.codigo === c);
    const uso = st.uso?.[st.aba] ?? {};
    const tabela: Record<TipoRegra, Record<string, string>> = { vinculo: cfg.vinculos, cbo: cfg.cbo, equipe: cfg.tiposEquipe };
    const valor = (t: TipoRegra, v: string) => (t === 'cbo' ? ROTULO_CAT[v] ?? v : v === AC ? 'À classificar' : v);
    const t = st.aba;
    const linhas = Object.entries(tabela[t]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)); // ordem do código: 0101, 010301, 0104… 09, 10
    const colUso = st.uso ? '<th class="num" style="text-align:right">Registros na base</th><th>Como aparece no extrato</th>' : '';
    $('cfTabela').innerHTML = `<thead><tr><th>Código</th><th>Classificação</th>${t === 'equipe' ? '<th>Avaliada pela composição</th>' : ''}<th>Origem</th>${colUso}<th></th></tr></thead><tbody>`
      + linhas.map(([c, v]) => {
        const r = regra(t, c), u = uso[c];
        const origem = r ? `<span class="selo">Regra da GTIR</span> <span class="sub" style="font-size:12px">${esc(r.nota)}</span>` : v === AC ? '<span class="selo pend">Aguardando decisão</span>' : '<span class="selo fora">Padrão</span>';
        return `<tr><td><b>${esc(c)}</b></td><td>${esc(valor(t, v))}</td>${t === 'equipe' ? `<td>${cfg.equipesAps.includes(v) ? 'Sim' : 'Não (fora da APS)'}</td>` : ''}<td>${origem}</td>`
          + (st.uso ? `<td class="num" style="text-align:right">${u ? fmt(u.registros) : '0'}</td><td class="sub" style="font-size:12px">${esc(u?.exemplo ?? '')}</td>` : '')
          + `<td><button type="button" class="btn fantasma" style="min-height:34px;padding:4px 12px" data-editar="${esc(c)}">${r ? 'Editar regra' : 'Alterar'}</button></td></tr>`;
      }).join('') + '</tbody>';
    $('cfTabelaNota').textContent = (t === 'vinculo'
      ? 'O código do vínculo é comparado pelo começo: 09 vale para 090100, 090200… Quando dois servem, vale o mais longo.'
      : t === 'cbo' ? 'Com 4 dígitos vale para a família; com 6 caracteres, só para aquele código. CBO que não está aqui conta como “Outros”.'
        : 'Equipe com código que não está aqui fica como “À classificar”.')
      + ' Para mudar, use “Alterar”: a regra é salva com justificativa e aparece também no Diagnóstico.'
      + (st.uso ? '' : ' Carregue uma base para ver quantos registros usam cada código.');
    document.querySelectorAll<HTMLButtonElement>('#cfAbas [data-aba]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.aba === t)));
  }
  $('cfTabela').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-editar]'); if (b) ctx.editarRegra(st.aba, b.dataset.editar!); });
  $('dlgRegra').addEventListener('close', () => { if (!$('pagConfiguracoes').classList.contains('oculto')) setTimeout(desenharTabelas, 0); });
  $('cfNovoCodigo').addEventListener('click', () => ctx.editarRegra(st.aba, ''));
  document.querySelectorAll<HTMLButtonElement>('#cfAbas [data-aba]').forEach((b) => b.addEventListener('click', () => { st.aba = b.dataset.aba as TipoRegra; $('cfNovoCodigo').textContent = `Novo código de ${NOME_TIPO_REGRA[st.aba].toLowerCase()}`; desenharTabelas(); }));

  // ---------- logotipo ----------
  function desenharLogo() {
    const l = lerTexto(CHAVE_LOGO);
    $('cfLogo').innerHTML = l ? `<img src="${esc(l)}" alt="Logotipo atual" style="max-height:60px;max-width:220px">` : '<div class="logo-vazio-cfg">Sem logotipo: o PDF mostra um espaço reservado</div>';
    $('cfLogoRemover').classList.toggle('oculto', !l);
  }
  $('cfLogoCarregar').addEventListener('click', () => $<HTMLInputElement>('cfEntradaLogo').click());
  $<HTMLInputElement>('cfEntradaLogo').addEventListener('change', (e) => {
    const i = e.target as HTMLInputElement; const a = i.files?.[0]; i.value = ''; if (!a) return;
    if (!a.type.startsWith('image/')) { avisoGeral('Escolha um arquivo de imagem (PNG, JPG ou SVG).'); return; }
    if (a.size > 400 * 1024) { avisoGeral('A imagem do logotipo deve ter no máximo 400 KB.'); return; }
    const fr = new FileReader();
    fr.onload = () => { if (!logoValido(String(fr.result))) { avisoGeral('Escolha um arquivo de imagem (PNG, JPG ou SVG).'); return; } if (!gravarTexto(CHAVE_LOGO, String(fr.result))) avisoGeral('O navegador não deixou guardar o logotipo.'); desenharLogo(); ctx.logoMudou(); desenharGuardados(); };
    fr.readAsDataURL(a);
  });
  $('cfLogoRemover').addEventListener('click', () => { apagar(CHAVE_LOGO); desenharLogo(); ctx.logoMudou(); desenharGuardados(); });

  // ---------- cópia de segurança ----------
  function exportarCopia() {
    const dados: Record<string, unknown> = {};
    for (const [k] of GUARDADOS) { const v = lerTexto(k); if (v) dados[k] = k === CHAVE_LOGO ? v : (() => { try { return JSON.parse(v); } catch { return undefined; } })(); }
    const copia = { ferramenta: 'CNES Gestor 2.0', tipo: 'copia-de-seguranca', geradaEm: new Date().toISOString(), dados };
    const bytes = new TextEncoder().encode(JSON.stringify(copia, null, 1));
    void salvarArquivo(`cnes-gestor_configuracoes_${new Date().toISOString().slice(0, 10)}.json`, bytes, 'application/json');
  }
  $('cfExportar').addEventListener('click', exportarCopia);
  $('cfImportar').addEventListener('click', () => $<HTMLInputElement>('cfEntradaCopia').click());
  $<HTMLInputElement>('cfEntradaCopia').addEventListener('change', async (e) => {
    const i = e.target as HTMLInputElement; const a = i.files?.[0]; i.value = ''; if (!a) return;
    let lida: ReturnType<typeof lerCopia>;
    try { lida = lerCopia(JSON.parse(await a.text())); } catch (err) { avisoGeral(err instanceof SyntaxError ? `${a.name} não é um arquivo JSON válido.` : (err as Error).message); return; }
    if (!lida.itens.length) { avisoGeral(`Nada aproveitável em ${a.name}.`); return; }
    // guarda o estado atual para poder desfazer
    const atual: Record<string, string> = {};
    for (const [k] of GUARDADOS) { const v = lerTexto(k); if (v) atual[k] = v; }
    gravarTexto(CHAVE_COPIA_BKP, JSON.stringify({ salvoEm: new Date().toISOString(), dados: atual }));
    for (const [k, v] of lida.itens) gravarTexto(k, v);
    sessionStorage.setItem('cnesGestor.avisoCopia', `Cópia de segurança ${a.name} restaurada: ${lida.resumo.join(', ')}.${lida.ignorados.length ? ` Ignorado por estar inválido: ${lida.ignorados.join(', ')}.` : ''} Para voltar ao que havia antes, use “Desfazer a última restauração”.`);
    location.reload();
  });
  $('cfDesfazerCopia').addEventListener('click', () => {
    const b = lerJson<{ dados: Record<string, string> }>(CHAVE_COPIA_BKP); if (!b) return;
    for (const [k] of GUARDADOS) { if (b.dados[k]) gravarTexto(k, b.dados[k]); else apagar(k); }
    apagar(CHAVE_COPIA_BKP);
    sessionStorage.setItem('cnesGestor.avisoCopia', 'As configurações voltaram ao que eram antes da última restauração.');
    location.reload();
  });

  // ---------- dados guardados ----------
  function desenharGuardados() {
    const itens = GUARDADOS.map(([k, nome]) => { const v = lerTexto(k); return `<li><span>${esc(nome)}</span><b>${v ? kb(v.length * 2) : 'padrão'}</b></li>`; });
    $('cfGuardados').innerHTML = `<li><span>Base de extratos</span><b>${esc(ctx.baseGuardada() || 'nenhuma')}</b></li>` + itens.join('');
    const bkp = lerJson<{ salvoEm: string }>(CHAVE_COPIA_BKP);
    $('cfDesfazerCopia').classList.toggle('oculto', !bkp);
    if (bkp) $('cfDesfazerCopia').textContent = `Desfazer a última restauração (${dataCurta(bkp.salvoEm)})`;
  }
  $('cfApagarBase').addEventListener('click', () => { const b = $<HTMLButtonElement>('cfApagarBase'); b.disabled = true; b.textContent = 'Apagando…'; worker.postMessage({ tipo: 'limpar' }); });
  $('cfPadrao').addEventListener('click', () => {
    const b = $<HTMLButtonElement>('cfPadrao');
    if (Date.now() - st.confirmarPadrao > 6000) { st.confirmarPadrao = Date.now(); b.textContent = 'Clique de novo para confirmar'; setTimeout(() => { if (Date.now() - st.confirmarPadrao >= 6000) b.textContent = 'Voltar tudo ao padrão'; }, 6100); return; }
    const atual: Record<string, string> = {};
    for (const [k] of GUARDADOS) { const v = lerTexto(k); if (v) atual[k] = v; }
    gravarTexto(CHAVE_COPIA_BKP, JSON.stringify({ salvoEm: new Date().toISOString(), dados: atual }));
    for (const [k] of GUARDADOS) apagar(k);
    sessionStorage.setItem('cnesGestor.avisoCopia', 'Configurações de volta ao padrão. A base de extratos continua guardada. Para recuperar o que havia, use “Desfazer a última restauração”.');
    location.reload();
  });
  function avisoGeral(t: string) { $('cfAviso').textContent = t; $('cfAviso').classList.toggle('oculto', !t); }

  carregarRede();
  desenharLogo();
  { const a = sessionStorage.getItem('cnesGestor.avisoCopia'); if (a) { sessionStorage.removeItem('cnesGestor.avisoCopia'); avisoGeral(a); } }

  return {
    rede: () => st.rede,
    redeInfo: () => (mesmaRede(st.rede, CONFIG_PADRAO.rede) ? 'padrão' : `${st.rede.municipio} · ${st.rede.natureza.toLowerCase()} · gestão ${st.rede.gestao.toLowerCase()}${st.rede.exigeAtendeSus ? ' · atende SUS' : ''} (${st.redeInfo})`),
    /** Ao abrir a tela. */
    pedir() { desenharLogo(); desenharTabelas(); desenharGuardados(); simularRede(); pedirUso(); },
    reprocessado(ms: number) { avisoRede(`Recorte salvo. Base reprocessada em ${(ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s.`); simularRede(); },
    regrasMudaram() { desenharTabelas(); pedirUso(); },
    onMensagem(m: { tipo: string; [k: string]: unknown }): boolean {
      if (m.tipo === 'redeSimulada') { if (m.id === st.simulacao) desenharEfeito(m as never); return true; }
      if (m.tipo === 'usoTabelas') { if (m.id === st.pedidoUso) { st.uso = m.uso as never; desenharTabelas(); } return true; }
      return false;
    },
  };
}
