import Papa from 'papaparse';
import { describe, expect, it } from 'vitest';
import { CONFIG_PADRAO } from '../src/config/padrao';
import { COLUNA_OCORRENCIA, csvEnxuto, enxugar } from '../src/core/enxugar';
import { processar } from '../src/core/processar';

// Extrato com colunas que nenhuma tela usa (as "extras"), como o do Elasticnes.
const cab = ['dt_comp', 'uf', 'cnes', 'nome_fantaia', 'razao_social', 'municipio', 'profissional_nome', 'profissional_cns', 'profissional_cbo',
  'carga_horaria_ambulatorial_sus', 'profissional_vinculo', 'equipe_ine', 'TIPO EQUIPE', 'equipe_nome', 'dt_atualizacao'];
const l = (cns: string, nome: string, ch: string, atualizacao = '2026-10-01', ine = '100') =>
  ['2026/10', 'RJ', '1', 'UNIDADE 1', 'FUNDACAO; MUNICIPAL "X"', 'NITEROI', nome, cns, '225142 - MEDICO DA ESTRATEGIA', ch, '010101 - ESTATUTARIO', ine, '70 - ESF', 'ESF 1', atualizacao];
const linhas = [
  l('11', 'ANA', '40'),
  l('11', 'ANA', '40'),                  // idêntica no original: continua duplicada
  l('22', 'BIA', '20', '2026-10-01'),
  l('22', 'BIA', '20', '2026-10-15'),    // só difere numa coluna que sai: não pode virar duplicata
  l('33', 'CAIO', '30'),
];

describe('extrato enxuto', () => {
  it('tira as colunas que nenhuma tela usa', () => {
    const e = enxugar(cab, linhas);
    expect(e.cab).not.toContain('uf');
    expect(e.cab).not.toContain('razao_social');
    expect(e.cab).not.toContain('dt_atualizacao');
    expect(e.cab).toContain('profissional_cns');
    expect(e.cab.at(-1)).toBe(COLUNA_OCORRENCIA);
  });

  it('sem colisões, não acrescenta a coluna de ocorrência', () => {
    expect(enxugar(cab, [l('11', 'ANA', '40'), l('11', 'ANA', '40'), l('22', 'BIA', '20')]).cab).not.toContain(COLUNA_OCORRENCIA);
  });

  it('o resultado da ferramenta é o mesmo com o extrato original e com o enxuto', () => {
    const csv = new TextDecoder().decode(csvEnxuto(cab, linhas));
    const aoa = Papa.parse<string[]>(csv, { skipEmptyLines: true }).data;
    const original = processar(cab, linhas, CONFIG_PADRAO);
    const enxuto = processar(aoa[0], aoa.slice(1), CONFIG_PADRAO);
    const resumo = (r: typeof original) => r.linhas.map((x) => [x.cns, x.ch, x.cat, x.vin, x.eq, x.municipio].join('|')).sort();
    expect(resumo(enxuto)).toEqual(resumo(original));
    expect(enxuto.duplicadas).toBe(original.duplicadas);
    expect(enxuto.colunasFaltando).toEqual(original.colunasFaltando);
  });

  it('fica bem menor que o original', () => {
    const muitas = Array.from({ length: 2000 }, (_, i) => [...l(String(i), `PROF ${i}`, '40'), ...Array(30).fill('COLUNA QUE NENHUMA TELA USA')]);
    const cabLargo = [...cab, ...Array.from({ length: 30 }, (_, i) => `extra_${i}`)];
    const original = Papa.unparse({ fields: cabLargo, data: muitas }).length;
    expect(csvEnxuto(cabLargo, muitas).length).toBeLessThan(original / 3);
  });
});
