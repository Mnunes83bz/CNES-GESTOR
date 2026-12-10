"""Recalcula os modelos prontos de forma independente (pandas) e compara com o motor."""
import json, sys
import pandas as pd
from decimal import Decimal, ROUND_HALF_UP

motor = json.load(open(sys.argv[1]))
df = pd.DataFrame(json.load(open(sys.argv[2])))
df = df[df.comp == '2026-10'].copy()
AC = 'À CLASSIFICAR'
CAT = {'MEDICO':'Médico','ENFERMEIRO':'Enfermeiro','DENTISTA':'Dentista','TEC_AUX_ENFERMAGEM':'Téc./aux. enf.','AUX_TEC_SB':'ASB/TSB','ACS':'ACS','PSICOLOGO':'Psicólogo','ASSISTENTE_SOCIAL':'Assist. social','FISIOTERAPEUTA':'Fisioterapeuta','NUTRICIONISTA':'Nutricionista','FARMACEUTICO':'Farmacêutico','FONOAUDIOLOGO':'Fonoaudiólogo','TERAPEUTA_OCUPACIONAL':'Ter. ocupacional','EDUCADOR_FISICO':'Educador físico','OUTRO':'Outros'}
def faixa(h): return 'Até 20h' if h <= 20 else '21 a 30h' if h <= 30 else '31 a 39h' if h < 40 else '40h ou mais'
tem_eq = df.chaveEquipe != ''
df['f_comp'] = df.comp.str[5:7] + '/' + df.comp.str[0:4]
df['f_municipio'] = df.municipio
df['f_regional'] = df.regional.where(df.regional != AC, 'Fora da Regional_TAB')
df['f_rede'] = df.rede.map({True: 'Sim', False: 'Não'})
df['f_unidade'] = df.sigla.where(df.sigla != AC, df.nome)
df['f_tipoUnidade'] = df.tip
df['f_tipoEquipe'] = df['eq'].replace({'SEM EQUIPE': 'Sem equipe'})
df['f_situacao'] = df.cheq.where(tem_eq, 'Sem equipe')
df['f_equipe'] = (df.equipe + ' · INE ' + df.ine.replace('', '—')).where(tem_eq, 'Sem equipe')
df['f_categoria'] = df.cat.map(CAT)
df['f_cbo'] = (df.codCbo + ' ' + df.descCbo).str.strip().where(df.codCbo != '', '(sem CBO)')
df['f_vinculo'] = df.vin
df['f_faixaCh'] = df.ch.map(faixa)
# chaves das medidas (definidas aqui de novo, sem olhar o motor)
df['k_prof'] = df.comp + '|' + df.cns
df['k_vinc'] = df.k_prof + '|' + df.cnes + '|' + df.codCbo + '|' + df.vinRaw + '|' + df.ch.astype(str)
df['k_unid'] = df.comp + '|' + df.cnes

rede_cns = set(df[df.rede].k_prof)
escopos = {'rede': df[df.rede], 'alvo_estadual': df[df.k_prof.isin(rede_cns)], 'estadual': df}

MODELOS = {
 'p1': (['regional'], ['categoria'], {}, 'profissionais'), 'p2': (['regional','unidade'], ['categoria'], {}, 'profissionais'),
 'p3': (['regional','unidade'], ['categoria'], {'categoria': ['Médico','Enfermeiro']}, 'profissionais'), 'p4': (['tipoUnidade'], ['categoria'], {}, 'profissionais'),
 'p5': (['categoria','cbo'], [], {}, 'profissionais'), 'e1': (['tipoEquipe'], ['situacao'], {}, 'equipes'), 'e2': (['regional'], ['tipoEquipe'], {}, 'equipes'),
 'e3': (['regional'], ['tipoEquipe'], {'situacao': [AC]}, 'equipes'), 'e4': (['regional','unidade','equipe'], [], {'tipoEquipe': ['ESF'], 'categoria': ['ACS']}, 'profissionais'),
 'e5': (['tipoEquipe'], ['categoria'], {}, 'profissionais'), 'u1': (['regional'], ['tipoUnidade'], {}, 'unidades'),
 'c1': (['regional','unidade'], ['categoria'], {}, 'carga'), 'c2': (['categoria'], ['vinculo'], {}, 'cargaMedia'), 'c3': (['categoria'], ['vinculo'], {}, 'vinculos'),
 'c4': (['categoria'], ['faixaCh'], {}, 'vinculos'), 'c5': (['municipio'], ['categoria'], {'rede': ['Não']}, 'profissionais'),
 't1': (['categoria'], ['comp'], {}, 'profissionais'), 't2': (['tipoEquipe','situacao'], ['comp'], {}, 'equipes'),
}
def medir(g, medida):
    if medida == 'profissionais': return g.k_prof.nunique()
    if medida == 'vinculos': return g.k_vinc.nunique()
    if medida == 'equipes': return g.chaveEquipe[g.chaveEquipe != ''].nunique()
    if medida == 'unidades': return g.k_unid.nunique()
    carga = g.drop_duplicates('k_vinc').ch.sum()
    if medida == 'carga': return carga
    if medida == 'cargaMedia': n = g.k_prof.nunique(); return float(Decimal(str(carga / n)).quantize(Decimal('0.1'), rounding=ROUND_HALF_UP)) if n else 0
def grupos(d, campos):
    if not campos: return {(): d}
    return {(k if isinstance(k, tuple) else (k,)): g for k, g in d.groupby(['f_' + c for c in campos])}

total_cel = dif = 0
for esc, base in escopos.items():
    for mid, (ls, cs, filtros, medida) in MODELOS.items():
        d = base
        for c, vals in filtros.items(): d = d[d['f_' + c].isin(vals)]
        m = motor[f'{esc}|{mid}']
        esperado = {}
        for kl, gl in grupos(d, ls).items():
            esperado[('L', kl)] = medir(gl, medida)
            for kc, gc in grupos(gl, cs).items(): esperado[('C', kl, kc)] = medir(gc, medida)
        for kc, gc in grupos(d, cs).items(): esperado[('T', kc)] = medir(gc, medida)
        esperado[('G',)] = medir(d, medida)
        obtido = {('G',): m['total']}
        for i, lv in enumerate(m['linhas']):
            obtido[('L', tuple(lv))] = m['totLinha'][i]
            for j, cv in enumerate(m['colunas']):
                if m['valores'][i][j] is not None: obtido[('C', tuple(lv), tuple(cv))] = m['valores'][i][j]
        for j, cv in enumerate(m['colunas']): obtido[('T', tuple(cv))] = m['totColuna'][j]
        chaves = set(esperado) | set(obtido)
        for k in chaves:
            total_cel += 1
            a, b = esperado.get(k), obtido.get(k)
            if a is None or b is None or abs(float(a) - float(b)) > 1e-9:
                dif += 1
                if dif <= 8: print('DIF', esc, mid, k, 'pandas=', a, 'motor=', b)
print(f'comparados: {total_cel} números (células, totais de linha, de coluna e gerais) em {len(MODELOS)} modelos x 3 modos; diferenças: {dif}')
# referências para o Dashboard
r = escopos['rede']
print('rede: profissionais', r.k_prof.nunique(), '| equipes', r.chaveEquipe[r.chaveEquipe != ''].nunique(), '| à classificar', r[r.cheq == AC].chaveEquipe.nunique(), '| unidades', r.k_unid.nunique())
