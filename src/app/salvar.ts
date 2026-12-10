// Salvar um arquivo gerado pela página.
// No arquivo HTML aberto no computador: download comum (link com "download").
// Na versão publicada no Claude (inclusive no celular), downloads diretos são bloqueados;
// ali o arquivo passa pela função de salvar do próprio Claude, que pede confirmação.

interface Downloads { save(r: { filename: string; data: Blob }): Promise<{ status: string }> }
interface ClaudeJanela { use?: (n: string) => Promise<unknown> }

let ns: Promise<Downloads | null> | null = null;
const claude = () => (typeof window === 'undefined' ? undefined : (window as unknown as { claude?: ClaudeJanela }).claude);

/** A página está aberta dentro do visualizador do Claude? */
export const noVisualizador = () => typeof claude()?.use === 'function';

function downloads(): Promise<Downloads | null> {
  if (!ns) ns = Promise.resolve(claude()!.use!('downloads')).then((d) => (d as Downloads) ?? null).catch(() => null);
  return ns;
}
// Pede cedo, para o primeiro clique não esperar.
if (noVisualizador()) void downloads();

const MENSAGENS: Record<string, string> = {
  declined: '',
  rate_limited: 'Já há um pedido de salvar aberto. Confirme ou cancele e tente de novo.',
  host_unavailable: 'Este aplicativo não consegue salvar arquivos. Abra a página no navegador (ou no computador) para exportar.',
  too_large: 'O arquivo ficou grande demais para salvar aqui. Tente com menos competências ou sem a lista de nomes.',
  rejected_extension: 'Este tipo de arquivo não pode ser salvo aqui.',
};

let caixa: HTMLElement | null = null;
function avisar(t: string) {
  if (!t) return;
  if (!caixa) {
    caixa = document.createElement('div');
    caixa.setAttribute('role', 'status');
    caixa.style.cssText = 'position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:9999;max-width:min(560px,92vw);background:#13334c;color:#fff;padding:12px 16px;border-radius:10px;font-size:14px;box-shadow:0 6px 24px rgba(0,0,0,.25)';
    document.body.appendChild(caixa);
  }
  caixa.textContent = t;
  caixa.hidden = false;
  const atual = caixa;
  window.setTimeout(() => { if (atual.textContent === t) atual.hidden = true; }, 7000);
}

/** Salva o arquivo. Devolve true se foi entregue ao navegador ou ao Claude. */
export async function salvarArquivo(nome: string, dados: Uint8Array | string, tipo: string): Promise<boolean> {
  const blob = new Blob([dados as BlobPart], { type: tipo });
  if (!noVisualizador()) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return true;
  }
  const d = await downloads();
  if (!d) { avisar('Esta visualização não permite salvar arquivos. Abra o CNES Gestor no computador para exportar.'); return false; }
  try {
    await d.save({ filename: nome, data: blob });
    return true;
  } catch (e) {
    const code = (e as { code?: string })?.code ?? 'unavailable';
    avisar(code in MENSAGENS ? MENSAGENS[code] : 'Não foi possível salvar o arquivo nesta visualização. Abra o CNES Gestor no computador para exportar.');
    return false;
  }
}
