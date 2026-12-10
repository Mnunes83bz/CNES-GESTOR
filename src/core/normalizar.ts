// Funções puras de normalização. Nenhuma depende de tela ou navegador.

/** Minúsculas, sem acento, espaços colapsados. */
export function norm(s: unknown): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Valores que o CNES usa para "vazio". */
export function vazio(s: unknown): boolean {
  const t = String(s ?? '').trim();
  return t === '' || t === '-' || t === ' - ' || t.toUpperCase() === 'N/A' || t.toUpperCase() === 'SEM EQUIPE VINCULADA';
}

/** CNES com 7 dígitos: "12734", "0012734" e "12734.0" viram "0012734". */
export function chaveCnes(v: unknown): string {
  const d = String(v ?? '').trim().replace(/[.,]0+$/, '').replace(/\D/g, '');
  return d ? d.replace(/^0+(?=\d)/, '').padStart(7, '0') : '';
}

/** CNS / INE: só dígitos; vazio quando o CNES informa "-". */
export function digitos(v: unknown): string {
  return vazio(v) ? '' : String(v ?? '').replace(/\.0+$/, '').replace(/\D/g, '');
}

/**
 * Competência sempre como AAAA-MM (ordena corretamente como texto).
 * Aceita "2026/10", "2026-10", "10/2026", "202610", data do Excel e Date.
 */
export function competencia(valor: unknown, ano?: unknown): string {
  if (valor instanceof Date && !isNaN(+valor)) return fmt(valor.getFullYear(), valor.getMonth() + 1);
  const raw = String(valor ?? '').trim();
  const n = Number(raw.replace(',', '.'));
  if (raw && Number.isFinite(n) && n >= 20000 && n <= 100000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000);
    return fmt(d.getUTCFullYear(), d.getUTCMonth() + 1);
  }
  let m = raw.match(/^((?:19|20)\d{2})[\/\-.](\d{1,2})/);
  if (m) return fmt(+m[1], +m[2]);
  m = raw.match(/^(?:\d{1,2}[\/\-.])?(\d{1,2})[\/\-.]((?:19|20)\d{2})/);
  if (m) return fmt(+m[2], +m[1]);
  m = raw.match(/^((?:19|20)\d{2})(\d{2})$/);
  if (m) return fmt(+m[1], +m[2]);
  const a = String(ano ?? '').match(/(?:19|20)\d{2}/);
  if (a && Number.isFinite(n) && n >= 1 && n <= 12) return fmt(+a[0], n);
  return '';
}
function fmt(ano: number, mes: number): string {
  return mes >= 1 && mes <= 12 ? `${ano}-${String(mes).padStart(2, '0')}` : '';
}
/** "2026-10" → "10/2026" para exibição. */
export function competenciaExibicao(c: string): string {
  const m = c.match(/^(\d{4})-(\d{2})$/);
  return m ? `${m[2]}/${m[1]}` : c;
}

/**
 * CBO "225142 - MEDICO DA ESTRATEGIA..." ou só "225142".
 * Códigos podem ter letras nas duas últimas posições (ex.: 2231F9).
 */
export function separarCbo(v: unknown): { codigo: string; descricao: string } {
  const s = String(v ?? '').trim();
  const m = s.match(/^([0-9]{4}[0-9A-Za-z]{2})\b\s*(?:-\s*(.*))?$/);
  return m ? { codigo: m[1].toUpperCase(), descricao: (m[2] ?? '').trim() } : { codigo: '', descricao: s };
}

export function numero(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = parseFloat(String(v ?? '').trim().replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

/** Código numérico no início do texto: "74 - EAPP ..." → "74"; "010301 VINCULO..." → "010301". */
export function codigoInicial(v: unknown): string {
  const m = String(v ?? '').trim().match(/^(\d+)/);
  return m ? m[1] : '';
}

const MESES: Record<string, number> = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };

/**
 * Competência escrita no nome de uma pasta ou arquivo, se houver: "SET26", "set2026",
 * "2026-09", "09_2026", "202609". Usada só para conferir; a competência que vale é a de dentro do arquivo.
 */
export function competenciaDoNome(nome: string): string {
  const n = norm(nome).replace(/\.csv$/, '');
  let m = n.match(/(?:^|[^a-z])(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*[\s_\-.]*((?:20)?\d{2})(?!\d)/);
  if (m) return fmt(m[2].length === 2 ? 2000 + +m[2] : +m[2], MESES[m[1]]);
  m = n.match(/(?:^|\D)((?:19|20)\d{2})[\s_\-.]?(0[1-9]|1[0-2])(?!\d)/);
  if (m) return fmt(+m[1], +m[2]);
  m = n.match(/(?:^|\D)(0?[1-9]|1[0-2])[\s_\-.]((?:19|20)\d{2})(?!\d)/);
  if (m) return fmt(+m[2], +m[1]);
  return '';
}
