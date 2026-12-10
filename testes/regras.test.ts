import { describe, expect, it } from 'vitest';
import { AC, CONFIG_PADRAO as padrao } from '../src/config/padrao';
import { categoriaCbo, tipoVinculo } from '../src/core/classificar';
import { processar } from '../src/core/processar';
import { aplicarRegras, compararClassificacao, diagnostico, gravarRegra, importarRegras, limparRegra, linhasDoGrupo, regraAlcanca, type Regra } from '../src/core/regras';

const regra = (tipo: Regra['tipo'], codigo: string, valor: string): Regra => {
  const r = limparRegra({ tipo, codigo, valor, nota: 'decisão GTIR (teste)' });
  if (typeof r === 'string') throw new Error(r);
  return r;
};

describe('validação das regras', () => {
  it('aceita e normaliza', () => {
    expect(regra('equipe', '9', 'esf')).toMatchObject({ codigo: '09', valor: 'ESF' });
    expect(regra('cbo', '2231f9', 'MEDICO').codigo).toBe('2231F9');
  });
  it('recusa código, valor ou justificativa inválidos', () => {
    expect(limparRegra({ tipo: 'vinculo', codigo: '1', valor: 'RPA', nota: 'ok ok' })).toMatch(/2 a 6/);
    expect(limparRegra({ tipo: 'vinculo', codigo: '0105', valor: AC, nota: 'ok ok' })).toMatch(/Escolha/);
    expect(limparRegra({ tipo: 'cbo', codigo: '4110', valor: 'GERENTE', nota: 'ok ok' })).toMatch(/categoria/);
    expect(limparRegra({ tipo: 'cbo', codigo: '411', valor: 'OUTRO', nota: 'ok ok' })).toMatch(/4 dígitos/);
    expect(limparRegra({ tipo: 'vinculo', codigo: '010500', valor: 'CONTRATO', nota: '' })).toMatch(/justificativa/);
  });
  it('a mesma regra gravada de novo substitui a anterior', () => {
    const rs = gravarRegra(gravarRegra([], regra('vinculo', '010500', 'CONTRATO')), regra('vinculo', '010500', 'SERVIDOR'));
    expect(rs).toHaveLength(1); expect(rs[0].valor).toBe('SERVIDOR');
  });
});

describe('aplicação sobre a configuração padrão', () => {
  it('não altera a configuração padrão', () => {
    aplicarRegras(padrao, [regra('vinculo', '010500', 'CONTRATO')]);
    expect(padrao.vinculos['010500']).toBe(AC);
  });
  it('regra vence a entrada padrão do mesmo código; prefixo mais longo vence', () => {
    const cfg = aplicarRegras(padrao, [regra('vinculo', '010500', 'CONTRATO'), regra('vinculo', '09', 'RPA'), regra('vinculo', '0902', 'BOLSISTA')]);
    expect(tipoVinculo('010500 VINCULO EMPREGATICIO CELETISTA', cfg)).toBe('CONTRATO');
    expect(tipoVinculo('090100 INFORMAL CONTRATADO VERBALMENTE', cfg)).toBe('RPA');
    expect(tipoVinculo('090200 INFORMAL VOLUNTARIADO', cfg)).toBe('BOLSISTA');
    expect(tipoVinculo('010301 TEMPORARIO', cfg)).toBe('RPA'); // decisão padrão preservada
    expect(cfg.versao).toBe('1+3');
  });
  it('CBO: código completo vence a família', () => {
    const cfg = aplicarRegras(padrao, [regra('cbo', '3522', 'ACS'), regra('cbo', '352210', 'OUTRO')]);
    expect(categoriaCbo('352205', cfg)).toBe('ACS');
    expect(categoriaCbo('352210', cfg)).toBe('OUTRO');
    expect(categoriaCbo('225142', cfg)).toBe('MEDICO');
  });
  it('veterinário (2233) já está revisado na configuração padrão', () => expect(categoriaCbo('223305', padrao)).toBe('OUTRO'));
});

describe('importação de regras', () => {
  it('lê o arquivo exportado e ignora entradas inválidas', () => {
    const r = importarRegras({ ferramenta: 'CNES Gestor 2.0', regras: [regra('vinculo', '010500', 'CONTRATO'), { tipo: 'cbo', codigo: 'x' }, regra('equipe', '99', 'NOVA')] });
    expect(r.regras.map((x) => x.codigo)).toEqual(['010500', '99']); expect(r.ignoradas).toBe(1);
  });
  it('recusa arquivo sem lista', () => expect(() => importarRegras({ a: 1 })).toThrow(/lista/));
});

// Base pequena com uma pendência de cada tipo.
const cab = ['dt_comp', 'cnes', 'municipio', 'profissional_cns', 'profissional_cbo', 'carga_horaria_ambulatorial_sus', 'profissional_vinculo', 'equipe_ine', 'TIPO EQUIPE', 'equipe_nome'];
const ESF = '70 - ESF - EQUIPE DE SAUDE DA FAMILIA';
const bruto = [
  ['2026/10', '1', 'NITEROI', '1', '225142 - MEDICO', 40, '010500 VINCULO EMPREGATICIO CELETISTA', '10', ESF, 'ESF A'],
  ['2026/10', '1', 'NITEROI', '2', '999999 - ENFERMEIRO COM CBO NOVO', 40, '010101 ESTATUTARIO', '10', ESF, 'ESF A'],
  ['2026/10', '1', 'NITEROI', '3', '411010 - ASSISTENTE ADMINISTRATIVO', 40, '090200 INFORMAL VOLUNTARIADO', '', 'SEM EQUIPE VINCULADA', ''],
  ['2026/10', '2', 'MARICA', '4', '225142 - MEDICO', 40, '010500 VINCULO EMPREGATICIO CELETISTA', '20', '99 - EQUIPE NOVA', 'NOVA'],
];
const base = processar(cab, bruto, padrao).linhas;
const naNiteroi = (l: { municipio: string }) => l.municipio === 'NITEROI';

describe('diagnóstico', () => {
  const d = diagnostico(base, naNiteroi, padrao);
  it('agrupa vínculos sem classificação pelo código, com o recorte', () => {
    expect(d.vinculos.map((g) => [g.codigo, g.registros, g.registrosRecorte])).toEqual([['010500', 2, 1], ['090200', 1, 1]]);
    expect(d.vinculos[0].municipios).toBe(2);
  });
  it('lista famílias de CBO não revisadas', () => expect(d.cbos.map((g) => g.codigo).sort()).toEqual(['4110', '9999']));
  it('lista tipos de equipe sem sigla', () => expect(d.equipes.map((g) => [g.codigo, g.registrosRecorte])).toEqual([['99', 0]]));
  it('a família marcada como revisada sai da lista', () => {
    const cfg = aplicarRegras(padrao, [regra('cbo', '4110', 'OUTRO')]);
    expect(diagnostico(processar(cab, bruto, cfg).linhas, naNiteroi, cfg).cbos.map((g) => g.codigo)).toEqual(['9999']);
  });
  it('detalhe do grupo tem a mesma quantidade da contagem', () => {
    for (const g of [...d.vinculos, ...d.cbos, ...d.equipes]) expect(linhasDoGrupo(base, g, padrao)).toHaveLength(g.registros);
  });
});

describe('impacto de uma regra', () => {
  it('CBO classificado completa a equipe e o impacto mostra a mudança de situação', () => {
    expect(base[0].cheq).toBe(AC);
    const cfg = aplicarRegras(padrao, [regra('cbo', '9999', 'ENFERMEIRO')]);
    const depois = processar(cab, bruto, cfg).linhas;
    const im = compararClassificacao(base, depois, naNiteroi);
    expect(im.registros).toBe(1); expect(im.registrosRecorte).toBe(1);
    expect(im.mudancas).toEqual([['Categoria: OUTRO → ENFERMEIRO', 1]]);
    expect(im.equipes).toBe(1); expect(im.situacoes).toEqual([[`${AC} → ESF 40h`, 1]]);
  });
  it('vínculo: conta registros e profissionais dentro e fora do recorte', () => {
    const cfg = aplicarRegras(padrao, [regra('vinculo', '010500', 'CONTRATO')]);
    const im = compararClassificacao(base, processar(cab, bruto, cfg).linhas, naNiteroi);
    expect([im.registros, im.registrosRecorte, im.profissionais, im.equipes]).toEqual([2, 1, 2, 0]);
  });
  it('tipo de equipe novo vira sigla e fica fora da APS', () => {
    const cfg = aplicarRegras(padrao, [regra('equipe', '99', 'NOVA')]);
    const depois = processar(cab, bruto, cfg).linhas;
    expect(depois[3].eq).toBe('NOVA'); expect(depois[3].cheq).toBe('NÃO AVALIADA (fora da APS)');
  });
  it('alcance de cada regra segue o mesmo critério da classificação', () => {
    expect(base.filter((l) => regraAlcanca(regra('vinculo', '01', 'SERVIDOR'), l))).toHaveLength(3);
    expect(base.filter((l) => regraAlcanca(regra('cbo', '225142', 'MEDICO'), l))).toHaveLength(2);
    expect(base.filter((l) => regraAlcanca(regra('equipe', '70', 'ESF'), l))).toHaveLength(2);
  });
});
