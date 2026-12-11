// Guarda os extratos importados, compactados, para que a base volte sozinha ao abrir ou atualizar a página.
// Versão de arquivo único (ONLINE = false): só no próprio navegador (IndexedDB). Nada sai do computador.
// Versão online (ONLINE = true): no servidor da equipe; o IndexedDB vira um cache para não baixar de novo.
import { Gunzip, gzipSync } from 'fflate';

declare const ONLINE: boolean;
const EM_LINHA = typeof ONLINE !== 'undefined' && ONLINE;

export interface ExtratoGuardado {
  id: string;            // caminho + competências: identifica o arquivo na base
  nome: string;
  caminho: string;
  competencias: string[];
  bytes: Uint8Array;     // CSV enxuto (só as colunas usadas) compactado (gzip)
  tamanhoOriginal: number;
  importadoEm: string;
  versao?: string;       // online: identifica o conteúdo no servidor (cache)
}

/** Onde a base fica guardada, para os textos da tela. */
export const ONDE_GUARDA = EM_LINHA ? 'no servidor da equipe' : 'neste navegador';

const BANCO = 'cnesGestor', VERSAO = 1, LOJA = 'extratos';

function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, erro) => {
    const r = indexedDB.open(BANCO, VERSAO);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(LOJA)) r.result.createObjectStore(LOJA, { keyPath: 'id' }); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => erro(r.error);
  });
}

function transacao<T>(modo: IDBTransactionMode, fazer: (loja: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return abrir().then((db) => new Promise<T | undefined>((ok, erro) => {
    const tx = db.transaction(LOJA, modo);
    const req = fazer(tx.objectStore(LOJA));
    tx.oncomplete = () => { db.close(); ok(req ? req.result : undefined); };
    tx.onerror = () => { db.close(); erro(tx.error); };
    tx.onabort = () => { db.close(); erro(tx.error ?? new Error('Gravação cancelada (espaço insuficiente?)')); };
  }));
}

export const compactar = (bytes: Uint8Array) => gzipSync(bytes, { level: 4 });

/** Teto do extrato descompactado. O extrato é guardado enxuto (src/core/enxugar.ts), mas um recorte
 *  grande do Elasticnes precisa de folga. O servidor usa o mesmo teto (servidor/flask_app.py,
 *  TETO_DESCOMPACTADO). Protege contra um arquivo "bomba" vindo do servidor. */
export const TETO_DESCOMPACTADO = 400 * 1024 * 1024;
const MB = 1024 * 1024;

export class ErroTeto extends Error {}

/** Descompacta aos pedaços (Gunzip em streaming) e para assim que passar do teto, sem gastar a memória toda. */
export function descompactar(bytes: Uint8Array, nome = 'O extrato', teto = TETO_DESCOMPACTADO): Uint8Array {
  const partes: Uint8Array[] = [];
  let total = 0;
  const g = new Gunzip((pedaco) => {
    total += pedaco.length;
    if (total > teto) throw new ErroTeto(`${nome} passa de ${Math.round(teto / MB)} MB ao descompactar, mais do que qualquer extrato real do CNES. A leitura foi interrompida; apague esse arquivo da base e importe o extrato de novo.`);
    partes.push(pedaco);
  });
  // Pedaços pequenos: cada um descompacta no máximo ~16 MB antes de o teto ser conferido.
  const PASSO = 16 * 1024;
  if (!bytes.length) g.push(bytes, true);
  for (let i = 0; i < bytes.length; i += PASSO) g.push(bytes.subarray(i, i + PASSO), i + PASSO >= bytes.length);
  if (partes.length === 1) return partes[0];
  const saida = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) { saida.set(p, pos); pos += p.length; }
  return saida;
}

async function listarLocal(): Promise<ExtratoGuardado[]> {
  return (await transacao<ExtratoGuardado[]>('readonly', (l) => l.getAll() as IDBRequest<ExtratoGuardado[]>)) ?? [];
}

/** Deixa guardado exatamente o conjunto de arquivos da base atual: grava os novos e apaga os que saíram. */
async function sincronizarLocal(novos: ExtratoGuardado[], manter: Set<string>): Promise<void> {
  const db = await abrir();
  await new Promise<void>((ok, erro) => {
    const tx = db.transaction(LOJA, 'readwrite');
    const loja = tx.objectStore(LOJA);
    const chaves = loja.getAllKeys();
    chaves.onsuccess = () => {
      for (const k of chaves.result as string[]) if (!manter.has(k)) loja.delete(k);
      for (const n of novos) loja.put(n);
    };
    tx.oncomplete = () => { db.close(); ok(); };
    tx.onerror = () => { db.close(); erro(tx.error); };
    tx.onabort = () => { db.close(); erro(tx.error ?? new Error('Gravação cancelada (espaço insuficiente?)')); };
  });
}

async function apagarLocal(): Promise<void> {
  await transacao('readwrite', (l) => l.clear());
}

// ---------------------------------------------------------------- servidor da equipe

interface MetaServidor { id: string; nome: string; caminho: string; competencias: string[]; tamanhoOriginal: number; importadoEm: string; versao: string }

// Endereço do servidor e token da sessão: a tela manda para o worker logo que ele nasce.
// O worker nasce de um blob: endereços relativos não funcionam lá, por isso o endereço completo.
let servidor = '', token = '';
export function definirCredencial(base: string, t: string) { servidor = base || self.location.origin; token = t; }
const api = (caminho: string) => `${servidor || self.location.origin}/api${caminho}`;

async function pedir(caminho: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch(api(caminho), { credentials: 'omit', ...init, headers: { 'X-CNES': '1', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  if (!r.ok) {
    let msg = '';
    try { msg = (await r.json()).erro; } catch { /* resposta sem JSON */ }
    throw new Error(msg || `o servidor respondeu ${r.status}`);
  }
  return r;
}

/** Extratos que este navegador viu no servidor: só esses podem ser apagados por ele (não apaga o que um colega acabou de enviar). */
let conhecidos = new Set<string>();

async function listarServidor(): Promise<ExtratoGuardado[]> {
  const { extratos } = (await (await pedir('/extratos')).json()) as { extratos: MetaServidor[] };
  conhecidos = new Set(extratos.map((e) => e.id));
  let cache: ExtratoGuardado[] = [];
  try { cache = await listarLocal(); } catch { /* sem IndexedDB: baixa sempre */ }
  const porId = new Map(cache.map((c) => [c.id, c]));
  const saida: ExtratoGuardado[] = [], baixados: ExtratoGuardado[] = [];
  for (const e of extratos) {
    const c = porId.get(e.id);
    if (c && c.versao === e.versao) { saida.push(c); continue; }
    const bytes = new Uint8Array(await (await pedir(`/extratos/${encodeURIComponent(e.id)}/dados`)).arrayBuffer());
    const g: ExtratoGuardado = { id: e.id, nome: e.nome, caminho: e.caminho, competencias: e.competencias, bytes, tamanhoOriginal: e.tamanhoOriginal, importadoEm: e.importadoEm, versao: e.versao };
    saida.push(g); baixados.push(g);
  }
  try { await sincronizarLocal(baixados, conhecidos); } catch { /* cache é opcional */ }
  return saida;
}

async function sincronizarServidor(novos: ExtratoGuardado[], manter: Set<string>): Promise<void> {
  for (const n of novos) {
    const meta = { id: n.id, nome: n.nome, caminho: n.caminho, competencias: n.competencias, tamanhoOriginal: n.tamanhoOriginal };
    const r = await pedir('/extratos', { method: 'POST', body: n.bytes as Uint8Array<ArrayBuffer>, headers: { 'Content-Type': 'application/octet-stream', 'X-CNES-Meta': encodeURIComponent(JSON.stringify(meta)) } });
    n.versao = ((await r.json()) as { versao: string }).versao;
  }
  const ficam = new Set([...manter, ...novos.map((n) => n.id)]);
  for (const id of conhecidos) if (!ficam.has(id)) await pedir(`/extratos/${encodeURIComponent(id)}`, { method: 'DELETE' });
  conhecidos = ficam;
  try { await sincronizarLocal(novos, ficam); } catch { /* cache é opcional */ }
}

async function apagarServidor(): Promise<void> {
  await pedir('/extratos', { method: 'DELETE' });
  conhecidos = new Set();
  try { await apagarLocal(); } catch { /* cache é opcional */ }
}

export const listarGuardados = (): Promise<ExtratoGuardado[]> => EM_LINHA ? listarServidor() : listarLocal();
export const sincronizar = (novos: ExtratoGuardado[], manter: Set<string>): Promise<void> => EM_LINHA ? sincronizarServidor(novos, manter) : sincronizarLocal(novos, manter);
export const apagarTudo = (): Promise<void> => EM_LINHA ? apagarServidor() : apagarLocal();
