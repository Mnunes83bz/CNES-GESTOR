"""Testes do histórico de alterações (com desfazer) e do aviso de renovação do site.

Rodar:  python3 -m unittest discover -s testes/servidor -v
"""
from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta
from unittest import mock

from werkzeug.security import generate_password_hash

from test_flask_app import SENHA, Base

REGRAS = 'cnesGestor.regras.v1'
REGIONAL = 'cnesGestor.regional.v1'


def regras(*rs):
    return json.dumps({'regras': [{'tipo': t, 'codigo': c, 'valor': v, 'nota': 'GTIR', 'criadaEm': '2026-12-10'} for t, c, v in rs],
                       'salvoEm': '2026-12-10', 'motivo': 'teste'})


class ComAdmin(Base):
    def setUp(self):
        super().setUp()
        with closing(sqlite3.connect(self.srv.BANCO)) as c, c:
            c.execute('INSERT INTO usuarios (login,nome,hash,admin,ativo,trocar_senha,criado_em) VALUES (?,?,?,1,1,0,?)',
                      ('chefe', 'Chefe', generate_password_hash(SENHA), '2026-01-01'))
        self.tk = self.token(login='chefe')
        self.tk_ana = self.token(login='ana')

    def put(self, chave, valor, tk=None):
        r = self.cliente().put(f'/api/config/{chave}', json={'valor': valor}, headers=self.com(tk or self.tk_ana))
        self.assertEqual(r.status_code, 200, r.json)

    def config(self, chave):
        return (self.cliente().get('/api/config', headers=self.com(self.tk)).json['config'].get(chave) or {}).get('valor')

    def lista(self):
        r = self.cliente().get('/api/alteracoes', headers=self.com(self.tk))
        self.assertEqual(r.status_code, 200)
        return r.json['alteracoes']


class Historico(ComAdmin):
    def test_guarda_quem_mudou_e_o_resumo_da_regra(self):
        self.put(REGRAS, regras(('vinculo', '0105', 'CONTRATO')))
        self.put(REGRAS, regras(('vinculo', '0105', 'SERVIDOR'), ('cbo', '2235', 'ENFERMEIRO')))
        a = self.lista()
        self.assertEqual(len(a), 2)
        self.assertEqual(a[0]['login'], 'ana')
        self.assertEqual(a[0]['oque'], 'Regras da GTIR')
        self.assertIn('vínculo 0105: CONTRATO → SERVIDOR', a[0]['resumo'])
        self.assertIn('nova regra CBO 2235 → Enfermeiro', a[0]['resumo'])
        self.assertTrue(a[0]['atual'])
        self.assertFalse(a[1]['atual'])
        self.assertEqual(a[1]['depois'], 1)

    def test_resumo_da_regional_e_do_logo(self):
        u = lambda reg: {'cnes': '12602', 'unidade': 'POLI', 'regional': reg, 'sigla': 'PRCAS'}
        self.put(REGIONAL, json.dumps({'lista': [u('BAIA I')], 'salvoEm': 'x', 'motivo': 'x'}))
        self.put(REGIONAL, json.dumps({'lista': [u('NORTE I')], 'salvoEm': 'x', 'motivo': 'x'}))
        self.put('cnesGestor.logo.v1', 'data:image/png;base64,AAAA')
        a = self.lista()
        self.assertEqual(a[0]['resumo'], 'Incluiu o logotipo')
        self.assertEqual(a[1]['resumo'], 'PRCAS: regional BAIA I → NORTE I')

    def test_valor_igual_e_copias_de_desfazer_nao_entram(self):
        self.put(REGRAS, regras(('vinculo', '0105', 'CONTRATO')))
        self.put(REGRAS, regras(('vinculo', '0105', 'CONTRATO')))
        self.put('cnesGestor.regras.backup.v1', regras())
        self.assertEqual(len(self.lista()), 1)

    def test_so_admin_ve_e_desfaz(self):
        self.put(REGRAS, regras(('vinculo', '0105', 'CONTRATO')))
        self.assertEqual(self.cliente().get('/api/alteracoes', headers=self.com(self.tk_ana)).status_code, 403)
        id_ = self.lista()[0]['id']
        self.assertEqual(self.cliente().post(f'/api/alteracoes/{id_}/desfazer', headers=self.com(self.tk_ana)).status_code, 403)

    def test_desfazer_volta_ao_valor_de_antes_e_fica_registrado(self):
        v1, v2 = regras(('vinculo', '0105', 'CONTRATO')), regras(('vinculo', '0105', 'SERVIDOR'))
        self.put(REGRAS, v1)
        self.put(REGRAS, v2)
        ultima = self.lista()[0]
        r = self.cliente().post(f"/api/alteracoes/{ultima['id']}/desfazer", headers=self.com(self.tk))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.config(REGRAS), v1)
        a = self.lista()
        self.assertEqual(a[0]['desfaz'], ultima['id'])
        self.assertEqual(a[0]['login'], 'chefe')
        # desfazer o desfazer
        self.cliente().post(f"/api/alteracoes/{a[0]['id']}/desfazer", headers=self.com(self.tk))
        self.assertEqual(self.config(REGRAS), v2)
        # desfazer a primeira de todas apaga a configuração (volta ao padrão) e leva junto as de depois
        primeira = self.lista()[-1]
        self.cliente().post(f"/api/alteracoes/{primeira['id']}/desfazer", headers=self.com(self.tk))
        self.assertIsNone(self.config(REGRAS))
        self.assertIn('padrão', self.lista()[0]['resumo'])

    def test_desfazer_o_que_ja_esta_igual_avisa(self):
        self.put(REGRAS, regras(('vinculo', '0105', 'CONTRATO')))
        id_ = self.lista()[0]['id']
        self.cliente().post(f'/api/alteracoes/{id_}/desfazer', headers=self.com(self.tk))
        r = self.cliente().post(f'/api/alteracoes/{id_}/desfazer', headers=self.com(self.tk))
        self.assertEqual(r.status_code, 400)

    def test_historico_tem_teto(self):
        with mock.patch.object(self.srv, 'HISTORICO_MAX', 5):
            for i in range(9):
                self.put(REGRAS, regras(('vinculo', f'01{i:02d}', 'CONTRATO')))
            self.assertEqual(len(self.lista()), 5)

    def test_valor_estranho_nao_impede_de_salvar(self):
        self.put(REGRAS, 'isto não é json')
        self.assertEqual(self.lista()[0]['resumo'], 'Alterou')


class Renovacao(ComAdmin):
    def ver(self):
        r = self.cliente().get('/api/renovacao', headers=self.com(self.tk))
        self.assertEqual(r.status_code, 200)
        return r.json

    def test_sem_token_e_sem_data_nao_sabe(self):
        with mock.patch.dict('os.environ', {}, clear=False):
            import os
            os.environ.pop('API_TOKEN', None)
            r = self.ver()
        self.assertIsNone(r['expira'])
        self.assertIsNone(r['dias'])
        self.assertEqual(r['api'], 'sem token')

    def test_renovei_hoje_da_um_mes(self):
        hoje = self.srv.hoje_local().date()
        r = self.cliente().post('/api/renovacao', json={}, headers=self.com(self.tk)).json
        self.assertEqual(r['fonte'], 'informada')
        self.assertEqual(r['renovadoPor'], 'chefe')
        self.assertTrue(28 <= r['dias'] <= 31, r)
        self.assertEqual(r['renovadoEm'], hoje.isoformat())

    def test_data_antiga_ou_futura_recusada(self):
        hoje = self.srv.hoje_local().date()
        for d in (hoje + timedelta(days=1), hoje - timedelta(days=60), 'ontem'):
            r = self.cliente().post('/api/renovacao', json={'data': str(d)}, headers=self.com(self.tk))
            self.assertEqual(r.status_code, 400, d)

    def test_data_informada_ha_25_dias_avisa(self):
        d = self.srv.hoje_local().date() - timedelta(days=25)
        r = self.cliente().post('/api/renovacao', json={'data': d.isoformat()}, headers=self.com(self.tk)).json
        self.assertLessEqual(r['dias'], r['avisarDias'])

    def test_so_admin(self):
        self.assertEqual(self.cliente().get('/api/renovacao', headers=self.com(self.tk_ana)).status_code, 403)
        self.assertEqual(self.cliente().post('/api/renovacao', json={}, headers=self.com(self.tk_ana)).status_code, 403)

    def test_le_a_data_da_api_do_pythonanywhere(self):
        pedidos = []

        class Resp:
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def read(self): return json.dumps({'domain_name': 'marcelonunes.pythonanywhere.com', 'expiry': '2027-01-10'}).encode()

        def abrir(req, timeout):
            pedidos.append(req)
            return Resp()
        with mock.patch.dict('os.environ', {'API_TOKEN': 'tk', 'PYTHONANYWHERE_USERNAME': 'MarceloNunes'}), \
                mock.patch('urllib.request.urlopen', abrir):
            self.srv._expiracao_cache.clear()
            r = self.ver()
            self.ver()  # a segunda vem do cache
        self.assertEqual(r['expira'], '2027-01-10')
        self.assertEqual(r['fonte'], 'pythonanywhere')
        self.assertEqual(len(pedidos), 1)
        self.assertEqual(pedidos[0].full_url, 'https://www.pythonanywhere.com/api/v0/user/MarceloNunes/webapps/marcelonunes.pythonanywhere.com/')
        self.assertEqual(pedidos[0].get_header('Authorization'), 'Token tk')
        self.assertEqual(r['painel'], 'https://www.pythonanywhere.com/user/MarceloNunes/webapps/')

    def test_api_fora_do_ar_usa_a_data_informada(self):
        self.cliente().post('/api/renovacao', json={}, headers=self.com(self.tk))
        with mock.patch.dict('os.environ', {'API_TOKEN': 'tk'}), mock.patch('urllib.request.urlopen', side_effect=OSError('rede')):
            self.srv._expiracao_cache.clear()
            r = self.ver()
        self.assertEqual(r['fonte'], 'informada')
        self.assertIn('falhou', r['api'])

    def test_mais_um_mes(self):
        f = self.srv.mais_um_mes
        self.assertEqual(f(datetime(2027, 1, 31)), datetime(2027, 2, 28))
        self.assertEqual(f(datetime(2026, 12, 11)), datetime(2027, 1, 11))

    def test_restaurar_mantem_a_data_de_hoje(self):
        nome = self.srv.fazer_copia(com_hora=True)
        self.cliente().post('/api/renovacao', json={}, headers=self.com(self.tk))
        with mock.patch('builtins.print'):
            self.srv.restaurar(str(self.srv.COPIAS / nome))
        with closing(sqlite3.connect(self.srv.BANCO)) as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM ajustes").fetchone()[0], 1)
