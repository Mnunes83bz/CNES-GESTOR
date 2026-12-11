"""Testes do servidor (servidor/flask_app.py): login, sessões e envio de extratos.

Rodar:  python3 -m unittest discover -s testes/servidor -v   (precisa do Flask instalado)
Cada teste usa uma cópia do servidor numa pasta temporária, com banco próprio.
"""
from __future__ import annotations

import gzip
import importlib.util
import os
import shutil
import sqlite3
import sys
import tempfile
import threading
import unittest
from contextlib import closing
from pathlib import Path
from unittest import mock

RAIZ = Path(__file__).resolve().parents[2]
SENHA = 'SenhaBoa123'
H = {'X-CNES': '1'}


def carregar_servidor(pasta: Path):
    shutil.copy(RAIZ / 'servidor' / 'flask_app.py', pasta / 'flask_app.py')
    spec = importlib.util.spec_from_file_location(f'flask_app_{id(pasta)}', pasta / 'flask_app.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.app.config['TESTING'] = True
    return mod


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.srv = carregar_servidor(self.tmp)
        from werkzeug.security import generate_password_hash
        with closing(sqlite3.connect(self.srv.BANCO)) as c, c:
            for login, ativo in (('ana', 1), ('bia', 0)):
                c.execute('INSERT INTO usuarios (login,nome,hash,admin,ativo,trocar_senha,criado_em) VALUES (?,?,?,0,?,0,?)',
                          (login, login.title(), generate_password_hash(SENHA), ativo, '2026-01-01'))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def cliente(self):
        return self.srv.app.test_client()

    def entrar(self, cliente, senha=SENHA, login='ana', ip='10.0.0.1'):
        return cliente.post('/api/entrar', json={'login': login, 'senha': senha}, headers={**H, 'X-Real-IP': ip})

    def token(self, **kw) -> str:
        r = self.entrar(self.cliente(), **kw)
        self.assertEqual(r.status_code, 200)
        return r.json['token']

    def com(self, token: str) -> dict:
        return {**H, 'Authorization': f'Bearer {token}'}

    def quem(self, token: str):
        return self.cliente().get('/api/eu', headers=self.com(token)).json['usuario']

    def tentativas(self) -> int:
        with closing(sqlite3.connect(self.srv.BANCO)) as c, c:
            return c.execute('SELECT COUNT(*) FROM tentativas').fetchone()[0]


class Bloqueio(Base):
    def test_senha_certa_de_outro_ip_entra_mesmo_com_login_bloqueado_em_um_ip(self):
        c = self.cliente()
        for _ in range(self.srv.TENTATIVAS_MAX):
            self.assertEqual(self.entrar(c, 'errada', ip='1.1.1.1').status_code, 401)
        self.assertEqual(self.entrar(c, 'errada', ip='1.1.1.1').status_code, 429)
        self.assertEqual(self.entrar(c, ip='1.1.1.1').status_code, 429)  # neste IP, segue bloqueado
        self.assertEqual(self.entrar(self.cliente(), ip='2.2.2.2').status_code, 200)

    def test_colegas_no_mesmo_ip_nao_se_bloqueiam(self):
        c = self.cliente()
        for _ in range(self.srv.TENTATIVAS_MAX):
            self.entrar(c, 'errada', login='bia', ip='3.3.3.3')
        self.assertEqual(self.entrar(c, ip='3.3.3.3').status_code, 200)

    def test_limite_por_ip_vale_para_varios_logins(self):
        c = self.cliente()
        for i in range(self.srv.TENTATIVAS_MAX_IP):
            self.entrar(c, 'errada', login=f'x{i}', ip='4.4.4.4')
        self.assertEqual(self.entrar(c, ip='4.4.4.4').status_code, 429)

    def test_senha_certa_nao_deixa_tentativa_registrada(self):
        c = self.cliente()
        self.entrar(c, 'errada')
        self.assertEqual(self.tentativas(), 2)  # login+IP e IP
        self.assertEqual(self.entrar(c).status_code, 200)
        # sobra só a do IP (a de login+IP é perdoada; a desta entrada foi apagada)
        self.assertEqual(self.tentativas(), 1)

    def test_pedidos_em_paralelo_nao_passam_do_limite(self):
        n, codigos, trava = 24, [], threading.Lock()
        largada = threading.Barrier(n)

        def tentar():
            c = self.cliente()
            largada.wait()
            r = self.entrar(c, 'errada', ip='5.5.5.5')
            with trava:
                codigos.append(r.status_code)
        ts = [threading.Thread(target=tentar) for _ in range(n)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        self.assertEqual(codigos.count(401), self.srv.TENTATIVAS_MAX)
        self.assertEqual(codigos.count(429), n - self.srv.TENTATIVAS_MAX)


class TempoConstante(Base):
    def conferidos(self, login):
        with mock.patch.object(self.srv, 'check_password_hash', wraps=self.srv.check_password_hash) as chk:
            self.assertEqual(self.entrar(self.cliente(), login=login).status_code, 401)
        return [a.args[0] for a in chk.call_args_list]

    def test_login_inexistente_confere_contra_hash_falso(self):
        self.assertEqual(self.conferidos('ninguem'), [self.srv.HASH_FALSO])

    def test_login_desativado_confere_contra_hash_falso(self):
        self.assertEqual(self.conferidos('bia'), [self.srv.HASH_FALSO])

    def test_hash_falso_usa_o_mesmo_algoritmo(self):
        with closing(sqlite3.connect(self.srv.BANCO)) as c, c:
            real = c.execute("SELECT hash FROM usuarios WHERE login='ana'").fetchone()[0]
        self.assertEqual(real.split('$')[0], self.srv.HASH_FALSO.split('$')[0])


class Sessao(Base):
    def test_sair_invalida_copia_do_token(self):
        t = self.token()
        self.assertEqual(self.quem(t)['login'], 'ana')
        self.cliente().post('/api/sair', headers=self.com(t))
        self.assertIsNone(self.quem(t))  # quem guardou uma cópia do token não entra mais

    def test_sair_num_computador_nao_derruba_o_outro(self):
        a, b = self.token(), self.token(ip='9.9.9.9')
        self.cliente().post('/api/sair', headers=self.com(a))
        self.assertEqual(self.quem(b)['login'], 'ana')

    def test_trocar_senha_derruba_as_outras_sessoes_e_mantem_esta(self):
        a, b = self.token(), self.token()
        r = self.cliente().post('/api/senha', json={'atual': SENHA, 'nova': 'OutraSenha456'}, headers=self.com(a))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json['token'], a)  # o worker, que guardou o token ao nascer, continua valendo
        self.assertEqual(self.quem(a)['login'], 'ana')
        self.assertIsNone(self.quem(b))

    def test_token_inventado_nao_vale(self):
        self.assertIsNone(self.quem('inventado'))


class SoAdminEnviaBase(Base):
    def meta(self):
        import json
        from urllib.parse import quote
        return quote(json.dumps({'id': 'x', 'nome': 'x.csv', 'caminho': 'x.csv', 'competencias': ['2026-10'], 'tamanhoOriginal': 10}))

    def test_usuario_comum_ve_mas_nao_envia_nem_apaga(self):
        h = self.com(self.token())
        r = self.cliente().post('/api/extratos', data=gzip.compress(b'a;b\n'), headers={**h, 'X-CNES-Meta': self.meta()})
        self.assertEqual(r.status_code, 403)
        self.assertIn('administrador', r.json['erro'])
        self.assertEqual(self.cliente().delete('/api/extratos/x', headers=h).status_code, 403)
        self.assertEqual(self.cliente().delete('/api/extratos', headers=h).status_code, 403)
        self.assertEqual(self.cliente().get('/api/extratos', headers=h).status_code, 200)

    def test_admin_envia_e_todos_veem_a_mesma_base(self):
        with closing(sqlite3.connect(self.srv.BANCO)) as c, c:
            c.execute("UPDATE usuarios SET admin=1 WHERE login='ana'")
            c.execute("UPDATE usuarios SET ativo=1 WHERE login='bia'")
        adm = self.com(self.token())
        r = self.cliente().post('/api/extratos', data=gzip.compress(b'a;b\n'), headers={**adm, 'X-CNES-Meta': self.meta()})
        self.assertEqual(r.status_code, 200)
        with closing(sqlite3.connect(self.srv.BANCO)) as c, c:
            c.execute("UPDATE usuarios SET admin=0 WHERE login='ana'")
        comum = self.com(self.token(login='bia'))
        lista = self.cliente().get('/api/extratos', headers=comum).json['extratos']
        self.assertEqual([e['id'] for e in lista], ['x'])
        self.assertEqual(self.cliente().get('/api/extratos/x/dados', headers=comum).status_code, 200)
        self.assertEqual(self.cliente().delete('/api/extratos/x', headers=adm).status_code, 403)  # ana deixou de ser admin


class Gzip(Base):
    def test_conferir_gzip(self):
        self.assertIsNone(self.srv.conferir_gzip(gzip.compress(b'a;b\n1;2\n')))
        self.assertIn('corrompido', self.srv.conferir_gzip(gzip.compress(b'x' * 1000)[:-8] + b'\0'))
        bomba = gzip.compress(b'\0' * (5 * 1024 * 1024))
        self.assertIn('passa de 4 MB', self.srv.conferir_gzip(bomba, teto=4 * 1024 * 1024))

    def test_envio_acima_do_teto_e_recusado(self):
        import json
        from urllib.parse import quote
        with closing(sqlite3.connect(self.srv.BANCO)) as cx, cx:
            cx.execute("UPDATE usuarios SET admin=1 WHERE login='ana'")
        c, h = self.cliente(), self.com(self.token())
        self.srv.TETO_DESCOMPACTADO = 1024 * 1024
        meta = quote(json.dumps({'id': 'x', 'nome': 'x.csv', 'caminho': 'x.csv', 'competencias': ['2026-10'], 'tamanhoOriginal': 10}))
        r = c.post('/api/extratos', data=gzip.compress(b'\0' * (2 * 1024 * 1024)), headers={**h, 'X-CNES-Meta': meta})
        self.assertEqual(r.status_code, 400)
        self.assertIn('passa de 1 MB', r.json['erro'])
        r = c.post('/api/extratos', data=gzip.compress(b'a;b\n'), headers={**h, 'X-CNES-Meta': meta})
        self.assertEqual(r.status_code, 200)


if __name__ == '__main__':
    unittest.main()
