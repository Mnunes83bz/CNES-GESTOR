import { describe, expect, it } from 'vitest';
import { AC, CONFIG_PADRAO } from '../src/config/padrao';
import { filtrarUnidades, listaUnidades } from '../src/core/agregar';
import { processar } from '../src/core/processar';
import { classificarEmLote, importarRegional, limparUnidade } from '../src/core/regional';

describe('Regional_TAB', () => {
  it('limpa e valida', () => {
    expect(limparUnidade({ cnes: '8487170', unidade: ' Centro ', regional: 'oceanica', sigla: 'ciep', tipo: 'outros' })).toEqual({ cnes: '8487170', unidade: 'Centro', regional: 'OCEANICA', sigla: 'CIEP', tipo: 'OUTROS' });
    expect(limparUnidade({ cnes: '' })).toBeNull();
    expect(limparUnidade({ cnes: '1', tipo: 'XYZ' })).not.toHaveProperty('tipo');
  });
  it('importa com cabeçalho da v28, ignora vazias e conta duplicadas', () => {
    const r = importarRegional([['CNES', 'Unidade', 'Regional', 'Sigla'], ['12734', 'A', 'NORTE I', 'A'], ['', '', '', ''], ['x', 'sem cnes', '', ''], ['0012734', 'A2', 'NORTE I', 'A2']]);
    expect(r.unidades).toHaveLength(1); expect(r.unidades[0].sigla).toBe('A2'); expect(r.duplicadas).toBe(1); expect(r.ignoradas).toBe(1);
  });
  it('exige coluna CNES', () => expect(() => importarRegional([['nome']])).toThrow(/CNES/));
});

describe('unidades', () => {
  const cab = ['dt_comp', 'cnes', 'nome_fantaia', 'municipio', 'profissional_cns', 'profissional_cbo', 'carga_horaria_ambulatorial_sus', 'equipe_ine', 'TIPO EQUIPE', 'equipe_nome', 'tipo_unidade'];
  const linhas = [
    ['2026/10', '8487170', 'CENTRO DE IMAGENS', 'NITEROI', '1', '225142 - MEDICO', 20, '', 'SEM EQUIPE VINCULADA', '', ''],
    ['2026/10', '8487170', 'CENTRO DE IMAGENS', 'NITEROI', '2', '223505 - ENF', 30, '', 'SEM EQUIPE VINCULADA', '', ''],
  ];
  it('unidade fora da tabela e sem tipo', () => {
    const [u] = listaUnidades(processar(cab, linhas, CONFIG_PADRAO).linhas);
    expect(u.naTabela).toBe(false); expect(u.tipo).toBe(AC); expect(u.profissionais).toBe(2); expect(u.ch).toBe(50);
    expect(filtrarUnidades([u], { alerta: 'fora' })).toHaveLength(1);
  });
  it('cadastrada na Regional_TAB com tipo, passa a ser classificada', () => {
    const cfg = { ...CONFIG_PADRAO, regional: [...CONFIG_PADRAO.regional, { cnes: '8487170', unidade: 'CENTRO DE IMAGENS', regional: 'OCEANICA', sigla: 'CIEEP', tipo: 'OUTROS' }] };
    const [u] = listaUnidades(processar(cab, linhas, cfg).linhas);
    expect(u.naTabela).toBe(true); expect(u.sigla).toBe('CIEEP'); expect(u.tipo).toBe('OUTROS'); expect(u.fonte).toBe('Regional_TAB');
  });
});

describe('classificar unidades em lote', () => {
  const tabela = [{ cnes: '0012734', unidade: 'A', regional: 'NORTE I', sigla: 'A', tipo: 'UBS' }];
  it('só a regional: mantém o tipo de quem já está e traz o tipo deduzido de quem entra', () => {
    const r = classificarEmLote(tabela, [{ cnes: '12734', nome: 'A' }, { cnes: '7449348', nome: 'USF BOM PASTOR III', tipoAtual: 'UBS' }, { cnes: '2289512', nome: 'X', tipoAtual: AC }], { regional: 'metropolitana i' });
    expect(r.novas).toBe(2); expect(r.alteradas).toBe(1);
    expect(r.lista.find((u) => u.cnes === '0012734')).toEqual({ cnes: '0012734', unidade: 'A', regional: 'METROPOLITANA I', sigla: 'A', tipo: 'UBS' });
    expect(r.lista.find((u) => u.cnes === '7449348')).toEqual({ cnes: '7449348', unidade: 'USF BOM PASTOR III', regional: 'METROPOLITANA I', sigla: '', tipo: 'UBS' });
    expect(r.lista.find((u) => u.cnes === '2289512')).not.toHaveProperty('tipo');
  });
  it('só o tipo: mantém a regional', () => {
    const r = classificarEmLote(tabela, [{ cnes: '12734', nome: 'A' }], { tipo: 'pol' });
    expect(r.lista).toEqual([{ ...tabela[0], tipo: 'POL' }]);
  });
  it('unidade na tabela sem regional nem sigla continua "na tabela", com o tipo escolhido', () => {
    const cab = ['dt_comp', 'cnes', 'nome_fantaia', 'municipio', 'profissional_cns', 'profissional_cbo', 'carga_horaria_ambulatorial_sus'];
    const ls = [['2026/10', '7449348', 'USF BOM PASTOR III', 'BELFORD ROXO', '1', '225142 - MEDICO', 20]];
    const { lista } = classificarEmLote([], [{ cnes: '7449348', nome: 'USF BOM PASTOR III' }], { tipo: 'UBS' });
    const [u] = listaUnidades(processar(cab, ls, { ...CONFIG_PADRAO, regional: lista }).linhas);
    expect(u.naTabela).toBe(true); expect(u.regional).toBe('SEM REGIONAL'); expect(u.sigla).toBe('USF BOM PASTOR III'); expect(u.tipo).toBe('UBS');
    expect(filtrarUnidades([u], { alerta: 'fora' })).toHaveLength(0);
  });
});
