"""Testes das cópias de segurança do servidor: cópia do dia, quais cópias ficam, download e restauração.

Rodar:  python3 -m unittest discover -s testes/servidor -v
"""
from __future__ import annotations

import gzip
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timedelta
from io import StringIO
from unittest import mock

from werkzeug.security import generate_password_hash

from test_flask_app import SENHA, Base


class Copias(Base):
    def setUp(self):
        super().setUp()
        with closing(sqlite3.connect(self.srv.BANCO)) as c, c:
            c.execute('INSERT INTO usuarios (login,nome,hash,admin,ativo,trocar_senha,criado_em) VALUES (?,?,?,1,1,0,?)',
                      ('chefe', 'Chefe', generate_password_hash(SENHA), '2026-01-01'))
        self.tk = self.token(login='chefe')

    def get(self, url, tk=None):
        return self.cliente().get(url, headers=self.com(tk or self.tk))

    def abrir(self, nome):
        with gzip.open(self.srv.COPIAS / nome) as z:
            dados = z.read()
        arq = self.tmp / 'aberta.sqlite3'
        arq.write_bytes(dados)
        return closing(sqlite3.connect(arq))

    def test_primeiro_acesso_do_dia_faz_a_copia_sem_sessoes(self):
        nomes = [n for n, _ in self.srv.lista_copias()]
        self.assertEqual(len(nomes), 1)
        self.assertRegex(nomes[0], r'^copia-\d{4}-\d{2}-\d{2}\.sqlite3\.gz$')
        with self.abrir(nomes[0]) as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM usuarios').fetchone()[0], 3)
            self.assertEqual(c.execute('SELECT COUNT(*) FROM sessoes').fetchone()[0], 0)
        # outros pedidos no mesmo dia não fazem outra
        self.get('/api/eu'); self.get('/api/eu')
        self.assertEqual(len(self.srv.lista_copias()), 1)

    def test_copia_falhando_nao_derruba_o_site(self):
        self.srv._copia_verificada = ''
        with mock.patch.object(self.srv, 'fazer_copia', side_effect=OSError('disco cheio')), \
                mock.patch.object(self.srv, 'lista_copias', return_value=[]), mock.patch('sys.stderr', StringIO()):
            self.assertEqual(self.get('/api/eu').status_code, 200)

    def test_quais_copias_ficam(self):
        base = datetime(2026, 12, 11, 8, 0)
        copias = [(f'c{i}', base - timedelta(days=i)) for i in range(400)]
        fica = self.srv.escolher_copias(copias)
        self.assertTrue({f'c{i}' for i in range(7)} <= fica)  # os últimos 7 dias
        self.assertNotIn('c8', fica)
        self.assertLessEqual(len(fica), 7 + 4 + 6)
        mais_velha = min(dict(copias)[n] for n in fica)
        self.assertEqual(mais_velha, datetime(2026, 7, 31, 8, 0))  # a do 6º mês (julho)

    def test_rotacao_apaga_as_que_sairam(self):
        self.srv.COPIAS.mkdir(exist_ok=True)
        for i in range(1, 30):
            d = datetime(2026, 12, 10) - timedelta(days=i)
            (self.srv.COPIAS / f'copia-{d:%Y-%m-%d}.sqlite3.gz').write_bytes(b'x')
        self.srv.fazer_copia(com_hora=True)
        self.assertLessEqual(len(self.srv.lista_copias()), 7 + 4 + 6)
        self.assertTrue((self.srv.COPIAS / 'copia-2026-12-09.sqlite3.gz').exists())
        self.assertFalse((self.srv.COPIAS / 'copia-2026-11-20.sqlite3.gz').exists())

    def test_so_admin_lista_e_baixa(self):
        tk_ana = self.token(login='ana')
        for url in ('/api/copias', f'/api/copias/{self.srv.lista_copias()[0][0]}'):
            self.assertEqual(self.get(url, tk_ana).status_code, 403, url)
        self.assertEqual(self.cliente().post('/api/copias', headers=self.com(tk_ana)).status_code, 403)

    def test_admin_faz_lista_e_baixa(self):
        r = self.cliente().post('/api/copias', headers=self.com(self.tk))
        self.assertEqual(r.status_code, 200)
        lst = self.get('/api/copias').json
        self.assertEqual(len(lst['copias']), 2)
        self.assertIsNone(lst['ultimaBaixada'])
        r = self.get(f"/api/copias/{r.json['nome']}")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data[:2], b'\x1f\x8b')
        self.assertIsNotNone(self.get('/api/copias').json['ultimaBaixada'])
        self.assertEqual(self.get('/api/copias/..%2Fcnes_gestor.sqlite3').status_code, 404)
        self.assertEqual(self.get('/api/copias/nada.gz').status_code, 404)

    def test_restaurar_volta_usuarios_e_mantem_extratos_de_hoje(self):
        nome = self.srv.lista_copias()[0][0]
        with closing(sqlite3.connect(self.srv.BANCO)) as c, c:
            c.execute("DELETE FROM usuarios WHERE login='ana'")
            c.execute("INSERT INTO extratos VALUES ('e1','x.csv','x','[\"2026-10\"]','2026-10',1,1,'a.gz','2026-12-11','chefe')")
        with mock.patch('sys.stdout', StringIO()):
            self.srv.restaurar(nome)
        with closing(sqlite3.connect(self.srv.BANCO)) as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM usuarios WHERE login='ana'").fetchone()[0], 1)
            self.assertEqual(c.execute('SELECT COUNT(*) FROM extratos').fetchone()[0], 1)
            self.assertEqual(c.execute('SELECT COUNT(*) FROM sessoes').fetchone()[0], 0)
        self.assertEqual(self.get('/api/eu').json['usuario'], None)  # todos entram de novo
        self.assertEqual(len(self.srv.lista_copias()), 2)  # guardou o estado de antes

    def test_restaurar_recusa_arquivo_estranho(self):
        ruim = self.tmp / 'ruim.sqlite3.gz'
        ruim.write_bytes(gzip.compress(b'nao sou banco'))
        antes = self.srv.BANCO.read_bytes()
        for arq in (str(ruim), 'nao-existe.gz'):
            with self.assertRaises(SystemExit):
                self.srv.restaurar(arq)
        self.assertEqual(self.srv.BANCO.read_bytes(), antes)


class MesmoMinuto(Copias):
    def test_duas_copias_no_mesmo_minuto_nao_se_apagam(self):
        with mock.patch.object(self.srv, 'hoje_local', return_value=datetime(2026, 12, 11, 9, 30, 15, tzinfo=self.srv.FUSO)):
            a = self.srv.fazer_copia(com_hora=True)
            b = self.srv.fazer_copia(com_hora=True)
        self.assertEqual(a, 'copia-2026-12-11-0930.sqlite3.gz')
        self.assertEqual(b, 'copia-2026-12-11-093015.sqlite3.gz')
        nomes = [n for n, _ in self.srv.lista_copias()]
        self.assertIn(a, nomes)
        self.assertIn(b, nomes)
        self.assertEqual(nomes[0], b)  # a com segundos é a mais nova
