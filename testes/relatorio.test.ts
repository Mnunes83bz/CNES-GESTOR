import { describe, expect, it } from 'vitest';
import { CONFIG_PADRAO as cfg } from '../src/config/padrao';
import { naRede, processar } from '../src/core/processar';
import { cruzar, detalhar, faixaCh, MODELOS_PRONTOS, type Definicao } from '../src/core/relatorio';

const cab = ['dt_comp', 'cnes', 'nome_fantaia', 'municipio', 'natureza_juridica', 'profissional_nome', 'profissional_cns', 'profissional_cbo', 'carga_horaria_ambulatorial_sus', 'profissional_vinculo', 'equipe_ine', 'TIPO EQUIPE', 'equipe_nome'];
const L = (cnes: string, cns: string, cbo: string, ch: number, ine: string, eq: string, comp = '2026/10') =>
  [comp, cnes, 'U' + cnes, 'NITEROI', 'PÚBLICO', 'P' + cns, cns, cbo, ch, '010101 ESTATUTARIO', ine, ine ? '70 - ESF - EQUIPE DE SAUDE DA FAMILIA' : 'SEM EQUIPE VINCULADA', eq];
const r = processar(cab, [
  L('1', '10', '225142 - MEDICO', 40, '1', 'A'),
  L('1', '10', '225142 - MEDICO', 40, '2', 'B'),     // mesmo vínculo em duas equipes
  L('2', '10', '225142 - MEDICO', 20, '', ''),       // mesmo médico, outra unidade
  L('1', '11', '223505 - ENFERMEIRO', 40, '1', 'A'),
  L('1', '10', '225142 - MEDICO', 40, '1', 'A', '2026/09'),
], cfg);
const rede = (l: (typeof r.linhas)[number]) => naRede(l, cfg);
const def = (d: Partial<Definicao>): Definicao => ({ linhas: [], colunas: [], filtros: {}, medida: 'profissionais', ...d });
const so10 = r.linhas.filter((l) => l.comp === '2026-10');

describe('medidas e totais', () => {
  it('profissionais: total recontado, não somado', () => {
    const x = cruzar(so10, def({ linhas: ['cnes'] }), rede);
    expect(x.totLinha).toEqual([2, 1]); // unidade 1: médico + enfermeiro; unidade 2: médico
    expect(x.total).toBe(2);             // 2 pessoas, não 3
    expect(x.sobreposicaoLinhas).toBe(true);
  });
  it('carga: mesmo vínculo em duas equipes conta uma vez', () => {
    expect(cruzar(so10, def({ medida: 'carga' }), rede).total).toBe(100); // 40 + 20 + 40
    expect(cruzar(so10, def({ medida: 'registros' }), rede).total).toBe(4);
    expect(cruzar(so10, def({ medida: 'vinculos' }), rede).total).toBe(3);
  });
  it('carga média', () => expect(cruzar(so10, def({ medida: 'cargaMedia' }), rede).total).toBe(50));
  it('equipes pelo INE e unidades pelo CNES', () => {
    expect(cruzar(so10, def({ medida: 'equipes' }), rede).total).toBe(2);
    expect(cruzar(so10, def({ medida: 'unidades' }), rede).total).toBe(2);
  });
  it('competência como coluna conta cada competência', () => {
    const x = cruzar(r.linhas, def({ colunas: ['comp'], medida: 'profissionais' }), rede);
    expect(x.colunas).toEqual([['09/2026'], ['10/2026']]); expect(x.totColuna).toEqual([1, 2]);
  });
  it('filtros', () => expect(cruzar(so10, def({ filtros: { categoria: ['Enfermeiro'] } }), rede).total).toBe(1));
  it('faixas de carga', () => expect([20, 21, 30, 39, 40, 44].map(faixaCh)).toEqual(['Até 20h', '21 a 30h', '21 a 30h', '31 a 39h', '40h ou mais', '40h ou mais']));
});

describe('detalhe bate com a célula', () => {
  for (const medida of ['profissionais', 'vinculos', 'equipes', 'unidades', 'carga', 'registros'] as const) {
    it(medida, () => {
      const d = def({ linhas: ['cnes'], colunas: ['categoria'], medida });
      const x = cruzar(so10, d, rede);
      x.linhas.forEach((lv, i) => x.colunas.forEach((cv, j) => {
        const det = detalhar(so10, d, rede, lv, cv);
        const n = medida === 'carga' ? det.linhas.reduce((s, l) => s + Number(l[l.length - 1]), 0) : det.linhas.length;
        expect(n).toBe(x.valores[i][j] ?? 0);
      }));
      const tot = detalhar(so10, d, rede, null, null);
      expect(medida === 'carga' ? tot.linhas.reduce((s, l) => s + Number(l[l.length - 1]), 0) : tot.linhas.length).toBe(x.total);
    });
  }
});

describe('modelos prontos', () => {
  it('todos rodam', () => { for (const m of MODELOS_PRONTOS) expect(() => cruzar(so10, m, rede)).not.toThrow(); });
  it('ids únicos', () => expect(new Set(MODELOS_PRONTOS.map((m) => m.id)).size).toBe(MODELOS_PRONTOS.length));
});

describe('mesmo campo nas colunas e no filtro', () => {
  it('CBO nas colunas, filtrado para um código: só esse código aparece e o total segue o filtro', () => {
    const x = cruzar(so10, def({ linhas: ['cnes'], colunas: ['cbo'], filtros: { cbo: ['223505 ENFERMEIRO'] } }), rede);
    expect(x.colunas).toEqual([['223505 ENFERMEIRO']]);
    expect(x.total).toBe(1);
    const d = detalhar(so10, def({ linhas: ['cnes'], colunas: ['cbo'], filtros: { cbo: ['223505 ENFERMEIRO'] } }), rede, null, null);
    expect(d.linhas).toHaveLength(1);
  });
});

describe('CBO em campos separados', () => {
  it('código e descrição separados, cruzados e filtrados', () => {
    const x = cruzar(so10, def({ linhas: ['cboDescricao'], colunas: ['cboCodigo'], filtros: { cboFamilia: ['2251'] } }), rede);
    expect(x.linhas).toEqual([['MEDICO']]); expect(x.colunas).toEqual([['225142']]); expect(x.total).toBe(1);
  });
});

describe('várias medidas na mesma tabela', async () => {
  const { combinar, medidasDe } = await import('../src/core/relatorio');
  it('uma subcoluna por medida e o total de cada uma, cada medida pela sua regra', () => {
    const d = def({ linhas: ['cnes'], colunas: ['categoria'], medida: 'profissionais', outrasMedidas: ['carga'] });
    const ms = medidasDe(d);
    const c = combinar(ms.map((m) => cruzar(so10, { ...d, medida: m }, rede)), ms, true);
    expect(c.r.colunas).toEqual([['Médico', 'Profissionais'], ['Médico', 'Carga horária (h)'], ['Enfermeiro', 'Profissionais'], ['Enfermeiro', 'Carga horária (h)'], ['Total', 'Profissionais'], ['Total', 'Carga horária (h)']]);
    // unidade 1: 1 médico com 40h (o mesmo vínculo em duas equipes conta uma vez) e 1 enfermeiro com 40h
    expect(c.r.valores[0]).toEqual([1, 40, 1, 40, 2, 80]);
    // total geral: 2 profissionais (o médico de duas unidades conta uma vez), 100h (40 + 20 + 40)
    expect(c.r.totColuna.slice(-2)).toEqual([2, 100]);
    expect(c.origemCol).toEqual([0, 0, 1, 1, -1, -1]);
  });
  it('sem colunas: uma coluna por medida', () => {
    const d = def({ linhas: ['cnes'], medida: 'profissionais', outrasMedidas: ['carga'] });
    const c = combinar(medidasDe(d).map((m) => cruzar(so10, { ...d, medida: m }, rede)), medidasDe(d), true);
    expect(c.r.colunas).toEqual([['Profissionais'], ['Carga horária (h)']]);
    expect(c.r.valores.map((v) => v)).toEqual([[2, 80], [1, 20]]);
  });
});

describe('lista nominal', async () => {
  const { listaNominal } = await import('../src/core/relatorio');
  it('agrupada pelos campos das linhas, sem repetir colunas, com subtotais', () => {
    const ln = listaNominal(so10, def({ linhas: ['cnes'], colunas: ['categoria'] }), rede);
    expect(ln.campos).toEqual(['CNES']);
    // sem Competência (uma só) nem Unidade (o grupo já é a unidade)
    expect(ln.colunas).toEqual(['Categoria', 'Profissional', 'CNS', 'CBO', 'Vínculo', 'Equipes', 'Carga (h)']);
    expect(ln.grupos.map((g) => [g.titulo[0], g.profissionais, g.vinculos, g.horas])).toEqual([['0000001', 2, 2, 80], ['0000002', 1, 1, 20]]);
    // médico 10 na unidade 1: o mesmo vínculo em duas equipes aparece uma vez
    expect(ln.grupos[0].linhas.find((l) => l[0] === 'Médico')).toEqual(['Médico', 'P10', '10', '225142 MEDICO', 'SERVIDOR', 'A | B', 40]);
    expect(ln.vinculos).toBe(3);
  });
});

describe('nome e CNS do profissional como campos', async () => {
  const { listaNominal, semValoresPessoais, usaPessoais } = await import('../src/core/relatorio');
  // Duas pessoas com o mesmo nome (CNS 20 e 21) e uma sem nome.
  const x = (cns: string, nome: string) => { const l = L('1', cns, '225142 - MEDICO', 20, '', ''); l[5] = nome; return l; };
  const h = processar(cab, [x('20', 'ANA'), x('21', 'ANA'), x('22', '')], cfg).linhas;
  it('uma linha por pessoa, com a carga de cada uma', () => {
    const t = cruzar(so10, def({ linhas: ['profNome', 'categoria'], medida: 'carga' }), rede);
    expect(t.linhas).toEqual([['P10', 'Médico'], ['P11', 'Enfermeiro']]);
    expect(t.totLinha).toEqual([60, 40]); // o vínculo repetido em duas equipes conta uma vez
  });
  it('homônimos: o nome sozinho junta, o CNS separa', () => {
    expect(cruzar(h, def({ linhas: ['profNome'] }), rede)).toMatchObject({ linhas: [['(sem nome)'], ['ANA']], totLinha: [1, 2], total: 3 });
    expect(cruzar(h, def({ linhas: ['profNome', 'profCns'] }), rede).linhas).toEqual([['(sem nome)', '22'], ['ANA', '20'], ['ANA', '21']]);
  });
  it('filtro por nome', () => expect(cruzar(so10, def({ filtros: { profNome: ['P11'] } }), rede).total).toBe(1));
  it('a lista nominal não vira um grupo por pessoa nem repete o nome', () => {
    const ln = listaNominal(so10, def({ linhas: ['cnes', 'profNome'], colunas: ['profCns'] }), rede);
    expect(ln.campos).toEqual(['CNES']);
    expect(ln.colunas).toEqual(['Profissional', 'CNS', 'CBO', 'Vínculo', 'Equipes', 'Carga (h)']);
    expect(ln.grupos).toHaveLength(2);
  });
  it('modelo salvo não leva nomes nem CNS do filtro', () => {
    const d = def({ linhas: ['profNome'], filtros: { profNome: ['P10'], profCns: ['10'], categoria: ['Médico'] } });
    expect(semValoresPessoais(d)).toEqual({ ...d, filtros: { profNome: [], profCns: [], categoria: ['Médico'] } });
    expect(usaPessoais(d)).toBe(true);
    expect(usaPessoais(def({ filtros: { profNome: [] } }))).toBe(false);
    expect(usaPessoais(def({ linhas: ['categoria'] }))).toBe(false);
  });
});
