"""Padrão da rede (tela Redistribuição): só administrador muda, valor validado, resumo no histórico.

Rodar:  python3 -m unittest discover -s testes/servidor -v
"""
from __future__ import annotations

import json

from test_alteracoes import ComAdmin

PADROES = 'cnesGestor.padroes.v1'


def padroes(validado=False, **cats):
    return json.dumps({'padroes': {'validado': validado, 'itens': [{'situacao': 'EAP 30h', 'categorias': cats or {'MEDICO': 3}, 'chMin': 390}]},
                       'salvoEm': '2026-12-11', 'motivo': 'teste'})


class Padroes(ComAdmin):
    def test_usuario_comum_nao_muda(self):
        r = self.cliente().put(f'/api/config/{PADROES}', json={'valor': padroes()}, headers=self.com(self.tk_ana))
        self.assertEqual(r.status_code, 403)
        self.assertIsNone(self.config(PADROES))

    def test_admin_muda_e_o_historico_resume(self):
        self.put(PADROES, padroes(MEDICO=3, ENFERMEIRO=3), tk=self.tk)
        self.put(PADROES, padroes(True, MEDICO=2, ENFERMEIRO=3), tk=self.tk)
        a = self.lista()
        self.assertEqual(a[0]['oque'], 'Padrão da rede')
        self.assertIn('EAP 30h: 2 médico', a[0]['resumo'])
        self.assertIn('validado pela GTIR', a[0]['resumo'])

    def test_recusa_valor_invalido(self):
        for v in ('nada', json.dumps({'padroes': {'validado': False, 'itens': [{'situacao': 'X', 'categorias': {'XPTO': 1}}]}}),
                  json.dumps({'padroes': {'validado': False, 'itens': [{'situacao': 'X', 'categorias': {'MEDICO': 1}, 'chMin': -5}]}})):
            r = self.cliente().put(f'/api/config/{PADROES}', json={'valor': v}, headers=self.com(self.tk))
            self.assertEqual(r.status_code, 400, v)
