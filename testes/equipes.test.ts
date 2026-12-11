import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { CONFIG_PADRAO as cfg } from '../src/config/padrao';
import { filtrarEquipes, filtrarProfissionais, listaEquipes, listaProfissionais } from '../src/core/agregar';
import { chaveCnes } from '../src/core/normalizar';
import { processar } from '../src/core/processar';
import { definirLogo, gerarXlsx } from '../src/exportar/xlsx';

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
  it('logotipo no topo de cada aba, sem cobrir o texto', () => {
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    definirLogo({ png, largura: 120, altura: 48 });
    try {
      const abas = [{ nome: 'A', titulo: 'Título', contexto: 'c', cabecalho: ['n'], linhas: [[1]] }, { nome: 'B', titulo: 'T2', contexto: 'c', cabecalho: ['x', 'y'], linhas: [] }];
      const z = unzipSync(gerarXlsx(abas));
      expect(z['xl/media/logo.png']).toEqual(png);
      expect(strFromU8(z['[Content_Types].xml'])).toContain('Extension="png"');
      for (const i of [1, 2]) {
        const xml = strFromU8(z[`xl/worksheets/sheet${i}.xml`]);
        expect(xml).toContain('<drawing r:id="rId1"/>');
        expect(xml).toMatch(/<row r="1" ht="42" customHeight="1"\/>/); // 48 px + folga = 42 pt, linha só do logo
        expect(xml).toContain('<pane ySplit="6" topLeftCell="A7"');
        expect(xml).toContain(`<autoFilter ref="A6:`);
        expect(strFromU8(z[`xl/drawings/drawing${i}.xml`])).toContain(`cx="${120 * 9525}" cy="${48 * 9525}"`);
        expect(strFromU8(z[`xl/drawings/_rels/drawing${i}.xml.rels`])).toContain('../media/logo.png');
      }
      expect(strFromU8(z['xl/worksheets/sheet1.xml'])).toContain('<c r="A2" s="1" t="inlineStr"><is><t xml:space="preserve">Título');
      expect(strFromU8(z['xl/workbook.xml'])).toContain("'A'!$A$6:$A$7");
    } finally { definirLogo(null); }
    const sem = unzipSync(gerarXlsx([{ nome: 'A', titulo: 'T', contexto: 'c', cabecalho: ['n'], linhas: [[1]] }]));
    expect(Object.keys(sem).some((k) => k.includes('drawing') || k.includes('media'))).toBe(false);
    expect(strFromU8(sem['xl/worksheets/sheet1.xml'])).toContain('<pane ySplit="5"');
  });
});

describe('profissionais', () => {
  const cab2 = ['dt_comp', 'cnes', 'nome_fantaia', 'municipio', 'profissional_nome', 'profissional_cns', 'profissional_cbo', 'carga_horaria_ambulatorial_sus', 'profissional_vinculo', 'equipe_ine', 'TIPO EQUIPE', 'equipe_nome'];
  const lin = (cnes: string, cns: string, ch: number, ine: string, eq: string, vin = '010101 ESTATUTARIO') => ['2026/10', cnes, 'U', 'NITEROI', 'ANA', cns, '225142 - MEDICO', ch, vin, ine, ine ? '70 - ESF - EQUIPE DE SAUDE DA FAMILIA' : 'SEM EQUIPE VINCULADA', eq];
  const rr = processar(cab2, [
    lin('1', '9', 40, '1', 'A'), lin('1', '9', 40, '2', 'B'), // mesmo vínculo em duas equipes: conta 40h, não 80h
    lin('2', '9', 40, '3', 'C', '010301 TEMPORARIO'),
    lin('3', '9', 100, '', ''),
  ], cfg);
  const [p] = listaProfissionais(rr.linhas.filter((l) => l.cnes !== chaveCnes('3')), rr.linhas);
  it('não soma duas vezes o mesmo vínculo', () => { expect(p.chAps).toBe(80); expect(p.vinculos).toBe(2); });
  it('carga no estado inclui vínculos fora do recorte', () => { expect(p.chEstado).toBe(180); expect(p.unidadesEstado).toBe(3); expect(p.excessoTotal).toBe(true); });
  it('alertas', () => { expect(p.multiplo).toBe(true); expect(p.excessoAps).toBe(true); });
  it('busca por CNS', () => expect(filtrarProfissionais([p], { busca: '9' })).toHaveLength(0));
});

describe('carga na APS', () => {
  const cab3 = ['dt_comp', 'cnes', 'profissional_cns', 'profissional_cbo', 'carga_horaria_ambulatorial_sus', 'profissional_vinculo', 'equipe_ine', 'TIPO EQUIPE', 'equipe_nome'];
  const rr = processar(cab3, [['2026/10', '1', '5', '251605 - ASSISTENTE SOCIAL', 32, '010101', '9', '75 - EMAESM - EQUIPE MULTIPROFISSIONAL AT. ESPEC. EM SAUDE MENTAL', 'AMENT']], cfg);
  it('eMAESM não conta como APS', () => expect(listaProfissionais(rr.linhas, rr.linhas)[0].chAps).toBe(0));
});
