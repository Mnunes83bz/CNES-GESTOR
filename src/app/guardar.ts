// Guarda os extratos importados no próprio navegador (IndexedDB), compactados,
// para que a base volte sozinha ao abrir ou atualizar a página. Nada sai do computador.
import { gunzipSync, gzipSync } from 'fflate';

export interface ExtratoGuardado {
  id: string;            // caminho + competências: identifica o arquivo na base
  nome: string;
  caminho: string;
  competencias: string[];
  bytes: Uint8Array;     // CSV original compactado (gzip)
  tamanhoOriginal: number;
  importadoEm: string;
}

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
export const descompactar = (bytes: Uint8Array) => gunzipSync(bytes);

export async function listarGuardados(): Promise<ExtratoGuardado[]> {
  return (await transacao<ExtratoGuardado[]>('readonly', (l) => l.getAll() as IDBRequest<ExtratoGuardado[]>)) ?? [];
}

/** Deixa guardado exatamente o conjunto de arquivos da base atual: grava os novos e apaga os que saíram. */
export async function sincronizar(novos: ExtratoGuardado[], manter: Set<string>): Promise<void> {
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

export async function apagarTudo(): Promise<void> {
  await transacao('readwrite', (l) => l.clear());
}
