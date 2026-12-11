import { describe, expect, it } from 'vitest';
import { CONFIG_PADRAO } from '../src/config/padrao';
import { processar } from '../src/core/processar';
import { limparPadroes, PADROES_EXEMPLO, redistribuir, type Padroes } from '../src/core/redistribuicao';

const cab = ['dt_comp', 'cnes', 'nome_fantaia', 'municipio', 'profissional_nome', 'profissional_cns', 'profissional_cbo', 'carga_horaria_ambulatorial_sus', 'equipe_ine', 'TIPO EQUIPE', 'equipe_nome', 'profissional_vinculo'];
const MED = '225142 - MEDICO DA ESTRATEGIA', ENF = '223565 - ENFERMEIRO DA ESTRATEGIA', TEC = '322205 - TECNICO DE ENFERMAGEM';
const EST = '010101 - ESTATUTARIO', RES = '050101 - RESIDENTE', OS = '080201 - CONTRATO';
let cns = 100;
const eq = (cnes: string, ine: string, nome: string, comp: [string, number, string?][]) =>
  comp.map(([cbo, ch, vin]) => ['2026/10', cnes, `UNIDADE ${cnes}`, 'NITEROI', `PROF ${++cns}`, String(cns), cbo, ch, ine, '76 - EAP', nome, vin ?? EST]);
const vezes = (n: number, x: [string, number, string?]) => Array.from({ length: n }, () => x);

const linhas = processar(cab, [
  // A: 5 médicos (2 a mais), um deles residente e outro em contrato.
  ...eq('1', '0001', 'EAP A', [[MED, 30, RES], [MED, 30, OS], ...vezes(3, [MED, 30]), ...vezes(3, [ENF, 30]), ...vezes(5, [TEC, 30])]),
  // B: falta 1 médico.
  ...eq('2', '0002', 'EAP B', [...vezes(2, [MED, 30]), ...vezes(3, [ENF, 30]), ...vezes(5, [TEC, 30])]),
  // C: falta 1 enfermeiro e 1 técnico, e não há sobra deles em lugar nenhum.
  ...eq('3', '0003', 'EAP C', [...vezes(3, [MED, 30]), ...vezes(2, [ENF, 30]), ...vezes(4, [TEC, 30])]),
], CONFIG_PADRAO).linhas;

const gtir: Padroes = { validado: false, itens: [{ situacao: 'EAP 30h', categorias: { MEDICO: 3, ENFERMEIRO: 3, TEC_AUX_ENFERMAGEM: 5 } }] };

describe('equipes × padrão', () => {
  const r = redistribuir(linhas, { referencia: 'gtir', gtir });
  it('escolhe a situação mais comum e marca abaixo/acima', () => {
    expect(r.situacao).toBe('EAP 30h');
    const s = Object.fromEntries(r.equipes.map((e) => [e.equipe, [e.situacao, e.falta, e.sobra]]));
    expect(s).toEqual({ 'EAP A': ['acima', 0, 2], 'EAP B': ['abaixo', 1, 0], 'EAP C': ['abaixo', 2, 0] });
    expect(r.antes).toEqual({ abaixo: 2, vagas: 3 });
  });
  it('sugere o servidor, nunca o residente, e diz o que sobra para contratar', () => {
    expect(r.sugestoes).toHaveLength(1);
    expect(r.sugestoes[0]).toMatchObject({ cat: 'MEDICO', deEquipe: 'EAP A', paraEquipe: 'EAP B', vin: 'SERVIDOR', aviso: '', deAntes: 5, paraAntes: 2 });
    expect(r.depois).toEqual({ abaixo: 1, vagas: 2 });
    expect(r.semSobra).toEqual([['ENFERMEIRO', 1], ['TEC_AUX_ENFERMAGEM', 1]]);
  });
  it('descartar uma sugestão procura outro profissional (com aviso de contrato)', () => {
    const r2 = redistribuir(linhas, { referencia: 'gtir', gtir, descartadas: [r.sugestoes[0].id] });
    expect(r2.sugestoes).toHaveLength(1);
    expect(r2.sugestoes[0].cns).not.toBe(r.sugestoes[0].cns);
    expect(['SERVIDOR', 'CONTRATO']).toContain(r2.sugestoes[0].vin);
  });
  it('não deixa a origem abaixo da carga mínima', () => {
    const r3 = redistribuir(linhas, { referencia: 'gtir', gtir: { validado: false, itens: [{ ...gtir.itens[0], chMin: 390 }] } });
    expect(r3.sugestoes).toHaveLength(0); // A tem 390h: tirar 30h a deixaria com 360h
  });
  it('mínimo da portaria (EAP: médico e enfermeiro) e mediana da rede', () => {
    const p = redistribuir(linhas, { referencia: 'portaria', gtir });
    expect(p.padrao?.categorias).toEqual({ MEDICO: 1, ENFERMEIRO: 1 });
    expect(p.antes.abaixo).toBe(0);
    const m = redistribuir(linhas, { referencia: 'mediana', gtir });
    expect(m.padrao?.categorias).toEqual({ MEDICO: 3, ENFERMEIRO: 3, TEC_AUX_ENFERMAGEM: 5 });
  });
  it('saldo por regional', () => {
    expect(r.regionais).toHaveLength(1);
    expect(r.regionais[0].porCat.MEDICO).toEqual({ sobra: 2, falta: 1 });
  });
});

describe('padrões salvos', () => {
  it('o exemplo começa como "a validar"', () => { expect(PADROES_EXEMPLO.validado).toBe(false); });
  it('limpa valores inválidos', () => {
    const p = limparPadroes({ validado: 'sim', itens: [
      { situacao: 'EAP 30h', categorias: { MEDICO: 3, XPTO: 2, ENFERMEIRO: -1 }, chMin: 400, chMax: 300 },
      { situacao: 'EAP 30h', categorias: { MEDICO: 9 } },
      { situacao: '', categorias: { MEDICO: 1 } },
    ] });
    expect(p).toEqual({ validado: false, itens: [{ situacao: 'EAP 30h', categorias: { MEDICO: 3 }, chMin: 400 }] });
    expect(limparPadroes('x')).toBeNull();
  });
});
