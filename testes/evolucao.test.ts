import { describe, expect, it } from 'vitest';
import { CONFIG_PADRAO } from '../src/config/padrao';
import { abasComparacao, compararCompetencias, serieEvolucao } from '../src/core/evolucao';
import { processar } from '../src/core/processar';

const cab = ['dt_comp', 'cnes', 'nome_fantaia', 'municipio', 'profissional_nome', 'profissional_cns', 'profissional_cbo', 'carga_horaria_ambulatorial_sus', 'equipe_ine', 'TIPO EQUIPE', 'equipe_nome', 'profissional_vinculo'];
const l = (comp: string, cnes: string, mun: string, nome: string, cns: string, cbo: string, ch: number, ine = '', tipo = 'SEM EQUIPE VINCULADA', eq = '') =>
  [comp, cnes, `UNIDADE ${cnes}`, mun, nome, cns, cbo, ch, ine, tipo, eq, '010101 - ESTATUTARIO'];
const MED = '225142 - MEDICO DA ESTRATEGIA', ENF = '223565 - ENFERMEIRO DA ESTRATEGIA';

const linhas = processar(cab, [
  // 09/2026: ESF completa (40h+40h), Ana e Bia; Caio só na unidade 2.
  l('2026/09', '1', 'NITEROI', 'ANA', '11', MED, 40, '100', '70 - ESF', 'ESF 1'),
  l('2026/09', '1', 'NITEROI', 'BIA', '22', ENF, 40, '100', '70 - ESF', 'ESF 1'),
  l('2026/09', '2', 'NITEROI', 'CAIO', '33', MED, 20),
  // 10/2026: a médica cai para 20h (equipe fica incompleta), Caio sai da rede e vai para Maricá, Davi entra.
  l('2026/10', '1', 'NITEROI', 'ANA', '11', MED, 20, '100', '70 - ESF', 'ESF 1'),
  l('2026/10', '1', 'NITEROI', 'BIA', '22', ENF, 40, '100', '70 - ESF', 'ESF 1'),
  l('2026/10', '9', 'MARICA', 'CAIO', '33', MED, 20),
  l('2026/10', '2', 'NITEROI', 'DAVI', '44', ENF, 30),
], CONFIG_PADRAO).linhas;
const niteroi = linhas.filter((x) => x.municipio === 'NITEROI');

describe('evolução mês a mês', () => {
  it('um ponto por competência, em ordem, com a carga e as equipes completas', () => {
    const s = serieEvolucao(niteroi);
    expect(s.map((p) => p.comp)).toEqual(['2026-09', '2026-10']);
    expect(s[0]).toMatchObject({ profissionais: 3, carga: 100, equipesAps: 1, equipesCompletas: 1, equipesPendentes: 0 });
    expect(s[1]).toMatchObject({ profissionais: 3, carga: 90, equipesAps: 1, equipesCompletas: 0, equipesPendentes: 1 });
  });
  it('filtro de categoria', () => {
    expect(serieEvolucao(niteroi, { categoria: 'MEDICO' }).map((p) => p.profissionais)).toEqual([2, 1]);
  });
});

describe('comparação entre competências', () => {
  const c = compararCompetencias(niteroi, linhas, '2026-10', '2026-09'); // ordem trocada de propósito
  it('reordena: A é a mais antiga', () => { expect(c.a).toBe('2026-09'); expect(c.b).toBe('2026-10'); });
  it('quem entrou, saiu (e para onde foi) e mudou', () => {
    expect(c.entraram.map((p) => p.nome)).toEqual(['DAVI']);
    expect(c.entraram[0].outroLugar).toMatch(/Não aparece/);
    expect(c.sairam.map((p) => p.nome)).toEqual(['CAIO']);
    expect(c.sairam[0].outroLugar).toBe('Em 10/2026 está em: MARICA');
    expect(c.mudaram.map((p) => [p.nome, p.mudanca])).toEqual([['ANA', 'Carga caiu 20h']]);
    expect(c.profsIguais).toBe(1);
  });
  it('equipe que deixou de ser completa', () => {
    expect(c.equipesMudaram).toHaveLength(1);
    expect(c.equipesMudaram[0]).toMatchObject({ mudanca: 'Ficou incompleta', situacaoA: 'ESF 40h', situacaoB: 'À CLASSIFICAR', ine: '100' });
    expect(c.equipesMudaram[0].motivo).toMatch(/Carga insuficiente/);
    expect(c.equipesNovas).toHaveLength(0); expect(c.equipesEncerradas).toHaveLength(0);
  });
  it('planilha com resumo e uma aba por lista', () => {
    const abas = abasComparacao(c, 'teste');
    expect(abas.map((a) => a.nome)).toEqual(['Resumo', 'Entraram', 'Saíram', 'Mudaram', 'Equipes que mudaram', 'Equipes novas', 'Equipes que saíram']);
    expect(abas[0].linhas[0]).toEqual(['Profissionais (CNS)', 3, 3, 0, 0]);
  });
});
