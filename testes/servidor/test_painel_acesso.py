"""Testes do painel de controle de acesso (janela Equipe): sessões, bloqueios, histórico e ações por pessoa.

Rodar:  python3 -m unittest discover -s testes/servidor -v
"""
from __future__ import annotations

import sqlite3
import unittest
from contextlib import closing

from werkzeug.security import generate_password_hash

from test_flask_app import SENHA, Base


class Painel(Base):
    def setUp(self):
        super().setUp()
        with closing(sqlite3.connect(self.srv.BANCO)) as c, c:
            c.execute('INSERT INTO usuarios (login,nome,hash,admin,ativo,trocar_senha,criado_em) VALUES (?,?,?,1,1,0,?)',
                      ('chefe', 'Chefe', generate_password_hash(SENHA), '2026-01-01'))
        self.adm = self.cliente()
        self.tk = self.token(login='chefe', ip='10.9.9.9')

    def get(self, url):
        return self.adm.get(url, headers={**self.com(self.tk), 'X-Real-IP': '10.9.9.9'})

    def post(self, url, json=None):
        return self.adm.post(url, json=json or {}, headers={**self.com(self.tk), 'X-Real-IP': '10.9.9.9'})

    def test_sessoes_mostram_ip_e_podem_ser_encerradas(self):
        tk_ana = self.token(login='ana', ip='200.1.2.3')
        r = self.get('/api/sessoes')
        self.assertEqual(r.status_code, 200)
        ana = next(s for s in r.json['sessoes'] if s['login'] == 'ana')
        self.assertEqual(ana['ip'], '200.1.2.3')
        self.assertEqual(len(ana['id']), 16)
        minha = next(s for s in r.json['sessoes'] if s['login'] == 'chefe')
        self.assertTrue(minha['esta'])
        # não encerra a própria sessão por aqui
        self.assertEqual(self.post(f"/api/sessoes/{minha['id']}/encerrar").status_code, 400)
        self.assertEqual(self.post(f"/api/sessoes/{ana['id']}/encerrar").status_code, 200)
        self.assertEqual(self.cliente().get('/api/extratos', headers=self.com(tk_ana)).status_code, 401)
        self.assertEqual(self.post('/api/sessoes/xyz/encerrar').status_code, 400)

    def test_equipe_nao_ve_o_painel(self):
        tk_ana = self.token(login='ana')
        c = self.cliente()
        for url in ('/api/sessoes', '/api/bloqueios', '/api/registro'):
            self.assertEqual(c.get(url, headers=self.com(tk_ana)).status_code, 403, url)
        self.assertEqual(c.post('/api/bloqueios/desbloquear', json={'chave': 'ip:1.1.1.1'}, headers=self.com(tk_ana)).status_code, 403)

    def test_bloqueio_aparece_e_desbloqueia(self):
        c = self.cliente()
        for _ in range(self.srv.TENTATIVAS_MAX):
            self.entrar(c, senha='errada', ip='10.0.0.7')
        self.assertEqual(self.entrar(c, ip='10.0.0.7').status_code, 429)
        bs = self.get('/api/bloqueios').json['bloqueios']
        b = next(x for x in bs if x['login'] == 'ana')
        self.assertTrue(b['bloqueado'])
        self.assertEqual((b['ip'], b['tentativas']), ('10.0.0.7', self.srv.TENTATIVAS_MAX))
        ana = next(u for u in self.get('/api/usuarios').json['usuarios'] if u['login'] == 'ana')
        self.assertTrue(ana['bloqueado'])
        self.assertEqual(self.post('/api/bloqueios/desbloquear', {'chave': b['chave']}).status_code, 200)
        self.assertEqual(self.entrar(c, ip='10.0.0.7').status_code, 200)
        self.assertEqual(self.post('/api/bloqueios/desbloquear', {'chave': 'qualquer'}).status_code, 400)

    def test_nova_senha_desbloqueia_e_obriga_troca(self):
        c = self.cliente()
        for _ in range(self.srv.TENTATIVAS_MAX):
            self.entrar(c, senha='errada', ip='10.0.0.8')
        r = self.post('/api/usuarios/ana', {'acao': 'novaSenha'})
        prov = r.json['senhaProvisoria']
        r = self.entrar(c, senha=prov, ip='10.0.0.8')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json['usuario']['trocarSenha'])

    def test_encerrar_sessoes_de_uma_pessoa(self):
        tk1, tk2 = self.token(login='ana', ip='1.1.1.1'), self.token(login='ana', ip='2.2.2.2')
        ana = next(u for u in self.get('/api/usuarios').json['usuarios'] if u['login'] == 'ana')
        self.assertEqual(ana['conectado'], 2)
        self.assertEqual(ana['ultimoIp'], '2.2.2.2')
        self.assertEqual(self.post('/api/usuarios/ana', {'acao': 'encerrarSessoes'}).status_code, 200)
        for tk in (tk1, tk2):
            self.assertEqual(self.cliente().get('/api/extratos', headers=self.com(tk)).status_code, 401)
        # e a pessoa pode entrar de novo
        self.token(login='ana')

    def test_nao_age_sobre_si_mesmo(self):
        for acao in ('novaSenha', 'encerrarSessoes', 'desativar', 'tirarAdmin'):
            self.assertEqual(self.post('/api/usuarios/chefe', {'acao': acao}).status_code, 400, acao)

    def test_historico_com_ip_e_filtro(self):
        self.entrar(self.cliente(), senha='errada', ip='77.7.7.7')
        self.token(login='ana', ip='88.8.8.8')
        self.post('/api/usuarios/ana', {'acao': 'desativar'})
        reg = self.get('/api/registro?login=ana').json['registro']
        acoes = [(r['acao'], r['login'], r['ip']) for r in reg]
        self.assertIn(('login recusado', 'ana', '77.7.7.7'), acoes)
        self.assertIn(('entrou', 'ana', '88.8.8.8'), acoes)
        self.assertIn(('desativar', 'chefe', '10.9.9.9'), acoes)  # ação do admin sobre a ana também aparece
        self.assertFalse(any(r['login'] == 'chefe' and r['acao'] == 'entrou' for r in reg))

    def test_banco_antigo_ganha_colunas_novas(self):
        import shutil
        import tempfile
        from pathlib import Path
        from test_flask_app import carregar_servidor
        pasta = Path(tempfile.mkdtemp())
        try:
            with closing(sqlite3.connect(pasta / 'cnes_gestor.sqlite3')) as c, c:
                c.executescript("""
                CREATE TABLE usuarios (id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, nome TEXT NOT NULL, hash TEXT NOT NULL,
                  admin INTEGER NOT NULL DEFAULT 0, ativo INTEGER NOT NULL DEFAULT 1, trocar_senha INTEGER NOT NULL DEFAULT 1,
                  versao INTEGER NOT NULL DEFAULT 1, criado_em TEXT NOT NULL, ultimo_acesso TEXT);
                CREATE TABLE sessoes (hash TEXT PRIMARY KEY, uid INTEGER NOT NULL, versao INTEGER NOT NULL, expira REAL NOT NULL);
                CREATE TABLE registro (quando TEXT NOT NULL, login TEXT, acao TEXT NOT NULL, detalhe TEXT);
                INSERT INTO registro VALUES ('2026-12-10T18:56:00+00:00','marcelo','entrou','1.2.3.4');""")
            srv = carregar_servidor(pasta)
            with closing(sqlite3.connect(srv.BANCO)) as c:
                self.assertIn('ultimo_ip', {r[1] for r in c.execute('PRAGMA table_info(usuarios)')})
                self.assertIn('visto', {r[1] for r in c.execute('PRAGMA table_info(sessoes)')})
                self.assertIn('ip', {r[1] for r in c.execute('PRAGMA table_info(registro)')})
                self.assertEqual(c.execute('SELECT COUNT(*) FROM registro').fetchone()[0], 1)
        finally:
            shutil.rmtree(pasta, ignore_errors=True)


if __name__ == '__main__':
    unittest.main()
