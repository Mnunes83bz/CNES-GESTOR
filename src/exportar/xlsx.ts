// Gerador XLSX mínimo, com formatação de verdade (a biblioteca gratuita da v28 não gravava estilos).
// Cada aba: logotipo (se houver), título, contexto, fonte, linha em branco, cabeçalho formatado, dados com bordas,
// cabeçalho congelado e filtro automático.
import { strToU8, zipSync } from 'fflate';

export interface Aba {
  nome: string;
  titulo: string;
  contexto: string;
  cabecalho: string[];
  linhas: (string | number)[][];
}

/** Logotipo das planilhas: PNG já pronto (a tela converte qualquer formato para PNG e mede). */
export interface LogoXlsx { png: Uint8Array; largura: number; altura: number }
let logo: LogoXlsx | null = null;
/** Guarda o logotipo para as próximas exportações (null tira). Tamanho em pixels de tela. */
export function definirLogo(l: LogoXlsx | null) { logo = l && l.png.length && l.largura > 0 && l.altura > 0 ? l : null; }

export const SETOR = 'Gestão Técnica da Informação e Regionalização (GTIR/VIPACAF) · Fundação Municipal de Saúde de Niterói';

const x = (s: unknown) => String(s ?? '')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function coluna(n: number): string {
  let s = '';
  for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// Estilos: 0 normal · 1 título · 2 contexto · 3 cabeçalho · 4 dado · 5 dado (linha alternada) · 6 número · 7 número alternado
const ESTILOS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="4"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF13334C"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF4F6575"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF13334C"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3F7F6"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD3DFDB"/></left><right style="thin"><color rgb="FFD3DFDB"/></right><top style="thin"><color rgb="FFD3DFDB"/></top><bottom style="thin"><color rgb="FFD3DFDB"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="8">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function celula(ref: string, v: string | number, estilo: number): string {
  if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${estilo + 2}"><v>${v}</v></c>`;
  const s = String(v ?? '');
  return s === '' ? `<c r="${ref}" s="${estilo}"/>` : `<c r="${ref}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${x(s)}</t></is></c>`;
}

// Com logotipo, a planilha ganha uma linha no topo só para ele; o resto desce uma linha.
const EMU = 9525; // por pixel
const desloc = () => (logo ? 1 : 0);
const linhaCab = () => 5 + desloc();
const ultimaLinha = (a: Aba) => Math.max(linhaCab() + 1, a.linhas.length + linhaCab());

function desenho(): string {
  const l = logo!;
  const cx = Math.round(l.largura * EMU), cy = Math.round(l.altura * EMU);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>${4 * EMU}</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logotipo" descr="Logotipo"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`;
}

function planilha(a: Aba): string {
  const d = desloc();
  const nCol = Math.max(1, a.cabecalho.length);
  const ultima = coluna(nCol - 1);
  const linhas: string[] = [];
  const topo = (r: number, texto: string, s: number, h: number) =>
    linhas.push(`<row r="${r}" ht="${h}" customHeight="1"><c r="A${r}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${x(texto)}</t></is></c></row>`);
  // Linha do logotipo: altura da imagem (px → pt) com folga de 4 px em cima e embaixo.
  if (logo) linhas.push(`<row r="1" ht="${Math.ceil((logo.altura + 8) * 0.75)}" customHeight="1"/>`);
  topo(1 + d, a.titulo, 1, 22);
  topo(2 + d, a.contexto, 2, 15);
  topo(3 + d, `Fonte: CNES (Elasticnes), arquivo importado pelo usuário · ${SETOR} · Gerado em ${new Date().toLocaleString('pt-BR')}`, 2, 15);
  const lc = linhaCab();
  linhas.push(`<row r="${lc}" ht="30" customHeight="1">${a.cabecalho.map((h, j) => `<c r="${coluna(j)}${lc}" s="3" t="inlineStr"><is><t>${x(h)}</t></is></c>`).join('')}</row>`);
  a.linhas.forEach((l, i) => {
    const r = i + lc + 1;
    const est = i % 2 ? 5 : 4;
    linhas.push(`<row r="${r}">${a.cabecalho.map((_, j) => celula(`${coluna(j)}${r}`, l[j] ?? '', est)).join('')}</row>`);
  });
  const fim = ultimaLinha(a);
  const larguras = a.cabecalho.map((h, j) => {
    let w = h.length;
    for (let i = 0; i < Math.min(a.linhas.length, 400); i++) w = Math.max(w, String(a.linhas[i][j] ?? '').length);
    return Math.min(60, Math.max(8, w + 2));
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="A1:${ultima}${fim}"/>
<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${lc}" topLeftCell="A${lc + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${lc + 1}" sqref="A${lc + 1}"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${larguras.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${linhas.join('')}</sheetData>
<autoFilter ref="A${lc}:${ultima}${fim}"/>
<pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>${logo ? '\n<drawing r:id="rId1"/>' : ''}
</worksheet>`;
}

const nomeAba = (s: string) => s.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Planilha';

export function gerarXlsx(abas: Aba[]): Uint8Array {
  const arquivos: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${logo ? '<Default Extension="png" ContentType="image/png"/>' : ''}<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${logo ? abas.map((_, i) => `<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join('') : ''}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${abas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${abas.map((a, i) => `<sheet name="${x(nomeAba(a.nome))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${abas.map((a, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${x(nomeAba(a.nome)).replace(/'/g, "''")}'!$A$${linhaCab()}:$${coluna(Math.max(1, a.cabecalho.length) - 1)}$${ultimaLinha(a)}</definedName>`).join('')}</definedNames></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${abas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${abas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(ESTILOS),
  };
  abas.forEach((a, i) => { arquivos[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(planilha(a)); });
  if (logo) {
    arquivos['xl/media/logo.png'] = logo.png;
    abas.forEach((_, i) => {
      arquivos[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${i + 1}.xml"/></Relationships>`);
      arquivos[`xl/drawings/drawing${i + 1}.xml`] = strToU8(desenho());
      arquivos[`xl/drawings/_rels/drawing${i + 1}.xml.rels`] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo.png"/></Relationships>`);
    });
  }
  return zipSync(arquivos, { level: 6 });
}
