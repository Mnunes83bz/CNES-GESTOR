import { describe, expect, it } from 'vitest';
import { lerCopia, limparRede } from '../src/app/configuracoes';
import { CONFIG_PADRAO } from '../src/config/padrao';

describe('recorte da rede', () => {
  it('aceita um recorte válido e normaliza', () => {
    expect(limparRede({ municipio: ' niteroi ', natureza: 'público', gestao: 'municipal', exigeAtendeSus: false }))
      .toEqual({ municipio: 'NITEROI', natureza: 'PÚBLICO', gestao: 'MUNICIPAL', exigeAtendeSus: false });
  });
  it('recusa natureza desconhecida ou município vazio', () => {
    expect(limparRede({ municipio: 'NITEROI', natureza: 'OUTRA', gestao: 'MUNICIPAL' })).toBeNull();
    expect(limparRede({ municipio: '', natureza: 'PÚBLICO', gestao: 'MUNICIPAL' })).toBeNull();
    expect(limparRede(null)).toBeNull();
  });
  it('atende SUS vale por padrão', () => {
    expect(limparRede({ municipio: 'NITEROI', natureza: 'PÚBLICO', gestao: 'MUNICIPAL' })?.exigeAtendeSus).toBe(true);
  });
});

describe('cópia de segurança', () => {
  const regra = { tipo: 'vinculo', codigo: '010500', valor: 'SERVIDOR', nota: 'GTIR 10/12', criadaEm: '2026-12-10T00:00:00Z' };
  it('recusa arquivo que não é do CNES Gestor', () => {
    expect(() => lerCopia({ regras: [] })).toThrow();
  });
  it('restaura só o que é válido e resume', () => {
    const r = lerCopia({
      ferramenta: 'CNES Gestor 2.0',
      dados: {
        'cnesGestor.regional.v1': { lista: [{ cnes: '2275562', unidade: 'UBS X', regional: 'norte', sigla: 'UBX' }, { cnes: '' }] },
        'cnesGestor.regras.v1': { regras: [regra, { tipo: 'cbo', codigo: 'x' }] },
        'cnesGestor.modelos.v1': [{ nome: 'M1', linhas: ['unidade'], colunas: [], filtros: {}, medida: 'profissionais' }, { semNome: 1 }, { nome: 'XSS', linhas: ['"><img src=x onerror=alert(1)>'], colunas: [], filtros: {}, medida: 'profissionais' }],
        'cnesGestor.logo.v1': 'javascript:alert(1)',
        'cnesGestor.rede.v1': { rede: CONFIG_PADRAO.rede },
      },
    });
    const chaves = r.itens.map(([k]) => k);
    expect(chaves).toEqual(['cnesGestor.regional.v1', 'cnesGestor.regras.v1', 'cnesGestor.modelos.v1', 'cnesGestor.rede.v1']);
    expect(r.ignorados).toEqual(['Logotipo do PDF']);
    expect(JSON.parse(r.itens[0][1]).lista).toHaveLength(1);
    expect(JSON.parse(r.itens[1][1]).regras).toHaveLength(1);
    expect(r.resumo.join(' ')).toContain('1 inválida');
    expect(JSON.parse(r.itens[2][1])).toHaveLength(1);
  });
  it('aceita logotipo em data URL de imagem', () => {
    const r = lerCopia({ ferramenta: 'CNES Gestor 2.0', dados: { 'cnesGestor.logo.v1': 'data:image/png;base64,iVBORw0KGgo=' } });
    expect(r.itens).toHaveLength(1);
  });
});
