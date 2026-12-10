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
    os.environ['CNES_DEV'] = '1'  # cookie sem Secure, para o cliente de teste (http)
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
    def test_sair_invalida_copia_do_cookie(self):
        c = self.cliente()
        self.assertEqual(self.entrar(c).status_code, 200)
        cookie = c.get_cookie('cnes_sessao').value
        copia = self.cliente()
        copia.set_cookie('cnes_sessao', cookie)
        self.assertEqual(copia.get('/api/eu').json['usuario']['login'], 'ana')
        c.post('/api/sair', headers=H)
        self.assertIsNone(copia.get('/api/eu').json['usuario'])

    def test_sair_num_computador_nao_derruba_o_outro(self):
        a, b = self.cliente(), self.cliente()
        self.entrar(a)
        self.entrar(b, ip='9.9.9.9')
        a.post('/api/sair', headers=H)
        self.assertEqual(b.get('/api/eu').json['usuario']['login'], 'ana')

    def test_trocar_senha_derruba_as_outras_sessoes_e_mantem_esta(self):
        a, b = self.cliente(), self.cliente()
        self.entrar(a)
        self.entrar(b)
        r = a.post('/api/senha', json={'atual': SENHA, 'nova': 'OutraSenha456'}, headers=H)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(a.get('/api/eu').json['usuario']['login'], 'ana')
        self.assertIsNone(b.get('/api/eu').json['usuario'])

    def test_cookie_do_formato_antigo_nao_vale(self):
        c = self.cliente()
        with c.session_transaction() as s:
            s['uid'], s['v'] = 1, 1
        self.assertIsNone(c.get('/api/eu').json['usuario'])


class Gzip(Base):
    def test_conferir_gzip(self):
        self.assertIsNone(self.srv.conferir_gzip(gzip.compress(b'a;b\n1;2\n')))
        self.assertIn('corrompido', self.srv.conferir_gzip(gzip.compress(b'x' * 1000)[:-8] + b'\0'))
        bomba = gzip.compress(b'\0' * (5 * 1024 * 1024))
        self.assertIn('passa de 4 MB', self.srv.conferir_gzip(bomba, teto=4 * 1024 * 1024))

    def test_envio_acima_do_teto_e_recusado(self):
        import json
        from urllib.parse import quote
        c = self.cliente()
        self.entrar(c)
        self.srv.TETO_DESCOMPACTADO = 1024 * 1024
        meta = quote(json.dumps({'id': 'x', 'nome': 'x.csv', 'caminho': 'x.csv', 'competencias': ['2026-10'], 'tamanhoOriginal': 10}))
        r = c.post('/api/extratos', data=gzip.compress(b'\0' * (2 * 1024 * 1024)), headers={**H, 'X-CNES-Meta': meta})
        self.assertEqual(r.status_code, 400)
        self.assertIn('passa de 1 MB', r.json['erro'])
        r = c.post('/api/extratos', data=gzip.compress(b'a;b\n'), headers={**H, 'X-CNES-Meta': meta})
        self.assertEqual(r.status_code, 200)


if __name__ == '__main__':
    unittest.main()
