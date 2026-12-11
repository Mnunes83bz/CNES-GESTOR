// Entrada da versão online: login da equipe, configurações compartilhadas no servidor e, depois, a ferramenta.
// A ferramenta (main.ts) só é carregada depois do login, já com as configurações da equipe no localStorage.

/** Chaves do localStorage que são da equipe (ficam no servidor). Mesma lista de CHAVES_CONFIG no flask_app.py. */
const COMPARTILHADAS = new Set([
  'cnesGestor.regional.v1', 'cnesGestor.regras.v1', 'cnesGestor.regras.backup.v1',
  'cnesGestor.modelos.v1', 'cnesGestor.logo.v1', 'cnesGestor.rede.v1', 'cnesGestor.rede.backup.v1',
  'cnesGestor.padroes.v1', 'cnesGestor.padroes.backup.v1',
]);

declare const SERVIDOR: string;
/** Endereço do servidor da equipe (vazio = o mesmo site da tela). Definido no build pela variável CNES_SERVIDOR. */
const BASE = SERVIDOR.replace(/\/$/, '');
const CHAVE_TOKEN = 'cnesGestor.sessao';
const lerToken = () => { try { return localStorage.getItem(CHAVE_TOKEN) || ''; } catch { return ''; } };

interface Usuario { login: string; nome: string; admin: boolean; ativo: boolean; trocarSenha: boolean; criadoEm: string; ultimoAcesso: string | null }

/** Ícone do CNES Gestor nas telas de acesso (o mesmo do menu e da aba do navegador). */
const ICONE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="48" height="48" aria-hidden="true"><defs><linearGradient id="gbLogin" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a8fb0"/><stop offset="1" stop-color="#176a86"/></linearGradient></defs><rect width="64" height="64" rx="16" fill="url(#gbLogin)"/><g fill="#fff"><circle cx="19" cy="27" r="5.2" opacity=".8"/><path d="M9 46c0-6.4 4.5-10.5 10-10.5 2.6 0 5 .9 6.7 2.5-2.4 2.3-3.7 5-3.9 8z" opacity=".8"/><circle cx="45" cy="27" r="5.2" opacity=".8"/><path d="M55 46c0-6.4-4.5-10.5-10-10.5-2.6 0-5 .9-6.7 2.5 2.4 2.3 3.7 5 3.9 8z" opacity=".8"/><circle cx="32" cy="23" r="7"/><path d="M19.5 50c0-8 5.6-13.5 12.5-13.5S44.5 42 44.5 50z"/></g><circle cx="49" cy="15" r="8.5" fill="#3fb68f" stroke="#176a86" stroke-width="2.5"/><path d="M49 10.8v8.4M44.8 15h8.4" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>`;
const marcaAcesso = (sub: string) => `<div style="display:flex;align-items:center;gap:12px">${ICONE}<div><h1>CNES Gestor</h1><p class="sub" style="margin:2px 0 0">${sub}</p></div></div>`;

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

async function api<T = Record<string, unknown>>(caminho: string, metodo = 'GET', corpo?: unknown): Promise<T> {
  const r = await fetch(BASE + '/api' + caminho, {
    method: metodo, credentials: 'omit',
    headers: { 'X-CNES': '1', Authorization: `Bearer ${lerToken()}`, ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  let d: Record<string, unknown> = {};
  try { d = await r.json(); } catch { /* sem corpo */ }
  if (!r.ok) throw Object.assign(new Error(String(d.erro || `O servidor respondeu ${r.status}.`)), { status: r.status, dados: d });
  return d as T;
}

// ---------------------------------------------------------------- telas de acesso

const ESTILO = `
.acesso{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#13334c;padding:20px;z-index:50}
.acesso form{background:#fff;border-radius:16px;padding:28px;width:100%;max-width:380px;display:flex;flex-direction:column;gap:14px}
.acesso h1{font-size:22px}.acesso label{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:600;color:#4f6575}
.acesso input,.dlg-equipe input{font:inherit;font-size:15px;padding:10px;border:1px solid #c9d9d4;border-radius:8px;min-height:44px}
.acesso .erro{color:#a3261b;font-size:13px;min-height:1em;margin:0}.acesso .erro:empty{display:none}
.acesso .nota{font-size:12px;color:#4f6575;margin:0;line-height:1.5}
.conta{display:flex;flex-direction:column;gap:10px;margin-top:auto;padding:12px 10px;border-radius:12px;background:#1b4562;font-size:12px;color:#a9c3d0}
.conta+.rodape-lateral{margin-top:0}
.conta .quem{display:flex;align-items:center;gap:10px;min-width:0}.conta .quem>div{min-width:0}
.avatar{flex:none;width:36px;height:36px;border-radius:50%;background:#3fb68f;color:#0e2a3d;font-weight:800;font-size:13px;display:flex;align-items:center;justify-content:center}
.conta b{display:block;color:#fff;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.conta .acoes{display:flex;flex-wrap:wrap;gap:4px}.conta .acoes button{padding:4px 7px}
.conta button{background:transparent;border:1px solid #4d7290;color:#c9dbe4;border-radius:6px;padding:4px 8px;font-size:12px;min-height:32px}
.topo-cel-conta .avatar{width:32px;height:32px;font-size:12px}
.conta button:hover{background:#1b4562;color:#fff}
.aviso-nuvem{position:fixed;right:16px;bottom:16px;max-width:360px;background:#fff7e6;border:1px solid #f1d39a;color:#5c3b00;border-radius:10px;padding:12px 14px;font-size:13px;z-index:60;box-shadow:0 8px 24px rgba(19,51,76,.18)}
.pilha-avisos{position:fixed;right:16px;bottom:16px;display:flex;flex-direction:column;gap:8px;z-index:60;max-width:380px}
.pilha-avisos .aviso-nuvem{position:static;max-width:none}.aviso-nuvem.urgente{background:#fde7e5;border-color:#f3b4ad;color:#7a1d14}
.conta .site{display:block;text-align:left;border:0;background:none;padding:2px 0;min-height:0;color:#a9c3d0;font-size:12px;cursor:pointer}
.conta .site b{font-size:12px}.conta .site.nv-alerta,.conta .site.nv-alerta b{color:#ffd27a}.conta .site.nv-urgente,.conta .site.nv-urgente b{color:#ffb1a8}
.dlg-equipe .estado-site{border-radius:12px;padding:16px;margin:4px 0 12px;font-size:15px;background:#e3f4ec;border:1px solid #a8d8c0;color:#17603f}
.dlg-equipe .estado-site.nv-alerta{background:#fff3d6;border-color:#f1d39a;color:#5c3b00}.dlg-equipe .estado-site.nv-urgente{background:#fde7e5;border-color:#f3b4ad;color:#7a1d14}
.dlg-equipe .estado-site.nv-neutro{background:#f5f8f7;border-color:#d6e3df;color:#13334c}.dlg-equipe .estado-site small{display:block;margin-top:6px;font-size:12px;opacity:.9}
.dlg-equipe ol.passos{margin:4px 0 12px;padding-left:22px;line-height:1.7;font-size:14px}.dlg-equipe a{color:#1d6f7f}
.dlg-equipe tr.desfeita td{background:#f5f8f7}
dialog.dlg-equipe{border:0;border-radius:16px;padding:24px;width:min(1040px,96vw);max-height:92vh}
dialog.dlg-equipe::backdrop{background:rgba(19,51,76,.5)}
.dlg-equipe h2{margin:0 0 4px;color:#13334c}.dlg-equipe h3{margin:18px 0 8px;font-size:15px;color:#13334c}.dlg-equipe table{min-width:0;margin:8px 0}
.dlg-equipe .topo{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
.dlg-equipe .abas{display:flex;flex-wrap:wrap;gap:4px;border-bottom:1px solid #d6e3df;margin:16px 0 12px}
.dlg-equipe .abas button{background:none;border:0;border-bottom:3px solid transparent;padding:10px 14px;font:inherit;font-size:14px;font-weight:600;color:#4f6575;cursor:pointer;min-height:44px}
.dlg-equipe .abas button[aria-selected=true]{color:#13334c;border-bottom-color:#1d6f7f}
.dlg-equipe .abas .atualizar{margin-left:auto;font-weight:500;font-size:13px}
.dlg-equipe .linha{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end}
.dlg-equipe .filtros{gap:16px}.dlg-equipe select{font:inherit;font-size:14px;padding:8px;border:1px solid #c9d9d4;border-radius:8px;min-height:44px;background:#fff}
.dlg-equipe .linha label{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:600;color:#4f6575}
.dlg-equipe td{vertical-align:top}.dlg-equipe td small{color:#4f6575}
.dlg-equipe td button{font-size:12px;padding:4px 8px;margin:2px;border:1px solid #c9d9d4;background:#fff;border-radius:6px;min-height:30px;cursor:pointer}
.dlg-equipe td button:hover{background:#eef5f3}.dlg-equipe td button.link{border:0;background:none;color:#1d6f7f;text-decoration:underline;padding:2px}
.dlg-equipe tr.apagada td{opacity:.6}.dlg-equipe tr.erro-linha td{background:#fff5f4}
.dlg-equipe .rolar{max-height:52vh;overflow:auto}
.dlg-equipe .selo{display:inline-block;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;margin:1px 0;white-space:nowrap}
.selo.verde{background:#e3f4ec;color:#17603f}.selo.cinza{background:#eceff1;color:#4f5b62}.selo.vermelho{background:#fde7e5;color:#a3261b}
.selo.amarelo{background:#fff3d6;color:#7a5200}.selo.azul{background:#e3eefa;color:#1d4f86}
.dlg-equipe .cinza-txt{color:#7b8d99}.dlg-equipe .vazio{padding:24px;text-align:center;color:#4f6575;background:#f5f8f7;border-radius:10px}
.dlg-equipe .dlg-erro{color:#a3261b;margin:4px 0;min-height:0}.dlg-equipe .dlg-erro:empty{display:none}
.dlg-equipe .senha{background:#e8f4f1;border:1px solid #a9c9be;border-radius:10px;padding:12px;margin:8px 0;font-size:14px}
.dlg-equipe .senha code{font-size:16px;font-weight:700;user-select:all}
`;

function telaAcesso(html: string): HTMLFormElement {
  document.querySelector('.acesso')?.remove();
  const div = document.createElement('div');
  div.className = 'acesso';
  div.innerHTML = `<form novalidate>${html}<p class="erro" role="alert"></p></form>`;
  document.body.append(div);
  const f = div.querySelector('form')!;
  (f.querySelector('input') as HTMLInputElement | null)?.focus();
  return f;
}

function pedirLogin(): Promise<Usuario> {
  return new Promise((ok) => {
    const f = telaAcesso(`
      ${marcaAcesso('GTIR · FMS Niterói · acesso da equipe')}
      <label>Usuário<input name="login" autocomplete="username" autocapitalize="none" required></label>
      <label>Senha<input name="senha" type="password" autocomplete="current-password" required></label>
      <button class="btn" type="submit">Entrar</button>
      <p class="nota">Os extratos têm nomes e CNS de profissionais. Use só em computador de trabalho e saia ao terminar. Esqueceu a senha? Peça ao administrador uma senha provisória.</p>`);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const b = f.querySelector('button')!; b.disabled = true;
      const fd = new FormData(f);
      try {
        const { usuario, token } = await api<{ usuario: Usuario; token: string }>('/entrar', 'POST', { login: fd.get('login'), senha: fd.get('senha') });
        setOriginal.call(localStorage, CHAVE_TOKEN, token);
        ok(usuario);
      } catch (err) { f.querySelector('.erro')!.textContent = (err as Error).message; b.disabled = false; }
    });
  });
}

function pedirNovaSenha(obrigatoria: boolean): Promise<void> {
  return new Promise((ok) => {
    const f = telaAcesso(`
      <div><h1>${obrigatoria ? 'Crie sua senha' : 'Trocar senha'}</h1><p class="sub">${obrigatoria ? 'Você entrou com uma senha provisória. Escolha a sua para continuar.' : 'Ao trocar, as outras sessões abertas com seu usuário são encerradas.'}</p></div>
      <label>Senha ${obrigatoria ? 'provisória' : 'atual'}<input name="atual" type="password" autocomplete="current-password" required></label>
      <label>Nova senha<input name="nova" type="password" autocomplete="new-password" required></label>
      <label>Repita a nova senha<input name="repita" type="password" autocomplete="new-password" required></label>
      <p class="nota">Pelo menos 10 caracteres, com letras maiúsculas, minúsculas e um número.</p>
      <div style="display:flex;gap:8px"><button class="btn" type="submit">Salvar senha</button>${obrigatoria ? '' : '<button class="btn fantasma" type="button" data-cancelar>Cancelar</button>'}</div>`);
    f.querySelector('[data-cancelar]')?.addEventListener('click', () => { f.parentElement!.remove(); ok(); });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(f), erro = f.querySelector('.erro')!;
      if (fd.get('nova') !== fd.get('repita')) { erro.textContent = 'As duas senhas novas não conferem.'; return; }
      try {
        const { token } = await api<{ token: string }>('/senha', 'POST', { atual: fd.get('atual'), nova: fd.get('nova') });
        setOriginal.call(localStorage, CHAVE_TOKEN, token);
        (globalThis as { __cnesCredencial?: { token: string } }).__cnesCredencial!.token = token;
        f.parentElement!.remove(); ok();
      }
      catch (err) { erro.textContent = (err as Error).message; }
    });
  });
}

// ---------------------------------------------------------------- configurações compartilhadas

function avisar(texto: string) {
  let a = document.querySelector<HTMLDivElement>('body > .aviso-nuvem');
  if (!a) { a = document.createElement('div'); a.className = 'aviso-nuvem'; a.setAttribute('role', 'status'); document.body.append(a); }
  a.textContent = texto;
  clearTimeout(Number(a.dataset.t));
  a.dataset.t = String(setTimeout(() => a!.remove(), 8000));
}

const setOriginal = Storage.prototype.setItem, removeOriginal = Storage.prototype.removeItem;

async function trazerConfig() {
  const { config } = await api<{ config: Record<string, { valor: string }> }>('/config');
  for (const k of COMPARTILHADAS) {
    if (config[k]) setOriginal.call(localStorage, k, config[k].valor);
    else removeOriginal.call(localStorage, k);
  }
}

/** Toda gravação de uma chave da equipe no localStorage também vai para o servidor. */
function espelharConfig() {
  const pendentes = new Map<string, string | null>();
  let timer = 0;
  const enviar = async () => {
    const lote = [...pendentes]; pendentes.clear();
    for (const [k, v] of lote) {
      try { await api(`/config/${encodeURIComponent(k)}`, 'PUT', { valor: v }); }
      catch (err) {
        if ((err as { status?: number }).status === 401) { avisar('Sua sessão expirou. Recarregue a página e entre de novo; a última alteração não foi salva no servidor.'); continue; }
        avisar(`A alteração não chegou ao servidor (${(err as Error).message}). Ela vale só neste navegador até você recarregar a página.`); }
    }
  };
  const marcar = (k: string, v: string | null) => { pendentes.set(k, v); clearTimeout(timer); timer = window.setTimeout(enviar, 400); };
  Storage.prototype.setItem = function (k: string, v: string) {
    setOriginal.call(this, k, v);
    if (this === localStorage && COMPARTILHADAS.has(k)) marcar(k, String(v));
  };
  Storage.prototype.removeItem = function (k: string) {
    removeOriginal.call(this, k);
    if (this === localStorage && COMPARTILHADAS.has(k)) marcar(k, null);
  };
}

// ---------------------------------------------------------------- conta e equipe

async function sair() {
  try { await api('/sair', 'POST'); } catch { /* sai do mesmo jeito */ }
  for (const k of COMPARTILHADAS) removeOriginal.call(localStorage, k);
  removeOriginal.call(localStorage, CHAVE_TOKEN);
  // apaga a cópia local da base: em computador compartilhado, nada fica para trás
  await new Promise<void>((ok) => { const r = indexedDB.deleteDatabase('cnesGestor'); r.onsuccess = r.onerror = r.onblocked = () => ok(); });
  location.reload();
}

function montarConta(u: Usuario) {
  const rodape = document.querySelector('.rodape-lateral');
  const div = document.createElement('div');
  div.className = 'conta';
  // Só administradores importam e excluem bases (o servidor confere de novo): a tela esconde os botões dos demais.
  document.body.classList.toggle('admin', u.admin);
  const iniciais = u.nome.trim().split(/\s+/).filter(Boolean).map((p) => p[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase() || '?';
  div.innerHTML = `<div class="quem"><span class="avatar" aria-hidden="true">${esc(iniciais)}</span><div><span>Conectado como</span><b>${esc(u.nome)}</b></div></div>${u.admin ? '<button type="button" class="site" data-site hidden></button>' : ''}<div class="acoes">
    ${u.admin ? '<button type="button" data-equipe>Equipe</button>' : ''}
    <button type="button" data-senha>Trocar senha</button><button type="button" data-sair>Sair</button></div>`;
  rodape ? rodape.before(div) : document.querySelector('.lateral')?.append(div);
  // No celular, o avatar da barra fina abre o menu, onde ficam a conta, Trocar senha e Sair.
  const topo = document.getElementById('topoConta');
  if (topo) {
    topo.innerHTML = `<button type="button" aria-label="Conta de ${esc(u.nome)}: abrir o menu"><span class="avatar" aria-hidden="true">${esc(iniciais)}</span></button>`;
    topo.querySelector('button')!.addEventListener('click', () => document.getElementById('btnMenu')?.click());
  }
  div.querySelector('[data-sair]')!.addEventListener('click', sair);
  div.querySelector('[data-senha]')!.addEventListener('click', () => void pedirNovaSenha(false));
  div.querySelector('[data-equipe]')?.addEventListener('click', () => void abrirEquipe(u));
  div.querySelector('[data-site]')?.addEventListener('click', () => void abrirEquipe(u, 'site'));
  if (u.admin) { void avisarRenovacao(u); void lembrarCopia(u); }
}

// ---------------------------------------------------------------- renovação do site

interface Renovacao { expira: string | null; dias: number | null; fonte: 'pythonanywhere' | 'informada' | null; api: string; renovadoEm: string | null; renovadoPor: string | null; avisarDias: number; painel: string }
const dataDia = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR');
/** Cor do aviso: urgente a 3 dias do fim (ou já vencido), alerta dentro do prazo de aviso, neutro quando a data é desconhecida. */
const nivelRenovacao = (r: Renovacao) => r.dias === null ? 'nv-neutro' : r.dias <= 3 ? 'nv-urgente' : r.dias <= r.avisarDias ? 'nv-alerta' : '';
const faltam = (dias: number) => dias < 0 ? `venceu há ${-dias} dia${dias === -1 ? '' : 's'}` : dias === 0 ? 'vence hoje' : `falta${dias === 1 ? '' : 'm'} ${dias} dia${dias === 1 ? '' : 's'}`;

/** Linha "Site no ar até…" na barra lateral do administrador. */
function mostrarRenovacao(r: Renovacao) {
  const b = document.querySelector<HTMLButtonElement>('.conta [data-site]');
  if (!b) return;
  b.hidden = false;
  b.className = `site ${nivelRenovacao(r)}`.trim();
  b.innerHTML = r.expira ? `Site no ar até <b>${dataDia(r.expira)}</b> · ${faltam(r.dias!)}` : 'Site no ar até: <b>informe a renovação</b>';
  b.title = 'Ver como renovar o site no PythonAnywhere';
}

/** Avisa o administrador, ao entrar, quando o site está perto de sair do ar (ou a data é desconhecida). */
async function avisarRenovacao(u: Usuario) {
  let r: Renovacao;
  try { r = await api<Renovacao>('/renovacao'); } catch { return; }
  mostrarRenovacao(r);
  if (r.dias !== null && r.dias > r.avisarDias) return;
  const texto = r.dias === null
    ? 'Para avisar antes de o site sair do ar, a ferramenta precisa saber quando ele foi renovado no PythonAnywhere pela última vez.'
    : `<b>O site sai do ar ${r.dias <= 0 ? (r.dias === 0 ? 'hoje' : 'a qualquer momento: a data já passou') : `em ${r.dias} dia${r.dias === 1 ? '' : 's'}`}</b> (${dataDia(r.expira!)}) se ninguém renovar no PythonAnywhere. Leva um clique: aba Web → “Run until 1 month from today”.`;
  const a = avisoFixo(`${texto}<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px"><button class="btn" type="button" data-como>Como renovar</button>
    <button class="btn fantasma" type="button" data-renovei>Renovei hoje</button><button class="btn fantasma" type="button" data-depois>Depois</button></div>`, nivelRenovacao(r) === 'nv-urgente' ? 'urgente' : '');
  a.querySelector('[data-como]')!.addEventListener('click', () => { a.remove(); void abrirEquipe(u, 'site'); });
  a.querySelector('[data-depois]')!.addEventListener('click', () => a.remove());
  a.querySelector('[data-renovei]')!.addEventListener('click', async () => {
    try { mostrarRenovacao(await api<Renovacao>('/renovacao', 'POST', {})); a.remove(); }
    catch (err) { avisar((err as Error).message); }
  });
}

/** Aviso que fica no canto até a pessoa responder. Vários ficam empilhados. */
function avisoFixo(html: string, classe = ''): HTMLDivElement {
  let pilha = document.querySelector<HTMLDivElement>('.pilha-avisos');
  if (!pilha) { pilha = document.createElement('div'); pilha.className = 'pilha-avisos'; document.body.append(pilha); }
  const a = document.createElement('div');
  a.className = `aviso-nuvem ${classe}`.trim(); a.setAttribute('role', 'status');
  a.innerHTML = html;
  pilha.append(a);
  return a;
}

/** Lembra o administrador de baixar uma cópia de segurança para o computador, se faz tempo. */
async function lembrarCopia(u: Usuario) {
  let ultima: string | null;
  try { ({ ultimaBaixada: ultima } = await api<Copias>('/copias')); } catch { return; }
  const dias = diasDesde(ultima);
  if (dias < LEMBRAR_DIAS) return;
  const a = avisoFixo(`${ultima ? `Faz ${dias} dias que ninguém baixa uma cópia de segurança para o computador.` : 'Ninguém baixou ainda uma cópia de segurança para o computador.'}
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" type="button" data-ver>Ver cópias</button><button class="btn fantasma" type="button" data-depois>Depois</button></div>`);
  a.querySelector('[data-ver]')!.addEventListener('click', () => { a.remove(); void abrirEquipe(u, 'copias'); });
  a.querySelector('[data-depois]')!.addEventListener('click', () => a.remove());
}

interface Pessoa extends Usuario { ultimoIp: string | null; conectado: number; bloqueado: boolean }
interface Sessao { id: string; login: string; nome: string; ip: string | null; desde: string | null; visto: string | null; expira: string; esta: boolean }
interface Bloqueio { chave: string; login: string | null; ip: string; tentativas: number; maximo: number; bloqueado: boolean; ultima: string; liberaEm: string }
interface Registro { quando: string; login: string | null; acao: string; detalhe: string | null; ip: string | null }

interface Copia { nome: string; quando: string; tamanho: number }
interface Copias { copias: Copia[]; ultimaBaixada: string | null; dias: number; semanas: number; meses: number }

interface Alteracao { id: number; quando: string; login: string | null; chave: string; oque: string; resumo: string; desfaz: number | null; depois: number; atual: boolean }

type Aba = 'pessoas' | 'conectados' | 'acessos' | 'alteracoes' | 'bloqueios' | 'copias' | 'site';
const ABAS: [Aba, string][] = [['pessoas', 'Pessoas'], ['conectados', 'Conectados agora'], ['acessos', 'Histórico de acessos'], ['alteracoes', 'Alterações'], ['bloqueios', 'Bloqueios'], ['copias', 'Cópias de segurança'], ['site', 'Site no ar']];
/** Depois de quantos dias sem baixar uma cópia para o computador a ferramenta lembra o administrador. */
const LEMBRAR_DIAS = 7;
const diasDesde = (s: string | null) => s ? Math.floor((Date.now() - new Date(s).getTime()) / 86400000) : Infinity;

/** Baixa um arquivo do servidor (com o token) e entrega como download do navegador. */
async function baixarArquivo(caminho: string, nome: string) {
  const r = await fetch(BASE + '/api' + caminho, { credentials: 'omit', headers: { Authorization: `Bearer ${lerToken()}` } });
  if (!r.ok) throw new Error(r.status === 404 ? 'Essa cópia não existe mais no servidor. Clique em Atualizar.' : `O servidor respondeu ${r.status}.`);
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a'); a.href = url; a.download = nome; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Como cada linha do registro aparece no histórico. d = detalhe (em geral, o usuário afetado). */
const ROTULOS: Record<string, (d: string) => string> = {
  'entrou': () => 'Entrou', 'saiu': () => 'Saiu', 'login recusado': () => 'Senha errada', 'trocou a senha': () => 'Trocou a própria senha',
  'criou usuário': (d) => `Cadastrou ${d}`, 'novaSenha': (d) => `Redefiniu a senha de ${d}`, 'desativar': (d) => `Desativou ${d}`,
  'ativar': (d) => `Reativou ${d}`, 'tornarAdmin': (d) => `Tornou ${d} administrador`, 'tirarAdmin': (d) => `Tirou ${d} de administrador`,
  'encerrarSessoes': (d) => `Desconectou ${d}`, 'encerrou sessão': (d) => `Encerrou uma sessão de ${d}`, 'desbloqueou': (d) => `Desbloqueou ${d}`,
  'alterou configuração': () => 'Alterou uma configuração', 'enviou extrato': (d) => `Enviou extrato ${d}`,
  'baixou extrato': (d) => `Baixou extrato ${d}`, 'fez cópia de segurança': () => 'Fez uma cópia de segurança',
  'baixou cópia de segurança': () => 'Baixou uma cópia de segurança', 'restaurou cópia de segurança': (d) => `Restaurou a cópia ${d}`, 'apagou extrato': (d) => `Apagou extrato ${d}`, 'apagou toda a base': () => 'Apagou toda a base',
  'desfez alteração': (d) => `Desfez uma alteração (${d})`, 'renovou o site': (d) => `Informou que renovou o site em ${d.split('-').reverse().join('/')}`,
};
const TIPOS: Record<string, (a: string) => boolean> = {
  todos: () => true, entradas: (a) => a === 'entrou' || a === 'saiu', erros: (a) => a === 'login recusado',
  admin: (a) => !['entrou', 'saiu', 'login recusado', 'trocou a senha', 'baixou extrato', 'enviou extrato', 'alterou configuração'].includes(a),
};
/** Perguntas antes das ações que tiram alguém do sistema. */
const CONFIRMAR: Record<string, (nome: string) => string> = {
  novaSenha: (n) => `Redefinir a senha de ${n}? A senha atual deixa de valer, a pessoa é desconectada e vai precisar da senha provisória que aparecerá aqui.`,
  desativar: (n) => `Desativar ${n}? A pessoa é desconectada e não consegue mais entrar até ser reativada.`,
  encerrarSessoes: (n) => `Desconectar ${n} agora? Ela pode entrar de novo com a própria senha.`,
  tirarAdmin: (n) => `Tirar ${n} de administrador? Ela deixa de ver a janela Equipe e de apagar a base.`,
};

async function abrirEquipe(eu: Usuario, abaInicial: Aba = 'pessoas') {
  let dlg = document.querySelector<HTMLDialogElement>('dialog.dlg-equipe');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.className = 'dlg-equipe'; document.body.append(dlg); }
  const d = dlg;
  let aba: Aba = abaInicial, aviso = '', filtroLogin = '', filtroTipo = 'todos', filtroChave = '';
  const data = (s: string | null) => s ? new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca';
  const hora = (s: string) => new Date(s).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const selo = (txt: string, cor: string) => `<span class="selo ${cor}">${txt}</span>`;
  const botao = (acao: string, login: string, txt: string, extra = '') => `<button type="button" data-acao="${acao}" data-login="${esc(login)}"${extra}>${txt}</button>`;

  const conteudoPessoas = async () => {
    const [{ usuarios: us }, extr] = await Promise.all([api<{ usuarios: Pessoa[] }>('/usuarios'), api<{ totalBytes: number; limiteBytes: number }>('/extratos')]);
    const mb = (b: number) => (b / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
    return `<p class="sub">${us.filter((u) => u.ativo).length} pessoas ativas. Base no servidor: ${mb(extr.totalBytes)} de ${mb(extr.limiteBytes)} MB.</p>
      <div class="tabela-caixa"><table><thead><tr><th>Pessoa</th><th>Perfil</th><th>Situação</th><th>Último acesso</th><th>Ações</th></tr></thead><tbody>
      ${us.map((u) => {
        const eu_ = u.login === eu.login;
        const selos = [
          u.ativo ? selo('Ativo', 'verde') : selo('Desativado', 'cinza'),
          u.bloqueado ? selo('Bloqueado', 'vermelho') : '',
          u.ativo && u.trocarSenha ? selo('Senha provisória', 'amarelo') : '',
          u.conectado ? selo(u.conectado > 1 ? `Conectado (${u.conectado})` : 'Conectado agora', 'azul') : '',
        ].join(' ');
        const acoes = eu_ ? '<small class="cinza-txt">você</small>' : [
          u.ativo ? botao('novaSenha', u.login, 'Redefinir senha') : '',
          u.conectado ? botao('encerrarSessoes', u.login, 'Desconectar') : '',
          u.bloqueado ? `<button type="button" data-ir="bloqueios">Ver bloqueio</button>` : '',
          botao(u.ativo ? 'desativar' : 'ativar', u.login, u.ativo ? 'Desativar' : 'Reativar'),
          botao(u.admin ? 'tirarAdmin' : 'tornarAdmin', u.login, u.admin ? 'Tirar admin' : 'Tornar admin'),
        ].join('');
        return `<tr${u.ativo ? '' : ' class="apagada"'}><td><b>${esc(u.nome)}</b><br><small>${esc(u.login)}</small></td>
          <td>${u.admin ? 'Administrador' : 'Equipe'}</td><td>${selos}</td>
          <td>${data(u.ultimoAcesso)}${u.ultimoIp ? `<br><small>IP ${esc(u.ultimoIp)}</small>` : ''}</td>
          <td class="acoes-linha">${acoes}${eu_ ? '' : `<br><button type="button" class="link" data-ir="acessos" data-login="${esc(u.login)}">Ver acessos</button>`}</td></tr>`;
      }).join('')}
      </tbody></table></div>
      <h3>Cadastrar pessoa</h3>
      <form class="linha" data-novo><label>Nome<input name="nome" required maxlength="80"></label><label>Usuário<input name="login" required pattern="[a-z0-9._\\-]{3,40}" placeholder="ex.: maria.silva" autocapitalize="none"></label>
      <label style="flex-direction:row;align-items:center;gap:6px;min-height:44px"><input type="checkbox" name="admin" style="min-height:0"> Administrador</label><button class="btn" type="submit">Adicionar</button></form>`;
  };

  const conteudoConectados = async () => {
    const { sessoes } = await api<{ sessoes: Sessao[] }>('/sessoes');
    if (!sessoes.length) return '<p class="vazio">Ninguém conectado agora.</p>';
    return `<p class="sub">Cada linha é um navegador com o sistema aberto. A sessão dura até 12 horas; “Encerrar” desconecta só aquele navegador.</p>
      <div class="tabela-caixa"><table><thead><tr><th>Pessoa</th><th>IP</th><th>Entrou em</th><th>Último movimento</th><th>Sessão vale até</th><th></th></tr></thead><tbody>
      ${sessoes.map((s) => `<tr><td><b>${esc(s.nome)}</b><br><small>${esc(s.login)}</small></td><td>${esc(s.ip || 'não registrado')}</td>
        <td>${data(s.desde)}</td><td>${data(s.visto)}</td><td>${data(s.expira)}</td>
        <td>${s.esta ? '<small class="cinza-txt">este navegador</small>' : `<button type="button" data-sessao="${esc(s.id)}" data-nome="${esc(s.nome)}">Encerrar</button>`}</td></tr>`).join('')}
      </tbody></table></div>`;
  };

  const conteudoAcessos = async () => {
    const [{ usuarios: us }, { registro }] = await Promise.all([
      api<{ usuarios: Pessoa[] }>('/usuarios'),
      api<{ registro: Registro[] }>(`/registro${filtroLogin ? `?login=${encodeURIComponent(filtroLogin)}` : ''}`),
    ]);
    const linhas = registro.filter((r) => TIPOS[filtroTipo]!(r.acao));
    const ipDe = (r: Registro) => r.ip || (r.acao === 'entrou' || r.acao === 'login recusado' ? r.detalhe : '') || '';
    const det = (r: Registro) => (r.acao === 'entrou' || r.acao === 'login recusado') ? '' : (r.detalhe || '');
    return `<div class="linha filtros">
        <label>Pessoa<select data-filtro="login"><option value="">Todas</option>${us.map((u) => `<option value="${esc(u.login)}"${u.login === filtroLogin ? ' selected' : ''}>${esc(u.nome)}</option>`).join('')}</select></label>
        <label>O que aconteceu<select data-filtro="tipo">${[['todos', 'Tudo'], ['entradas', 'Entradas e saídas'], ['erros', 'Senhas erradas'], ['admin', 'Ações de administrador']].map(([v, t]) => `<option value="${v}"${v === filtroTipo ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <p class="sub" style="margin:0 0 10px">${linhas.length} registro${linhas.length === 1 ? '' : 's'}. O servidor guarda os últimos 180 dias.</p></div>
      ${linhas.length ? `<div class="tabela-caixa rolar"><table><thead><tr><th>Data e hora</th><th>Usuário</th><th>O que aconteceu</th><th>IP</th></tr></thead><tbody>
      ${linhas.map((r) => `<tr${r.acao === 'login recusado' ? ' class="erro-linha"' : ''}><td>${data(r.quando)}</td><td>${esc(r.login || '')}</td>
        <td>${esc((ROTULOS[r.acao] || ((x: string) => `${r.acao} ${x}`))(det(r)).trim())}</td><td>${esc(ipDe(r))}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="vazio">Nada encontrado com esses filtros.</p>'}`;
  };

  const conteudoBloqueios = async () => {
    const { bloqueios: todos, maximo, maximoIp, janelaMinutos } = await api<{ bloqueios: Bloqueio[]; maximo: number; maximoIp: number; janelaMinutos: number }>('/bloqueios');
    // A contagem por IP (qualquer usuário) só aparece quando passa do limite de um usuário: antes disso ela repete a linha da pessoa.
    const bloqueios = todos.filter((b) => b.login || b.bloqueado || b.tentativas > maximo);
    return `<p class="sub">Depois de ${maximo} senhas erradas do mesmo usuário no mesmo IP (ou ${maximoIp} de um mesmo IP, com qualquer usuário), o acesso fica travado e libera sozinho em ${janelaMinutos} minutos. Aqui você libera na hora. Se a pessoa esqueceu a senha, use “Redefinir senha” na aba Pessoas: isso também desbloqueia.</p>
      ${bloqueios.length ? `<div class="tabela-caixa"><table><thead><tr><th>Usuário</th><th>IP</th><th>Senhas erradas</th><th>Situação</th><th></th></tr></thead><tbody>
      ${bloqueios.map((b) => `<tr><td>${b.login ? esc(b.login) : '<i>qualquer usuário</i>'}</td><td>${esc(b.ip)}</td><td>${b.tentativas} de ${b.maximo}<br><small>última às ${hora(b.ultima)}</small></td>
        <td>${b.bloqueado ? `${selo('Bloqueado', 'vermelho')}<br><small>libera sozinho às ${hora(b.liberaEm)}</small>` : selo('Em observação', 'amarelo')}</td>
        <td><button type="button" data-desbloquear="${esc(b.chave)}">${b.bloqueado ? 'Desbloquear' : 'Zerar contagem'}</button></td></tr>`).join('')}
      </tbody></table></div>` : `<p class="vazio">Nenhum bloqueio agora. Ninguém errou a senha nos últimos ${janelaMinutos} minutos.</p>`}`;
  };

  const conteudoCopias = async () => {
    const { copias, ultimaBaixada, dias, semanas, meses } = await api<Copias>('/copias');
    const kb = (b: number) => b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
    const atraso = diasDesde(ultimaBaixada);
    const dia = (s: string) => new Date(s).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
    return `<p class="sub">Todo dia, no primeiro acesso, o servidor guarda sozinho uma cópia dos usuários, das configurações, das regras do Diagnóstico e da lista de competências. Os extratos não entram: eles podem ser baixados de novo do CNES. Ficam as cópias dos últimos ${dias} dias, uma por semana das últimas ${semanas} semanas e uma por mês dos últimos ${meses} meses.</p>
      <div class="${atraso >= LEMBRAR_DIAS ? 'senha" style="background:#fff3d6;border-color:#f1d39a' : 'senha'}">
        ${ultimaBaixada ? `Última cópia baixada para um computador: <b>${data(ultimaBaixada)}</b>${atraso >= LEMBRAR_DIAS ? `, há ${atraso} dias` : ''}.` : '<b>Ninguém baixou uma cópia para o computador ainda.</b>'}
        <br><small>As cópias da lista abaixo ficam no próprio servidor. Baixe a mais recente pelo menos uma vez por semana e guarde numa pasta do seu computador, para o caso de a conta do PythonAnywhere ter algum problema.</small></div>
      <div class="linha" style="margin:8px 0"><button class="btn" type="button" data-copia-agora>Fazer uma cópia agora</button></div>
      ${copias.length ? `<div class="tabela-caixa rolar"><table><thead><tr><th>Cópia de</th><th>Tamanho</th><th></th></tr></thead><tbody>
      ${copias.map((c, i) => `<tr><td>${/-\d{4,6}\.sqlite3/.test(c.nome) ? data(c.quando) : dia(c.quando)}${i === 0 ? ` ${selo('Mais recente', 'verde')}` : ''}</td><td>${kb(c.tamanho)}</td>
        <td><button type="button" data-baixar-copia="${esc(c.nome)}">Baixar</button></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="vazio">Nenhuma cópia ainda.</p>'}
      <p class="sub">Para voltar a uma cópia, veja “Restaurar uma cópia de segurança” no guia do servidor (servidor/LEIAME.md).</p>`;
  };

  const conteudoAlteracoes = async () => {
    const { alteracoes, dias } = await api<{ alteracoes: Alteracao[]; dias: number }>('/alteracoes');
    const tipos = [...new Map(alteracoes.map((a) => [a.chave, a.oque])).entries()];
    const linhas = alteracoes.filter((a) => !filtroChave || a.chave === filtroChave);
    const porId = new Map(alteracoes.map((a) => [a.id, a]));
    const mudanca = (a: Alteracao) => {
      if (!a.desfaz) return esc(a.resumo);
      const alvo = porId.get(a.desfaz);
      return `<b>Desfez</b> a alteração de ${alvo ? `${esc(alvo.login || '')} em ${data(alvo.quando)}` : 'uma data que já saiu do histórico'}<br><small>${esc(a.resumo)}</small>`;
    };
    return `<p class="sub">Cada mudança nas regras da GTIR, na Regional_TAB, no recorte da rede, nos modelos de relatório e no logotipo fica guardada aqui por ${dias} dias, com quem fez e quando. “Desfazer” volta aquela configuração para como estava antes da mudança, e o próprio desfazer também entra na lista.</p>
      <div class="linha filtros"><label>O que mudou<select data-filtro="chave"><option value="">Tudo</option>${tipos.map(([k, t]) => `<option value="${esc(k)}"${k === filtroChave ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <p class="sub" style="margin:0 0 10px">${linhas.length} alteraç${linhas.length === 1 ? 'ão' : 'ões'}.</p></div>
      ${linhas.length ? `<div class="tabela-caixa rolar"><table><thead><tr><th>Data e hora</th><th>Quem</th><th>O que</th><th>Mudança</th><th></th></tr></thead><tbody>
      ${linhas.map((a) => `<tr${a.desfaz ? ' class="desfeita"' : ''}><td>${data(a.quando)}</td><td>${esc(a.login || '')}</td><td>${esc(a.oque)}${a.atual ? `<br>${selo('Valendo agora', 'verde')}` : ''}</td>
        <td style="min-width:280px">${mudanca(a)}</td>
        <td><button type="button" data-desfazer="${a.id}" data-depois="${a.depois}" data-oque="${esc(a.oque)}">Desfazer</button></td></tr>`).join('')}
      </tbody></table></div>` : `<p class="vazio">${alteracoes.length ? 'Nada com esse filtro.' : 'Nenhuma alteração registrada ainda. As próximas mudanças nas regras e tabelas aparecem aqui.'}</p>`}`;
  };

  const conteudoSite = async () => {
    const r = await api<Renovacao>('/renovacao');
    mostrarRenovacao(r);
    const nivel = nivelRenovacao(r);
    const hoje = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
    const origem = r.fonte === 'pythonanywhere' ? 'Data lida agora do próprio PythonAnywhere.'
      : r.fonte === 'informada' ? `Calculada pela última renovação informada aqui (${dataDia(r.renovadoEm!)}${r.renovadoPor ? `, por ${esc(r.renovadoPor)}` : ''}): um mês depois.`
      : '';
    return `<div class="estado-site ${nivel}">${r.expira
      ? `O site fica no ar até <b>${dataDia(r.expira)}</b>: ${faltam(r.dias!)}.<small>${origem}</small>`
      : '<b>Ainda não sei quando o site sai do ar.</b><small>Renove agora no PythonAnywhere e clique em “Renovei hoje”, ou informe abaixo a data da última renovação.</small>'}</div>
      <h3>Como renovar (uma vez por mês)</h3>
      <ol class="passos"><li>Abra o <a href="${esc(r.painel)}" target="_blank" rel="noopener noreferrer">painel do PythonAnywhere, aba Web</a> e entre com a conta do site.</li>
      <li>Clique no botão <b>Run until 1 month from today</b>. O PythonAnywhere também manda um e-mail perto do fim do prazo.</li>
      <li>Volte aqui e clique em <b>Renovei hoje</b>${r.fonte === 'pythonanywhere' ? ' (ou espere: a data é conferida no PythonAnywhere a cada hora)' : ''}.</li></ol>
      <div class="linha"><button class="btn" type="button" data-renovei-hoje>Renovei hoje</button>
      <form class="linha" data-renovei-em style="margin-left:12px"><label>Renovei em outro dia<input type="date" name="data" max="${hoje}" required></label><button class="btn fantasma" type="submit">Salvar data</button></form></div>
      ${r.fonte !== 'pythonanywhere' ? `<h3>Para a data vir sozinha</h3><p class="sub">No PythonAnywhere, abra <b>Account → API token</b> e clique em <b>Create a new API token</b>. Depois, na aba Web, clique em <b>Reload</b>. A partir daí o servidor lê a data certa de expiração sem ninguém precisar informar.${r.api !== 'sem token' ? ` (Situação da consulta: ${esc(r.api)}.)` : ''}</p>` : ''}
      <p class="sub">A partir de ${r.avisarDias} dias do fim, quem é administrador vê um aviso ao entrar.</p>`;
  };

  const desenhar = async () => {
    let corpo = '';
    try { corpo = await { pessoas: conteudoPessoas, conectados: conteudoConectados, acessos: conteudoAcessos, alteracoes: conteudoAlteracoes, bloqueios: conteudoBloqueios, copias: conteudoCopias, site: conteudoSite }[aba](); }
    catch (err) { corpo = `<p class="dlg-erro">${esc((err as Error).message)}</p>`; }
    d.innerHTML = `
      <div class="topo"><div><h2>Equipe e acessos</h2><p class="sub" style="margin:0">Quem entra no CNES Gestor, de onde e quando.</p></div>
      <button class="btn fantasma" type="button" data-fechar>Fechar</button></div>
      <div class="abas" role="tablist">${ABAS.map(([k, t]) => `<button type="button" role="tab" aria-selected="${k === aba}" data-aba="${k}">${t}</button>`).join('')}
      <button type="button" class="atualizar" data-atualizar title="Atualizar">Atualizar</button></div>
      ${aviso}<p class="dlg-erro" role="alert"></p>
      <div class="painel">${corpo}</div>`;
    const erro = d.querySelector('.dlg-erro')!;
    const falhou = (err: unknown) => { erro.textContent = (err as Error).message; };
    d.querySelector('[data-fechar]')!.addEventListener('click', () => d.close());
    d.querySelector('[data-atualizar]')!.addEventListener('click', () => { aviso = ''; void desenhar(); });
    d.querySelectorAll<HTMLButtonElement>('[data-aba]').forEach((b) => b.addEventListener('click', () => { aba = b.dataset.aba as Aba; aviso = ''; void desenhar(); }));
    d.querySelectorAll<HTMLButtonElement>('[data-ir]').forEach((b) => b.addEventListener('click', () => {
      aba = b.dataset.ir as Aba; aviso = '';
      if (aba === 'acessos') { filtroLogin = b.dataset.login || ''; filtroTipo = 'todos'; }
      void desenhar();
    }));
    d.querySelectorAll<HTMLButtonElement>('[data-acao]').forEach((b) => b.addEventListener('click', async () => {
      const login = b.dataset.login!, acao = b.dataset.acao!;
      const nome = b.closest('tr')?.querySelector('b')?.textContent || login;
      if (CONFIRMAR[acao] && !confirm(CONFIRMAR[acao]!(nome))) return;
      try {
        const r = await api<{ senhaProvisoria?: string }>(`/usuarios/${encodeURIComponent(login)}`, 'POST', { acao });
        aviso = r.senhaProvisoria ? caixaSenha(login, r.senhaProvisoria) : '';
        await desenhar();
      } catch (err) { falhou(err); }
    }));
    d.querySelectorAll<HTMLButtonElement>('[data-sessao]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm(`Encerrar esta sessão de ${b.dataset.nome}? Aquele navegador volta para a tela de login.`)) return;
      try { await api(`/sessoes/${b.dataset.sessao}/encerrar`, 'POST'); await desenhar(); } catch (err) { falhou(err); }
    }));
    d.querySelectorAll<HTMLButtonElement>('[data-desbloquear]').forEach((b) => b.addEventListener('click', async () => {
      try { await api('/bloqueios/desbloquear', 'POST', { chave: b.dataset.desbloquear }); await desenhar(); } catch (err) { falhou(err); }
    }));
    d.querySelector<HTMLButtonElement>('[data-copia-agora]')?.addEventListener('click', async (e) => {
      const b = e.currentTarget as HTMLButtonElement; b.disabled = true;
      try { await api('/copias', 'POST'); await desenhar(); } catch (err) { b.disabled = false; falhou(err); }
    });
    d.querySelectorAll<HTMLButtonElement>('[data-baixar-copia]').forEach((b) => b.addEventListener('click', async () => {
      const nome = b.dataset.baixarCopia!;
      b.disabled = true;
      try { await baixarArquivo(`/copias/${encodeURIComponent(nome)}`, `cnes-gestor-${nome}`); await desenhar(); }
      catch (err) { b.disabled = false; falhou(err); }
    }));
    d.querySelectorAll<HTMLSelectElement>('[data-filtro]').forEach((s) => s.addEventListener('change', () => {
      if (s.dataset.filtro === 'login') filtroLogin = s.value; else if (s.dataset.filtro === 'chave') filtroChave = s.value; else filtroTipo = s.value;
      void desenhar();
    }));
    d.querySelectorAll<HTMLButtonElement>('[data-desfazer]').forEach((b) => b.addEventListener('click', async () => {
      const n = Number(b.dataset.depois);
      const msg = `Voltar ${b.dataset.oque} para como estava antes desta alteração?`
        + (n ? `\n\nAtenção: depois dela houve mais ${n} alteraç${n === 1 ? 'ão' : 'ões'} em ${b.dataset.oque}, que também ser${n === 1 ? 'á desfeita' : 'ão desfeitas'}.` : '')
        + '\n\nO desfazer fica registrado e pode ser desfeito também. Quem estiver com a ferramenta aberta vê a mudança ao recarregar a página.';
      if (!confirm(msg)) return;
      b.disabled = true;
      try {
        await api(`/alteracoes/${b.dataset.desfazer}/desfazer`, 'POST');
        await trazerConfig();
        aviso = `<div class="senha">Pronto: ${esc(b.dataset.oque)} voltou a como estava. <button class="btn" type="button" data-recarregar>Recarregar a página para aplicar</button></div>`;
        await desenhar();
      } catch (err) { b.disabled = false; falhou(err); }
    }));
    d.querySelector<HTMLButtonElement>('[data-recarregar]')?.addEventListener('click', () => location.reload());
    d.querySelector<HTMLButtonElement>('[data-renovei-hoje]')?.addEventListener('click', async (e) => {
      const b = e.currentTarget as HTMLButtonElement; b.disabled = true;
      try { await api('/renovacao', 'POST', {}); aviso = ''; await desenhar(); } catch (err) { b.disabled = false; falhou(err); }
    });
    d.querySelector<HTMLFormElement>('[data-renovei-em]')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const dataInf = String(new FormData(e.target as HTMLFormElement).get('data'));
      try { await api('/renovacao', 'POST', { data: dataInf }); aviso = ''; await desenhar(); } catch (err) { falhou(err); }
    });
    d.querySelector<HTMLFormElement>('[data-novo]')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target as HTMLFormElement);
      const login = String(fd.get('login')).trim().toLowerCase();
      try {
        const r = await api<{ senhaProvisoria: string }>('/usuarios', 'POST', { nome: fd.get('nome'), login, admin: fd.get('admin') === 'on' });
        aviso = caixaSenha(login, r.senhaProvisoria);
        await desenhar();
      } catch (err) { falhou(err); }
    });
  };
  const caixaSenha = (login: string, s: string) => `<div class="senha">Senha provisória de <b>${esc(login)}</b>: <code>${esc(s)}</code><br><small>Passe pessoalmente ou por mensagem direta. Ela só aparece agora; no primeiro acesso a pessoa cria a própria senha.</small></div>`;
  await desenhar();
  if (!d.open) d.showModal();
}

// ---------------------------------------------------------------- início

async function iniciar() {
  const st = document.createElement('style'); st.textContent = ESTILO; document.head.append(st);
  const app = document.querySelector<HTMLElement>('.app')!;
  app.style.visibility = 'hidden';
  let usuario: Usuario | null = null;
  try { usuario = (await api<{ usuario: Usuario | null }>('/eu')).usuario; }
  catch { telaAcesso(`${marcaAcesso('GTIR · FMS Niterói')}<p class="sub">Não foi possível falar com o servidor. Confira a internet e recarregue a página.</p>`); return; }
  (globalThis as { __cnesCredencial?: { servidor: string; token: string } }).__cnesCredencial = { servidor: BASE, token: lerToken() };
  if (!usuario) { usuario = await pedirLogin(); (globalThis as { __cnesCredencial?: { token: string } }).__cnesCredencial!.token = lerToken(); }
  if (usuario.trocarSenha) { await pedirNovaSenha(true); usuario = { ...usuario, trocarSenha: false }; }
  try { await trazerConfig(); }
  catch (err) { telaAcesso(`${marcaAcesso('GTIR · FMS Niterói')}<p class="sub">Não foi possível carregar as configurações da equipe: ${esc((err as Error).message)}. Recarregue a página.</p>`); return; }
  espelharConfig();
  document.querySelector('.acesso')?.remove();
  montarConta(usuario);
  app.style.visibility = '';
  await import('./main');
}

void iniciar();
