import { describe, expect, it } from 'vitest';
import { AC, CONFIG_PADRAO as cfg } from '../src/config/padrao';
import { categoriaCbo, naturezaJuridica, siglaEquipe, tipoVinculo } from '../src/core/classificar';
import { situacaoEquipe } from '../src/core/equipes';
import { chaveCnes, competencia, competenciaExibicao, separarCbo } from '../src/core/normalizar';
import { processar } from '../src/core/processar';

describe('tipo de equipe (textos reais do extrato 10/2026)', () => {
  const casos: [string, string][] = [
    ['70 - ESF - EQUIPE DE SAUDE DA FAMILIA', 'ESF'],
    ['71 - ESB - EQUIPE DE SAUDE BUCAL', 'ESB'],
    ['72 - EMULTI - EQUIPE MULTIPROFISSIONAL NA AT. PRIMARIA A SAUDE', 'EMULTI'],
    ['73 - ECR - EQUIPE DOS CONSULTORIOS NA RUA', 'ECR'],
    ['74 - EAPP - EQUIPE DE ATENCAO PRIMARIA PRISIONAL', 'EAPP'], // v28: EAP
    ['75 - EMAESM - EQUIPE MULTIPROFISSIONAL AT. ESPEC. EM SAUDE MENTAL', 'EMAESM'], // v28: EMULTI
    ['76 - EAP - EQUIPE DE ATENCAO PRIMARIA', 'EAP'],
    ['22 - EMAD I - EQUIPE MULTIPROFISSIONAL DE ATENCAO DOMICILIAR I', 'EMAD'], // v28: EMULTI
    ['46 - EMAD II - EQUIPE MULTIPROFISSIONAL DE ATENCAO DOMICILIAR II', 'EMAD'], // v28: EMULTI
    ['SEM EQUIPE VINCULADA', 'SEM EQUIPE'],
  ];
  it.each(casos)('%s → %s', (texto, esperado) => expect(siglaEquipe(texto, 'X', cfg)).toBe(esperado));
  it('sem código, usa a sigla como palavra inteira', () => {
    expect(siglaEquipe('', 'EAPP PRESIDIO', cfg)).toBe('EAPP');
    expect(siglaEquipe('', 'EAP CENTRO', cfg)).toBe('EAP');
  });
  it('EMAD não é avaliada pelas regras da APS', () => {
    expect(situacaoEquipe('EMAD', [{ categoria: 'MEDICO', ch: 40 }], cfg.equipesAps)).toBe('NÃO AVALIADA (fora da APS)');
  });
});

describe('categoria pelo CBO', () => {
  it('médico residente 2231F9 é médico (v28: fonoaudiólogo)', () => expect(categoriaCbo('2231F9', cfg)).toBe('MEDICO'));
  it('veterinário 223305 não é médico (v28: médico)', () => expect(categoriaCbo('223305', cfg)).toBe('OUTRO'));
  it('fonoaudiólogo é 2238', () => expect(categoriaCbo('223810', cfg)).toBe('FONOAUDIOLOGO'));
  it('separa código com letras e sem hífen', () => {
    expect(separarCbo('2231F9 - MEDICO RESIDENTE')).toEqual({ codigo: '2231F9', descricao: 'MEDICO RESIDENTE' });
    expect(separarCbo('225142')).toEqual({ codigo: '225142', descricao: '' }); // v28: código vazio
  });
});

describe('vínculo pelo código', () => {
  it('reproduz a v28 nos códigos já definidos', () => {
    expect(tipoVinculo('010101 VINCULO EMPREGATICIO ESTATUTARIO EFETIVO SERVIDOR PROPRIO', cfg)).toBe('SERVIDOR');
    expect(tipoVinculo('010301 VINCULO EMPREGATICIO CONTRATADO TEMPORÁRIO OU POR PRAZO/TEMPO DETERMINADO PUBLICO', cfg)).toBe('RPA');
    expect(tipoVinculo('080400 INTERMEDIADO CELETISTA NAO SE APLICA', cfg)).toBe('INTERMEDIADO');
  });
  it('código desconhecido fica À CLASSIFICAR', () => expect(tipoVinculo('999999 QUALQUER', cfg)).toBe(AC));
});

describe('normalização', () => {
  it('competência ordenável', () => {
    expect(competencia('2026/10')).toBe('2026-10');
    expect(competencia('10/2026')).toBe('2026-10');
    expect(competencia(46296)).toBe('2026-10');
    expect(['2026-01', '2025-12'].sort()).toEqual(['2025-12', '2026-01']); // v28 ordenava 01/2026 antes de 12/2025
    expect(competenciaExibicao('2026-10')).toBe('10/2026');
  });
  it('CNES com e sem zeros à esquerda é o mesmo', () => expect(chaveCnes('12734')).toBe(chaveCnes('0012734')));
  it('natureza não reconhecida não vira PRIVADO', () => {
    expect(naturezaJuridica('PÚBLICO')).toBe('PÚBLICO');
    expect(naturezaJuridica('XYZ')).toBe(AC);
    expect(naturezaJuridica('1031 - ÓRGÃO PÚBLICO DO PODER EXECUTIVO MUNICIPAL')).toBe('PÚBLICO');
  });
});

describe('processamento', () => {
  const cab = ['dt_comp', 'cnes', 'nome_fantaia', 'profissional_cns', 'profissional_cbo', 'carga_horaria_ambulatorial_sus', 'equipe_ine', 'TIPO EQUIPE', 'equipe_nome'];
  const l = (cns: string, cbo: string, ch: number, ine = '0001', nome = 'EQUIPE A') =>
    ['2026/10', '12734', 'UBS X', cns, cbo, ch, ine, '70 - ESF - EQUIPE DE SAUDE DA FAMILIA', nome];
  it('linhas idênticas entram uma vez', () => {
    const a = l('1', '225142 - MEDICO', 40);
    expect(processar(cab, [a, a, [...a]], cfg).duplicadas).toBe(2);
  });
  it('equipe é identificada pelo INE, não pelo nome', () => {
    const r = processar(cab, [l('1', '225142 - MEDICO', 40, '0001', 'MESMO NOME'), l('2', '223505 - ENFERMEIRO', 40, '0002', 'MESMO NOME')], cfg);
    expect(new Set(r.linhas.map((x) => x.chaveEquipe)).size).toBe(2);
    expect(r.linhas[0].cheq).toBe(AC); // cada uma sozinha está incompleta
  });
  it('ESF completa com médico e enfermeiro 40h', () => {
    const r = processar(cab, [l('1', '225142 - MEDICO', 40), l('2', '223505 - ENFERMEIRO', 40)], cfg);
    expect(r.linhas[0].cheq).toBe('ESF 40h');
  });
});

describe('competência no nome da pasta', async () => {
  const { competenciaDoNome } = await import('../src/core/normalizar');
  it.each([
    ['ElaticCNES/2026/SET26/CNES - EXTRATO PROFISSIONAIS SUS.csv', '2026-09'],
    ['ElaticCNES/2026/OUT26/CNES - EXTRATO PROFISSIONAIS SUS.csv', '2026-10'],
    ['extrato_2026-09.csv', '2026-09'], ['set2026/a.csv', '2026-09'], ['09_2026/a.csv', '2026-09'], ['202611.csv', '2026-11'],
    ['CNES - EXTRATO PROFISSIONAIS SUS.csv', ''], ['ElaticCNES/2026/a.csv', ''],
  ])('%s → %s', (nome, esperado) => expect(competenciaDoNome(nome)).toBe(esperado));
});
