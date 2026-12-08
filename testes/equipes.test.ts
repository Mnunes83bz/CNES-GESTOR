import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { CONFIG_PADRAO as cfg } from '../src/config/padrao';
import { filtrarEquipes, listaEquipes } from '../src/core/agregar';
import { processar } from '../src/core/processar';
import { gerarXlsx } from '../src/exportar/xlsx';

const cab = ['dt_comp', 'cnes', 'nome_fantaia', 'municipio', 'profissional_cns', 'profissional_cbo', 'carga_horaria_ambulatorial_sus', 'equipe_ine', 'TIPO EQUIPE', 'equipe_nome'];
const l = (cns: string, cbo: string, ch: number, ine: string, nome: string, tipo = '70 - ESF - EQUIPE DE SAUDE DA FAMILIA') => ['2026/10', '12734', 'UBS X', 'NITEROI', cns, cbo, ch, ine, tipo, nome];
const r = processar(cab, [
  l('1', '225142 - MEDICO', 40, '1', 'ESF A'), l('2', '223505 - ENFERMEIRO', 40, '1', 'ESF A'), l('3', '515105 - ACS', 40, '1', 'ESF A'),
  l('4', '225142 - MEDICO', 40, '2', 'ESF B'),
], cfg);

describe('lista de equipes', () => {
  const es = listaEquipes(r.linhas);
  it('composição e carga por equipe', () => {
    const a = es.find((e) => e.equipe === 'ESF A')!;
    expect(a.membros).toBe(3); expect(a.ch).toBe(120); expect(a.composicao).toBe('1 Médico · 1 Enfermeiro · 1 ACS'); expect(a.situacao).toBe('ESF 40h');
  });
  it('equipe pendente traz o motivo', () => expect(es.find((e) => e.equipe === 'ESF B')!.motivo).toMatch(/enfermeiro/i));
  it('filtros', () => {
    expect(filtrarEquipes(es, { situacao: 'À CLASSIFICAR' }).map((e) => e.equipe)).toEqual(['ESF B']);
    expect(filtrarEquipes(es, { situacao: 'CLASSIFICADA' }).map((e) => e.equipe)).toEqual(['ESF A']);
    expect(filtrarEquipes(es, { busca: 'esf b' })).toHaveLength(1);
  });
});

describe('xlsx', () => {
  it('gera pacote válido com texto escapado', () => {
    const z = unzipSync(gerarXlsx([{ nome: 'A/B', titulo: 'T & <x>', contexto: 'c', cabecalho: ['n'], linhas: [[1], ['a\u0001b']] }]));
    expect(Object.keys(z)).toContain('xl/worksheets/sheet1.xml');
    const xml = strFromU8(z['xl/worksheets/sheet1.xml']);
    expect(xml).toContain('T &amp; &lt;x&gt;'); expect(xml).not.toContain('\u0001');
    expect(strFromU8(z['xl/workbook.xml'])).toContain('name="A B"');
  });
});
