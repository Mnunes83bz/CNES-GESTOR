import { describe, expect, it } from 'vitest';
import { gzipSync } from 'fflate';
import { compactar, descompactar, ErroTeto, TETO_DESCOMPACTADO } from '../src/app/guardar';

const texto = (n: number) => new TextEncoder().encode('cnes;competencia;profissional\n'.repeat(n));

describe('descompactar (gzip em streaming com teto)', () => {
  it('devolve o mesmo conteúdo que foi compactado', () => {
    const orig = texto(50_000);
    expect(descompactar(compactar(orig))).toEqual(orig);
  });

  it('aceita arquivo vazio e arquivo pequeno', () => {
    expect(descompactar(compactar(new Uint8Array(0)))).toEqual(new Uint8Array(0));
    expect(descompactar(compactar(texto(1)))).toEqual(texto(1));
  });

  it('interrompe acima do teto com mensagem clara', () => {
    const bomba = gzipSync(new Uint8Array(3 * 1024 * 1024), { level: 9 }); // 3 MB de zeros viram poucos KB
    expect(() => descompactar(bomba, 'O arquivo guardado OUT26/extrato.csv', 1024 * 1024)).toThrow(ErroTeto);
    expect(() => descompactar(bomba, 'O arquivo guardado OUT26/extrato.csv', 1024 * 1024)).toThrow(/OUT26\/extrato\.csv passa de 1 MB/);
  });

  it('aceita exatamente o teto', () => {
    const orig = new Uint8Array(1024 * 1024).fill(65);
    expect(descompactar(gzipSync(orig), 'x', 1024 * 1024).length).toBe(1024 * 1024);
  });

  it('recusa gzip cortado no meio', () => {
    const z = compactar(texto(50_000));
    expect(() => descompactar(z.subarray(0, z.length >> 1))).toThrow();
  });

  it('o teto padrão cabe o maior extrato real (53 MB) com folga', () => {
    expect(TETO_DESCOMPACTADO).toBeGreaterThan(53 * 1024 * 1024 * 2);
  });
});
