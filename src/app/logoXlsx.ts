// Prepara o logotipo para as planilhas XLSX: o Excel não abre SVG nem WEBP sozinho, então a tela
// redesenha qualquer formato num PNG e mede o tamanho. O worker guarda e usa em todas as exportações.
import type { LogoXlsx } from '../exportar/xlsx';

/** Tamanho máximo do logotipo na planilha, em pixels de tela (o PDF usa 46 × 160). */
const ALTURA = 48, LARGURA = 200;
/** O PNG sai com o triplo de pixels, para ficar nítido com zoom e na impressão. */
const NITIDEZ = 3;

export async function logoParaXlsx(dataUrl: string): Promise<LogoXlsx | null> {
  if (!dataUrl) return null;
  try {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const w0 = img.naturalWidth || img.width || LARGURA, h0 = img.naturalHeight || img.height || ALTURA;
    const escala = Math.min(ALTURA / h0, LARGURA / w0);
    const largura = Math.max(1, Math.round(w0 * escala)), altura = Math.max(1, Math.round(h0 * escala));
    const c = document.createElement('canvas');
    c.width = largura * NITIDEZ; c.height = altura * NITIDEZ;
    const g = c.getContext('2d');
    if (!g) return null;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
    if (!blob) return null;
    return { png: new Uint8Array(await blob.arrayBuffer()), largura, altura };
  } catch {
    return null; // imagem que o navegador não consegue desenhar: a planilha sai sem logotipo
  }
}
