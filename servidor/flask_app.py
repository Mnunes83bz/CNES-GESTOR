"""CNES Gestor online: servidor da equipe (Flask + SQLite), feito para o PythonAnywhere gratuito.

O servidor só guarda e entrega. Todo o processamento continua no navegador de quem usa,
porque o plano gratuito tem pouca CPU. O que fica aqui:
  - os extratos importados, compactados (gzip), um arquivo por extrato em dados/;
  - as configurações compartilhadas (regras da GTIR, Regional_TAB, recorte, logotipo, modelos);
  - os usuários da equipe e um registro de acessos;
  - cópias de segurança diárias do banco (usuários, configurações, regras), em backups/.

A tela fica no GitHub Pages e fala com este servidor por HTTPS, com um token de sessão
(cabeçalho Authorization). Só quem entrou com usuário e senha recebe dados.
Primeiro administrador:  python3 flask_app.py criar-admin <login> "<Nome>"
Cópia de segurança agora:  python3 flask_app.py copia
Voltar para uma cópia:     python3 flask_app.py restaurar backups/<arquivo>.sqlite3.gz
"""
from __future__ import annotations

import gzip
import hashlib
import io
import json
import os
import re
import secrets
import sqlite3
import sys
import time
from contextlib import closing
from datetime import datetime, timedelta, timezone
from functools import wraps
from pathlib import Path
from urllib.parse import unquote

from flask import Flask, Response, abort, g, jsonify, redirect, request, send_file
from werkzeug.security import check_password_hash, generate_password_hash

PASTA = Path(__file__).resolve().parent
DADOS = PASTA / 'dados'
BANCO = PASTA / 'cnes_gestor.sqlite3'
PAGINA = PASTA / 'index.html'
COPIAS = PASTA / 'backups'
# Limite do que os extratos podem ocupar. O plano gratuito tem 512 MB para tudo;
# o resto fica para o código, o banco e folga. Passou disso, sai a competência mais antiga.
LIMITE_BYTES = int(os.environ.get('CNES_LIMITE_MB', '400')) * 1024 * 1024
MAX_ENVIO = 60 * 1024 * 1024
# Teto do extrato descompactado. O maior extrato real (OUT/2026) tem 53 MB; o teto deixa folga
# para a rede crescer, mas recusa um gzip "bomba" que viraria gigabytes ao descompactar.
# O navegador usa o mesmo teto (src/app/guardar.ts, TETO_DESCOMPACTADO).
TETO_DESCOMPACTADO = int(os.environ.get('CNES_TETO_EXTRATO_MB', '200')) * 1024 * 1024
CHAVES_CONFIG = {
    'cnesGestor.regional.v1', 'cnesGestor.regras.v1', 'cnesGestor.regras.backup.v1',
    'cnesGestor.modelos.v1', 'cnesGestor.logo.v1', 'cnesGestor.rede.v1', 'cnesGestor.rede.backup.v1',
}
RE_LOGIN = re.compile(r'^[a-z0-9._-]{3,40}$')
# Logotipo e modelos de relatório viram HTML no navegador de toda a equipe: o servidor só aceita
# o formato esperado (a interface valida de novo ao ler).
RE_LOGO = re.compile(r'data:image/(png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}')
RE_ID_CAMPO = re.compile(r'[A-Za-z]{1,40}')


def _ids(v) -> bool:
    return isinstance(v, list) and all(isinstance(x, str) and RE_ID_CAMPO.fullmatch(x) for x in v)


def config_valida(chave: str, valor: str) -> bool:
    if chave == 'cnesGestor.logo.v1':
        return len(valor) <= 600_000 and RE_LOGO.fullmatch(valor) is not None
    if chave == 'cnesGestor.modelos.v1':
        try:
            ms = json.loads(valor)
        except ValueError:
            return False
        if not isinstance(ms, list):
            return False
        for m in ms:
            if not isinstance(m, dict) or not isinstance(m.get('nome'), str):
                return False
            if not _ids(m.get('linhas')) or not _ids(m.get('colunas')):
                return False
            if not isinstance(m.get('medida'), str) or not RE_ID_CAMPO.fullmatch(m['medida']):
                return False
            if 'outrasMedidas' in m and not _ids(m['outrasMedidas']):
                return False
            f = m.get('filtros', {})
            if not isinstance(f, dict) or not _ids(list(f)):
                return False
            if not all(isinstance(vs, list) and all(isinstance(x, str) for x in vs) for vs in f.values()):
                return False
    return True
RE_COMP = re.compile(r'^\d{4}-\d{2}$')
# Senhas erradas em 15 minutos: 8 para o mesmo login vindo do mesmo IP. O limite só por IP é mais alto
# porque a equipe pode sair para a internet pelo mesmo IP da prefeitura: um colega errando a senha
# não pode bloquear os outros. Ninguém consegue travar a conta de outra pessoa de outro IP.
TENTATIVAS_MAX, TENTATIVAS_MAX_IP, TENTATIVAS_JANELA = 8, 40, 15 * 60


def agora() -> str:
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


# Sites que podem usar este servidor (a tela publicada no GitHub Pages). Separe vários por vírgula.
ORIGENS = {o.strip().rstrip('/') for o in os.environ.get('CNES_ORIGENS', 'https://mnunes83bz.github.io').split(',') if o.strip()}
# Para onde mandar quem abrir o endereço do servidor direto no navegador.
PAGINA_PUBLICADA = os.environ.get('CNES_PAGINA', 'https://mnunes83bz.github.io/CNES-GESTOR/')
VALIDADE_SESSAO = 12 * 3600

app = Flask(__name__)
app.config.update(MAX_CONTENT_LENGTH=MAX_ENVIO)

# ---------------------------------------------------------------- banco

ESQUEMA = """
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, nome TEXT NOT NULL, hash TEXT NOT NULL,
  admin INTEGER NOT NULL DEFAULT 0, ativo INTEGER NOT NULL DEFAULT 1, trocar_senha INTEGER NOT NULL DEFAULT 1,
  versao INTEGER NOT NULL DEFAULT 1, criado_em TEXT NOT NULL, ultimo_acesso TEXT);
CREATE TABLE IF NOT EXISTS extratos (
  id TEXT PRIMARY KEY, nome TEXT NOT NULL, caminho TEXT NOT NULL, competencias TEXT NOT NULL,
  comp_max TEXT NOT NULL, tamanho_original INTEGER NOT NULL, tamanho INTEGER NOT NULL,
  arquivo TEXT NOT NULL, importado_em TEXT NOT NULL, enviado_por TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY, valor TEXT NOT NULL, atualizado_em TEXT NOT NULL, por TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessoes (hash TEXT PRIMARY KEY, uid INTEGER NOT NULL, versao INTEGER NOT NULL, expira REAL NOT NULL,
  ip TEXT, criada REAL, visto REAL);
CREATE TABLE IF NOT EXISTS tentativas (chave TEXT NOT NULL, quando REAL NOT NULL);
CREATE TABLE IF NOT EXISTS registro (quando TEXT NOT NULL, login TEXT, acao TEXT NOT NULL, detalhe TEXT, ip TEXT);
"""

# Colunas que entraram depois da primeira versão: num banco que já existe (o do PythonAnywhere),
# CREATE TABLE IF NOT EXISTS não mexe na tabela, então elas são acrescentadas aqui.
COLUNAS_NOVAS = {
    'usuarios': {'ultimo_ip': 'TEXT'},
    'sessoes': {'ip': 'TEXT', 'criada': 'REAL', 'visto': 'REAL'},
    'registro': {'ip': 'TEXT'},
}


def db() -> sqlite3.Connection:
    if 'db' not in g:
        g.db = sqlite3.connect(BANCO, timeout=20)
        g.db.row_factory = sqlite3.Row
        g.db.execute('PRAGMA foreign_keys=ON')
    return g.db


@app.teardown_appcontext
def fechar(_exc):
    c = g.pop('db', None)
    if c is not None:
        c.close()


def iniciar_banco() -> None:
    DADOS.mkdir(exist_ok=True)
    iniciar_banco_em(BANCO)


def iniciar_banco_em(arquivo: Path) -> None:
    with closing(sqlite3.connect(arquivo)) as c, c:
        c.executescript(ESQUEMA)
        for tabela, colunas in COLUNAS_NOVAS.items():
            tem = {r[1] for r in c.execute(f'PRAGMA table_info({tabela})')}
            for nome, tipo in colunas.items():
                if nome not in tem:
                    c.execute(f'ALTER TABLE {tabela} ADD COLUMN {nome} {tipo}')


def registrar(acao: str, detalhe: str = '', login: str | None = None) -> None:
    db().execute('INSERT INTO registro (quando,login,acao,detalhe,ip) VALUES (?,?,?,?,?)',
                 (agora(), login or (g.get('usuario') or {}).get('login'), acao, detalhe[:500], ip()))
    # o registro guarda só os últimos 180 dias
    db().execute("DELETE FROM registro WHERE quando < ?", ((datetime.now(timezone.utc) - timedelta(days=180)).isoformat(),))
    db().commit()


iniciar_banco()

# ---------------------------------------------------------------- segurança


@app.after_request
def cabecalhos(r: Response) -> Response:
    origem = request.headers.get('Origin', '').rstrip('/')
    if origem in ORIGENS:
        r.headers['Access-Control-Allow-Origin'] = origem
        r.headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type, X-CNES, X-CNES-Meta'
        r.headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE'
        r.headers['Access-Control-Max-Age'] = '600'
        r.headers['Vary'] = 'Origin'
    r.headers['X-Content-Type-Options'] = 'nosniff'
    r.headers['Referrer-Policy'] = 'no-referrer'
    r.headers['X-Frame-Options'] = 'DENY'
    r.headers['Strict-Transport-Security'] = 'max-age=31536000'
    r.headers['Content-Security-Policy'] = (
        "default-src 'self'; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob: data:; "
        "frame-src 'self' blob:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
    if request.path.startswith('/api/'):
        r.headers['Cache-Control'] = 'no-store'
    return r


@app.before_request
def carregar_usuario():
    g.usuario, g.sessao, g.token = None, None, None
    if request.method == 'OPTIONS':  # consulta prévia do navegador (CORS): só os cabeçalhos
        return Response(status=204)
    # Sessão por token (cabeçalho Authorization), não por cookie: a tela fica em outro site (GitHub Pages).
    # O banco guarda só o hash do token; a sessão vale enquanto a linha estiver na tabela sessoes.
    # "Sair" apaga a linha, então uma cópia do token deixa de valer na hora.
    auth = request.headers.get('Authorization', '')
    if auth.startswith('Bearer '):
        token = auth[7:].strip()
        h = hash_sessao(token)
        s = db().execute('SELECT * FROM sessoes WHERE hash=? AND expira>?', (h, time.time())).fetchone()
        u = s and db().execute('SELECT * FROM usuarios WHERE id=?', (s['uid'],)).fetchone()
        if u and u['ativo'] and u['versao'] == s['versao']:
            g.usuario, g.sessao, g.token = dict(u), h, token
            if (s['visto'] or 0) < time.time() - 60:  # "visto por último", gravado no máximo uma vez por minuto
                db().execute('UPDATE sessoes SET visto=? WHERE hash=?', (time.time(), h))
                db().commit()
    # Proteção contra CSRF: toda escrita precisa do cabeçalho que só a própria página envia.
    if request.method not in ('GET', 'HEAD', 'OPTIONS') and request.headers.get('X-CNES') != '1':
        abort(403)


def exige_login(f):
    @wraps(f)
    def w(*a, **k):
        if not g.usuario:
            return jsonify(erro='Entre com seu usuário e senha.'), 401
        if g.usuario['trocar_senha'] and f.__name__ not in ('trocar_senha', 'eu', 'sair'):
            return jsonify(erro='Troque a senha provisória antes de continuar.', trocarSenha=True), 403
        return f(*a, **k)
    return w


def exige_admin(f):
    @wraps(f)
    @exige_login
    def w(*a, **k):
        if not g.usuario['admin']:
            return jsonify(erro='Só um administrador pode fazer isso.'), 403
        return f(*a, **k)
    return w


def senha_valida(s: str) -> str | None:
    if len(s) < 10:
        return 'A senha precisa ter pelo menos 10 caracteres.'
    if s.lower() == s or s.upper() == s or not any(ch.isdigit() for ch in s):
        return 'Use letras maiúsculas, minúsculas e pelo menos um número.'
    return None


def reservar_tentativa(login: str, ip_: str) -> list[int] | None:
    """Conta e registra a tentativa numa única transação, antes de conferir a senha.

    BEGIN IMMEDIATE trava a escrita no banco: pedidos em paralelo esperam a vez e veem as tentativas
    uns dos outros, então ninguém passa do limite. Devolve as linhas gravadas (para apagar se a senha
    estiver certa) ou None se o login ou o IP estiver bloqueado."""
    c = db()
    c.commit()  # garante que não há transação aberta antes do BEGIN
    c.execute('BEGIN IMMEDIATE')
    try:
        c.execute('DELETE FROM tentativas WHERE quando < ?', (time.time() - TENTATIVAS_JANELA,))
        limites = {f'u:{login}|{ip_}': TENTATIVAS_MAX, f'ip:{ip_}': TENTATIVAS_MAX_IP}
        for k, maximo in limites.items():
            if c.execute('SELECT COUNT(*) FROM tentativas WHERE chave=?', (k,)).fetchone()[0] >= maximo:
                c.rollback()
                return None
        agora_ = time.time()
        ids = [c.execute('INSERT INTO tentativas VALUES (?,?)', (k, agora_)).lastrowid for k in limites]
        c.commit()
        return ids
    except BaseException:
        c.rollback()
        raise


# Hash de uma senha aleatória, com o mesmo algoritmo das senhas reais. Quando o login não existe ou está
# desativado, a senha é conferida contra ele: a resposta demora o mesmo e não revela quais logins existem.
HASH_FALSO = generate_password_hash(secrets.token_urlsafe(24))


def ip() -> str:
    # No PythonAnywhere o balanceador de carga é quem preenche X-Real-IP com o endereço de onde recebeu
    # a conexão (https://help.pythonanywhere.com/pages/WebAppClientIPAddresses/); remote_addr é só o
    # endereço interno do balanceador. A mesma página avisa que X-Forwarded-For pode vir com qualquer
    # coisa do cliente e por isso não é usado aqui. Fora do PythonAnywhere (ou atrás de outro proxy),
    # rever esta função: lá X-Real-IP poderia ser mandado pelo próprio cliente.
    return request.headers.get('X-Real-IP') or request.remote_addr or '?'


def hash_sessao(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def nova_sessao(uid: int, versao: int) -> str:
    """Abre uma sessão no banco e devolve o token. O banco guarda só o hash do token."""
    token = secrets.token_urlsafe(32)
    agora_ = time.time()
    db().execute('DELETE FROM sessoes WHERE expira<?', (agora_,))
    db().execute('INSERT INTO sessoes (hash,uid,versao,expira,ip,criada,visto) VALUES (?,?,?,?,?,?,?)',
                 (hash_sessao(token), uid, versao, agora_ + VALIDADE_SESSAO, ip(), agora_, agora_))
    db().commit()
    return token


def publico(u) -> dict:
    return {'login': u['login'], 'nome': u['nome'], 'admin': bool(u['admin']), 'ativo': bool(u['ativo']),
            'trocarSenha': bool(u['trocar_senha']), 'criadoEm': u['criado_em'], 'ultimoAcesso': u['ultimo_acesso']}


def chave_login(login: str) -> str:
    """Começo das chaves de tentativas de um login (uma por IP de onde ele tentou)."""
    return f'u:{login}|'


def bloqueios_ativos() -> list[dict]:
    """Logins e IPs com senhas erradas nos últimos 15 minutos, do mais recente para o mais antigo."""
    rs = db().execute('SELECT chave, COUNT(*) n, MAX(quando) ultima FROM tentativas WHERE quando>=? GROUP BY chave ORDER BY ultima DESC',
                      (time.time() - TENTATIVAS_JANELA,)).fetchall()
    out = []
    for r in rs:
        if r['chave'].startswith('u:'):
            login, _, ip_ = r['chave'][2:].partition('|')
            maximo = TENTATIVAS_MAX
        else:
            login, ip_, maximo = None, r['chave'][3:], TENTATIVAS_MAX_IP
        primeira = db().execute('SELECT MIN(quando) FROM tentativas WHERE chave=? AND quando>=?',
                                (r['chave'], time.time() - TENTATIVAS_JANELA)).fetchone()[0]
        out.append({'chave': r['chave'], 'login': login, 'ip': ip_, 'tentativas': r['n'], 'maximo': maximo,
                    'bloqueado': r['n'] >= maximo, 'ultima': quando_iso(r['ultima']),
                    'liberaEm': quando_iso(primeira + TENTATIVAS_JANELA)})
    return out


def quando_iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).isoformat()

# ---------------------------------------------------------------- página


@app.get('/')
def pagina():
    if not PAGINA.exists():
        return redirect(PAGINA_PUBLICADA)
    r = send_file(PAGINA, mimetype='text/html', max_age=0)
    r.headers['Cache-Control'] = 'no-cache'
    return r

# ---------------------------------------------------------------- login


@app.post('/api/entrar')
def entrar():
    d = request.get_json(silent=True) or {}
    login = str(d.get('login', '')).strip().lower()
    senha = str(d.get('senha', ''))
    login = login[:80]
    meu_ip = ip()
    reservadas = reservar_tentativa(login, meu_ip)
    if reservadas is None:
        return jsonify(erro='Muitas tentativas. Espere 15 minutos e tente de novo.'), 429
    u = db().execute('SELECT * FROM usuarios WHERE login=?', (login,)).fetchone()
    valido = u is not None and bool(u['ativo'])
    # A senha é sempre conferida (contra o hash falso quando o login não serve), para o tempo ser o mesmo.
    senha_ok = check_password_hash(u['hash'] if valido else HASH_FALSO, senha)
    if not (valido and senha_ok):
        registrar('login recusado', login=login[:40])
        return jsonify(erro='Usuário ou senha incorretos.'), 401
    # Senha certa: a tentativa reservada não conta, e os erros anteriores deste login neste IP são perdoados.
    db().executemany('DELETE FROM tentativas WHERE rowid=?', [(i,) for i in reservadas])
    db().execute('DELETE FROM tentativas WHERE chave=?', (f'u:{login}|{meu_ip}',))
    db().execute('UPDATE usuarios SET ultimo_acesso=?, ultimo_ip=? WHERE id=?', (agora(), meu_ip, u['id']))
    db().commit()
    registrar('entrou', login=login)
    return jsonify(usuario=publico(u), token=nova_sessao(u['id'], u['versao']))


@app.post('/api/sair')
def sair():
    if g.sessao:  # apaga a sessão no servidor: uma cópia do token deixa de valer
        db().execute('DELETE FROM sessoes WHERE hash=?', (g.sessao,))
        db().commit()
        registrar('saiu')
    return jsonify(ok=True)


@app.get('/api/eu')
def eu():
    if not g.usuario:
        return jsonify(usuario=None)
    return jsonify(usuario=publico(g.usuario), limiteBytes=LIMITE_BYTES)


@app.post('/api/senha')
@exige_login
def trocar_senha():
    d = request.get_json(silent=True) or {}
    if not check_password_hash(g.usuario['hash'], str(d.get('atual', ''))):
        return jsonify(erro='A senha atual não confere.'), 400
    nova = str(d.get('nova', ''))
    if (e := senha_valida(nova)):
        return jsonify(erro=e), 400
    v = g.usuario['versao'] + 1
    db().execute('UPDATE usuarios SET hash=?, trocar_senha=0, versao=? WHERE id=?', (generate_password_hash(nova), v, g.usuario['id']))
    # as outras sessões abertas deste usuário caem; esta continua, já com a versão nova
    db().execute('DELETE FROM sessoes WHERE uid=? AND hash<>?', (g.usuario['id'], g.sessao))
    db().execute('UPDATE sessoes SET versao=? WHERE hash=?', (v, g.sessao))
    registrar('trocou a senha')
    # Devolve o mesmo token: a tela e o worker (que recebeu o token ao nascer) continuam valendo.
    return jsonify(ok=True, token=g.token)

# ---------------------------------------------------------------- equipe (administrador)


@app.get('/api/usuarios')
@exige_admin
def usuarios():
    conectados = dict(db().execute('SELECT uid, COUNT(*) FROM sessoes WHERE expira>? GROUP BY uid', (time.time(),)).fetchall())
    bloqueados = {b['login'] for b in bloqueios_ativos() if b['bloqueado'] and b['login']}
    lista = []
    for u in db().execute('SELECT * FROM usuarios ORDER BY nome'):
        lista.append({**publico(u), 'ultimoIp': u['ultimo_ip'], 'conectado': conectados.get(u['id'], 0),
                      'bloqueado': u['login'] in bloqueados})
    return jsonify(usuarios=lista)


def senha_provisoria() -> str:
    while True:
        s = secrets.token_urlsafe(9)
        if not senha_valida(s):
            return s


@app.post('/api/usuarios')
@exige_admin
def criar_usuario():
    d = request.get_json(silent=True) or {}
    login, nome = str(d.get('login', '')).strip().lower(), str(d.get('nome', '')).strip()[:80]
    if not RE_LOGIN.match(login) or not nome:
        return jsonify(erro='Informe nome e um usuário de 3 a 40 letras minúsculas, números, ponto ou hífen.'), 400
    if db().execute('SELECT 1 FROM usuarios WHERE login=?', (login,)).fetchone():
        return jsonify(erro='Já existe esse usuário.'), 400
    prov = senha_provisoria()
    db().execute('INSERT INTO usuarios (login,nome,hash,admin,criado_em) VALUES (?,?,?,?,?)',
                 (login, nome, generate_password_hash(prov), 1 if d.get('admin') else 0, agora()))
    db().commit()
    registrar('criou usuário', login)
    return jsonify(senhaProvisoria=prov)


@app.post('/api/usuarios/<login>')
@exige_admin
def alterar_usuario(login: str):
    u = db().execute('SELECT * FROM usuarios WHERE login=?', (login,)).fetchone()
    if not u:
        abort(404)
    d = request.get_json(silent=True) or {}
    acao = d.get('acao')
    if u['id'] == g.usuario['id'] and acao in ('desativar', 'tirarAdmin', 'novaSenha', 'encerrarSessoes'):
        return jsonify(erro='Você não pode fazer isso com o próprio usuário.'), 400
    resp: dict = {'ok': True}
    if acao == 'novaSenha':
        prov = senha_provisoria()
        db().execute('UPDATE usuarios SET hash=?, trocar_senha=1, versao=versao+1 WHERE id=?', (generate_password_hash(prov), u['id']))
        # quem estava bloqueado por errar a senha pode entrar na hora com a provisória
        db().execute("DELETE FROM tentativas WHERE substr(chave,1,?)=?", (len(chave_login(login)), chave_login(login)))
        resp['senhaProvisoria'] = prov
    elif acao in ('desativar', 'ativar'):
        db().execute('UPDATE usuarios SET ativo=?, versao=versao+1 WHERE id=?', (1 if acao == 'ativar' else 0, u['id']))
    elif acao in ('tornarAdmin', 'tirarAdmin'):
        db().execute('UPDATE usuarios SET admin=? WHERE id=?', (1 if acao == 'tornarAdmin' else 0, u['id']))
    elif acao == 'encerrarSessoes':
        pass  # só apaga as sessões, logo abaixo
    else:
        abort(400)
    if acao in ('novaSenha', 'desativar', 'encerrarSessoes'):
        db().execute('DELETE FROM sessoes WHERE uid=?', (u['id'],))  # a versão nova já derruba; isto só limpa
    db().commit()
    registrar(acao, login)
    return jsonify(resp)


@app.get('/api/registro')
@exige_admin
def ver_registro():
    login = request.args.get('login', '').strip().lower()[:80]
    sql, args = 'SELECT * FROM registro', []
    if login:
        sql, args = sql + ' WHERE login=? OR detalhe=?', [login, login]
    rs = db().execute(sql + ' ORDER BY quando DESC LIMIT 500', args).fetchall()
    return jsonify(registro=[dict(r) for r in rs])


@app.get('/api/sessoes')
@exige_admin
def ver_sessoes():
    """Quem está conectado agora. O id é só o começo do hash do token: serve para encerrar, não para entrar."""
    rs = db().execute('SELECT s.*, u.login, u.nome FROM sessoes s JOIN usuarios u ON u.id=s.uid '
                      'WHERE s.expira>? AND s.versao=u.versao AND u.ativo=1 ORDER BY COALESCE(s.visto,s.criada) DESC', (time.time(),)).fetchall()
    return jsonify(sessoes=[{'id': r['hash'][:16], 'login': r['login'], 'nome': r['nome'], 'ip': r['ip'],
                             'desde': r['criada'] and quando_iso(r['criada']), 'visto': r['visto'] and quando_iso(r['visto']),
                             'expira': quando_iso(r['expira']), 'esta': r['hash'] == g.sessao} for r in rs])


@app.post('/api/sessoes/<id_>/encerrar')
@exige_admin
def encerrar_sessao(id_: str):
    if not re.fullmatch(r'[0-9a-f]{16}', id_):
        abort(400)
    r = db().execute('SELECT s.hash, u.login FROM sessoes s JOIN usuarios u ON u.id=s.uid WHERE substr(s.hash,1,16)=?', (id_,)).fetchone()
    if not r:
        return jsonify(erro='Essa sessão já foi encerrada.'), 404
    if r['hash'] == g.sessao:
        return jsonify(erro='Esta é a sua sessão atual. Para sair, use o botão Sair.'), 400
    db().execute('DELETE FROM sessoes WHERE hash=?', (r['hash'],))
    db().commit()
    registrar('encerrou sessão', r['login'])
    return jsonify(ok=True)


@app.get('/api/bloqueios')
@exige_admin
def ver_bloqueios():
    return jsonify(bloqueios=bloqueios_ativos(), maximo=TENTATIVAS_MAX, maximoIp=TENTATIVAS_MAX_IP,
                   janelaMinutos=TENTATIVAS_JANELA // 60)


@app.post('/api/bloqueios/desbloquear')
@exige_admin
def desbloquear():
    chave = str((request.get_json(silent=True) or {}).get('chave', ''))[:200]
    if not chave.startswith(('u:', 'ip:')):
        abort(400)
    n = db().execute('DELETE FROM tentativas WHERE chave=?', (chave,)).rowcount
    db().commit()
    if n:
        registrar('desbloqueou', chave[2:] if chave.startswith('u:') else chave[3:])
    return jsonify(ok=True)

# ---------------------------------------------------------------- configurações compartilhadas


@app.get('/api/config')
@exige_login
def ler_config():
    rs = db().execute('SELECT * FROM config').fetchall()
    return jsonify(config={r['chave']: {'valor': r['valor'], 'atualizadoEm': r['atualizado_em'], 'por': r['por']} for r in rs})


@app.put('/api/config/<chave>')
@exige_login
def gravar_config(chave: str):
    if chave not in CHAVES_CONFIG:
        abort(404)
    d = request.get_json(silent=True) or {}
    valor = d.get('valor')
    if valor is None:
        db().execute('DELETE FROM config WHERE chave=?', (chave,))
    else:
        if not isinstance(valor, str) or len(valor) > 8 * 1024 * 1024 or not config_valida(chave, valor):
            return jsonify(erro='Valor inválido.'), 400
        db().execute('INSERT OR REPLACE INTO config VALUES (?,?,?,?)', (chave, valor, agora(), g.usuario['login']))
    db().commit()
    if not chave.endswith('backup.v1'):
        registrar('alterou configuração', chave)
    return jsonify(ok=True)

# ---------------------------------------------------------------- extratos


def meta(r) -> dict:
    return {'id': r['id'], 'nome': r['nome'], 'caminho': r['caminho'], 'competencias': json.loads(r['competencias']),
            'tamanhoOriginal': r['tamanho_original'], 'tamanho': r['tamanho'], 'importadoEm': r['importado_em'],
            'enviadoPor': r['enviado_por'], 'versao': r['arquivo']}


def apagar_extrato(r) -> None:
    db().execute('DELETE FROM extratos WHERE id=?', (r['id'],))
    if not db().execute('SELECT 1 FROM extratos WHERE arquivo=?', (r['arquivo'],)).fetchone():
        (DADOS / r['arquivo']).unlink(missing_ok=True)


def manter_no_limite() -> list[str]:
    """Apaga as competências mais antigas até o total caber no limite. Nunca apaga a mais recente."""
    saiu: list[str] = []
    while True:
        total = db().execute('SELECT COALESCE(SUM(tamanho),0) FROM extratos').fetchone()[0]
        comps = [r[0] for r in db().execute('SELECT DISTINCT comp_max FROM extratos ORDER BY comp_max')]
        if total <= LIMITE_BYTES or len(comps) <= 1:
            break
        for r in db().execute('SELECT * FROM extratos WHERE comp_max=?', (comps[0],)).fetchall():
            apagar_extrato(r)
        saiu.append(comps[0])
    db().commit()
    return saiu


@app.get('/api/extratos')
@exige_login
def listar_extratos():
    rs = db().execute('SELECT * FROM extratos ORDER BY caminho').fetchall()
    total = sum(r['tamanho'] for r in rs)
    return jsonify(extratos=[meta(r) for r in rs], totalBytes=total, limiteBytes=LIMITE_BYTES)


@app.get('/api/extratos/<path:id_>/dados')
@exige_login
def baixar_extrato(id_: str):
    r = db().execute('SELECT * FROM extratos WHERE id=?', (id_,)).fetchone()
    if not r:
        abort(404)
    registrar('baixou extrato', r['nome'] + ' ' + r['competencias'])
    return send_file(DADOS / r['arquivo'], mimetype='application/octet-stream', max_age=0)


def conferir_gzip(corpo: bytes, teto: int | None = None) -> str | None:
    """Confere que o gzip está inteiro, descompactando aos pedaços e contando os bytes: para no teto,
    sem chegar a descompactar um arquivo "bomba" inteiro. Devolve a mensagem de erro, ou None."""
    teto = TETO_DESCOMPACTADO if teto is None else teto
    total = 0
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(corpo)) as z:
            while (pedaco := z.read(1 << 20)):
                total += len(pedaco)
                if total > teto:
                    return f'O extrato descompactado passa de {teto // (1024 * 1024)} MB, o máximo que o servidor aceita.'
    except (OSError, EOFError):
        return 'Arquivo compactado corrompido.'
    return None


@app.post('/api/extratos')
@exige_login
def enviar_extrato():
    try:
        m = json.loads(unquote(request.headers.get('X-CNES-Meta', '')))
        id_, nome, caminho = str(m['id'])[:600], str(m['nome'])[:200], str(m['caminho'])[:400]
        comps = [str(c) for c in m['competencias']]
        tam_orig = int(m['tamanhoOriginal'])
    except (ValueError, KeyError, TypeError):
        return jsonify(erro='Dados do extrato incompletos.'), 400
    if not all(RE_COMP.match(c) for c in comps):
        return jsonify(erro='Competência inválida.'), 400
    corpo = request.get_data(cache=False)
    if corpo[:2] != b'\x1f\x8b':
        return jsonify(erro='O extrato precisa chegar compactado (gzip).'), 400
    if (e := conferir_gzip(corpo)):
        return jsonify(erro=e), 400
    arquivo = hashlib.sha256(corpo).hexdigest() + '.gz'
    destino = DADOS / arquivo
    if not destino.exists():
        tmp = destino.with_suffix('.tmp')
        tmp.write_bytes(corpo)
        tmp.replace(destino)
    antigo = db().execute('SELECT * FROM extratos WHERE id=?', (id_,)).fetchone()
    if antigo:
        apagar_extrato(antigo)
    db().execute('INSERT INTO extratos VALUES (?,?,?,?,?,?,?,?,?,?)',
                 (id_, nome, caminho, json.dumps(comps), max(comps, default='0000-00'), tam_orig, len(corpo), arquivo, agora(), g.usuario['login']))
    db().commit()
    registrar('enviou extrato', f'{nome} {",".join(comps)}')
    return jsonify(ok=True, versao=arquivo, removidas=manter_no_limite())


@app.delete('/api/extratos/<path:id_>')
@exige_login
def excluir_extrato(id_: str):
    r = db().execute('SELECT * FROM extratos WHERE id=?', (id_,)).fetchone()
    if r:
        apagar_extrato(r)
        db().commit()
        registrar('apagou extrato', r['nome'] + ' ' + r['competencias'])
    return jsonify(ok=True)


@app.delete('/api/extratos')
@exige_admin
def excluir_todos():
    for r in db().execute('SELECT * FROM extratos').fetchall():
        apagar_extrato(r)
    db().commit()
    registrar('apagou toda a base')
    return jsonify(ok=True)


# ---------------------------------------------------------------- cópias de segurança
#
# O plano gratuito do PythonAnywhere (contas novas) não tem tarefas agendadas. Por isso a cópia do dia
# é feita pelo próprio servidor, no primeiro pedido de cada dia. A cópia leva o banco inteiro
# (usuários, configurações, regras e a lista de extratos), menos as sessões abertas e as senhas erradas.
# Os extratos não entram: são grandes e podem ser baixados de novo do CNES.
# Ficam as cópias dos últimos 7 dias, uma por semana das últimas 4 semanas e uma por mês dos últimos 6 meses
# (e todas as das últimas 48 horas).

FUSO = timezone(timedelta(hours=-3))  # horário de Brasília (sem horário de verão desde 2019)
RE_COPIA = re.compile(r'^copia-(\d{4}-\d{2}-\d{2})(?:-(\d{4}))?\.sqlite3\.gz$')
GUARDA_DIAS, GUARDA_SEMANAS, GUARDA_MESES = 7, 4, 6
_copia_verificada = ''


def hoje_local() -> datetime:
    return datetime.now(FUSO)


def lista_copias() -> list[tuple[str, datetime]]:
    """Cópias existentes, da mais nova para a mais antiga."""
    saida = []
    if COPIAS.is_dir():
        for f in COPIAS.iterdir():
            m = RE_COPIA.match(f.name)
            if m:
                saida.append((f.name, datetime.strptime(m[1] + (m[2] or '0000'), '%Y-%m-%d%H%M')))
    return sorted(saida, key=lambda x: x[1], reverse=True)


def escolher_copias(copias: list[tuple[str, datetime]]) -> set[str]:
    """Quais cópias ficam: a mais nova de cada um dos 7 dias, 4 semanas e 6 meses mais recentes que têm cópia."""
    fica: set[str] = set()
    vistos: dict[str, set] = {'dia': set(), 'semana': set(), 'mes': set()}
    limites = {'dia': GUARDA_DIAS, 'semana': GUARDA_SEMANAS, 'mes': GUARDA_MESES}
    for nome, quando in sorted(copias, key=lambda x: x[1], reverse=True):
        chaves = {'dia': quando.date(), 'semana': quando.isocalendar()[:2], 'mes': (quando.year, quando.month)}
        for tipo, chave in chaves.items():
            if chave not in vistos[tipo] and len(vistos[tipo]) < limites[tipo]:
                vistos[tipo].add(chave)
                fica.add(nome)
    return fica


def fazer_copia(com_hora: bool = False) -> str:
    """Grava uma cópia do banco em backups/ e apaga as que saíram da regra. Devolve o nome do arquivo."""
    COPIAS.mkdir(exist_ok=True)
    agora_ = hoje_local()
    nome = f"copia-{agora_:%Y-%m-%d}{agora_.strftime('-%H%M') if com_hora else ''}.sqlite3.gz"
    tmp = COPIAS / f'.{nome}.{secrets.token_hex(4)}.tmp'
    try:
        with closing(sqlite3.connect(BANCO, timeout=20)) as origem, closing(sqlite3.connect(str(tmp) + '.db')) as copia:
            origem.backup(copia)
            # sessões e senhas erradas não servem numa restauração (e quem restaura entra de novo)
            copia.execute('DELETE FROM sessoes')
            copia.execute('DELETE FROM tentativas')
            copia.commit()
            copia.execute('VACUUM')
        with open(str(tmp) + '.db', 'rb') as f, gzip.open(tmp, 'wb', compresslevel=9) as z:
            z.write(f.read())
        tmp.replace(COPIAS / nome)
    finally:
        Path(str(tmp) + '.db').unlink(missing_ok=True)
        tmp.unlink(missing_ok=True)
    copias = lista_copias()
    # as das últimas 48 horas ficam todas (uma feita à mão, ou antes de restaurar, não apaga a do dia)
    recentes = {n for n, q in copias if q >= agora_.replace(tzinfo=None) - timedelta(hours=48)}
    fica = escolher_copias(copias) | recentes | {nome}
    for n, _ in copias:
        if n not in fica:
            (COPIAS / n).unlink(missing_ok=True)
    return nome


@app.before_request
def copia_do_dia():
    """Primeiro pedido do dia: faz a cópia, se ainda não houver uma de hoje. Nunca atrapalha o pedido."""
    global _copia_verificada
    dia = hoje_local().strftime('%Y-%m-%d')
    if _copia_verificada == dia:
        return
    try:
        if not any(n.startswith(f'copia-{dia}') for n, _ in lista_copias()):
            fazer_copia()
        _copia_verificada = dia
    except Exception as e:  # noqa: BLE001 - a cópia falhar não pode derrubar o site
        print(f'Cópia de segurança falhou: {e!r}', file=sys.stderr)


def ultima_baixada() -> str | None:
    r = db().execute("SELECT MAX(quando) FROM registro WHERE acao='baixou cópia de segurança'").fetchone()
    return r[0]


@app.get('/api/copias')
@exige_admin
def ver_copias():
    copias = [{'nome': n, 'quando': q.replace(tzinfo=FUSO).isoformat(), 'tamanho': (COPIAS / n).stat().st_size}
              for n, q in lista_copias()]
    return jsonify(copias=copias, ultimaBaixada=ultima_baixada(), dias=GUARDA_DIAS, semanas=GUARDA_SEMANAS, meses=GUARDA_MESES)


@app.post('/api/copias')
@exige_admin
def nova_copia():
    nome = fazer_copia(com_hora=True)
    registrar('fez cópia de segurança', nome)
    return jsonify(ok=True, nome=nome)


@app.get('/api/copias/<nome>')
@exige_admin
def baixar_copia(nome: str):
    if not RE_COPIA.match(nome) or not (COPIAS / nome).is_file():
        abort(404)
    registrar('baixou cópia de segurança', nome)
    return send_file(COPIAS / nome, mimetype='application/gzip', as_attachment=True, download_name=f'cnes-gestor-{nome}')


def restaurar(arquivo: str) -> None:
    """Volta o banco para uma cópia. Antes, guarda uma cópia do estado atual. A lista de extratos fica a de hoje,
    porque os arquivos dos extratos em dados/ são os de hoje. Todos precisam entrar de novo depois."""
    origem = Path(arquivo)
    if not origem.is_file():
        origem = COPIAS / arquivo
    if not origem.is_file():
        sys.exit(f'Não achei o arquivo {arquivo}. As cópias ficam em {COPIAS}.')
    tmp = BANCO.with_name(f'.restaurando-{secrets.token_hex(4)}.sqlite3')
    try:
        try:
            with gzip.open(origem, 'rb') as z:
                tmp.write_bytes(z.read())
        except OSError:
            sys.exit('Esse arquivo não é uma cópia de segurança do CNES Gestor (esperado .sqlite3.gz).')
        with closing(sqlite3.connect(tmp)) as c:
            try:
                ok = c.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
                tabelas = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            except sqlite3.DatabaseError:
                ok, tabelas = False, set()
            if not ok or not {'usuarios', 'config', 'extratos'} <= tabelas:
                sys.exit('Esse arquivo não é uma cópia de segurança válida do CNES Gestor.')
        antes = fazer_copia(com_hora=True)
        print(f'Estado atual guardado em {COPIAS / antes}.')
        iniciar_banco_em(tmp)
        with closing(sqlite3.connect(tmp)) as c:
            c.execute('ATTACH DATABASE ? AS atual', (str(BANCO),))
            c.execute('DELETE FROM extratos')
            c.execute('INSERT INTO extratos SELECT * FROM atual.extratos')
            c.execute('DELETE FROM sessoes')
            c.execute('DELETE FROM tentativas')
            c.commit()
            c.execute('DETACH DATABASE atual')
        tmp.replace(BANCO)
    finally:
        tmp.unlink(missing_ok=True)
    with closing(sqlite3.connect(BANCO)) as c, c:
        c.execute('INSERT INTO registro (quando,login,acao,detalhe,ip) VALUES (?,?,?,?,?)',
                  (agora(), None, 'restaurou cópia de segurança', origem.name, None))
    print(f'Pronto: banco restaurado de {origem.name}. Clique em Reload na aba Web. Todos precisam entrar de novo.')


@app.errorhandler(413)
def grande_demais(_e):
    return jsonify(erro='Arquivo grande demais para o servidor.'), 413

# ---------------------------------------------------------------- linha de comando


def criar_admin(login: str, nome: str) -> None:
    import getpass
    login = login.strip().lower()
    if not RE_LOGIN.match(login):
        sys.exit('Usuário inválido: use 3 a 40 letras minúsculas, números, ponto ou hífen.')
    senha = getpass.getpass('Senha (mín. 10 caracteres, maiúsculas, minúsculas e número): ')
    if (e := senha_valida(senha)):
        sys.exit(e)
    if senha != getpass.getpass('Repita a senha: '):
        sys.exit('As senhas não conferem.')
    with sqlite3.connect(BANCO) as c:
        c.execute('INSERT OR REPLACE INTO usuarios (login,nome,hash,admin,ativo,trocar_senha,criado_em) VALUES (?,?,?,1,1,0,?)',
                  (login, nome, generate_password_hash(senha), agora()))
    print(f'Administrador {login} criado.')


if __name__ == '__main__':
    if len(sys.argv) >= 4 and sys.argv[1] == 'criar-admin':
        criar_admin(sys.argv[2], ' '.join(sys.argv[3:]))
    elif len(sys.argv) == 2 and sys.argv[1] == 'copia':
        print(f'Cópia feita: {COPIAS / fazer_copia(com_hora=True)}')
    elif len(sys.argv) == 3 and sys.argv[1] == 'restaurar':
        restaurar(sys.argv[2])
    elif len(sys.argv) >= 2 and sys.argv[1] == 'rodar':  # só para testar no próprio computador
        app.run(port=5000)
    else:
        print(__doc__)
