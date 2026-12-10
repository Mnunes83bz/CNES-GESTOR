import { describe, expect, it } from 'vitest';
import { logoValido, modeloValido, MODELOS_PRONTOS } from '../src/core/relatorio';

const base = { nome: 'Teste', linhas: ['cbo'], colunas: ['comp'], filtros: { rede: ['Sim'] }, medida: 'profissionais' };

describe('modeloValido', () => {
  it('aceita os modelos prontos e um modelo salvo normal', () => {
    expect(MODELOS_PRONTOS.every(modeloValido)).toBe(true);
    expect(modeloValido(base)).toBe(true);
    expect(modeloValido({ ...base, outrasMedidas: ['carga'], escopo: 'estadual' })).toBe(true);
  });

  it('recusa campo com HTML nas linhas, colunas ou filtros', () => {
    const xss = '"><img src=x onerror=alert(1)>';
    expect(modeloValido({ ...base, linhas: [xss] })).toBe(false);
    expect(modeloValido({ ...base, colunas: [xss] })).toBe(false);
    expect(modeloValido({ ...base, filtros: { [xss]: ['a'] } })).toBe(false);
  });

  it('recusa nomes herdados de Object, medidas e escopos desconhecidos', () => {
    expect(modeloValido({ ...base, linhas: ['constructor'] })).toBe(false);
    expect(modeloValido({ ...base, medida: 'x' })).toBe(false);
    expect(modeloValido({ ...base, outrasMedidas: ['x'] })).toBe(false);
    expect(modeloValido({ ...base, escopo: 'x' })).toBe(false);
    expect(modeloValido({ ...base, filtros: { rede: 'Sim' } })).toBe(false);
    expect(modeloValido(null)).toBe(false);
  });
});

describe('logoValido', () => {
  it('aceita imagem base64 completa', () => {
    expect(logoValido('data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==')).toBe(true);
  });

  it('recusa texto depois do base64 e formatos que não são imagem', () => {
    expect(logoValido('data:image/png;base64,x" onerror="alert(1)')).toBe(false);
    expect(logoValido('data:image/png;base64,x"><script>alert(1)</script>')).toBe(false);
    expect(logoValido('javascript:alert(1)')).toBe(false);
    expect(logoValido('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
    expect(logoValido(123)).toBe(false);
  });
});
