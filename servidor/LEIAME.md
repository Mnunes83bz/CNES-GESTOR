# CNES Gestor online (equipe)

Versão da ferramenta para a equipe da GTIR usar a mesma base, com login. Roda no PythonAnywhere gratuito.

- **Servidor** (`flask_app.py`): Flask + SQLite. Guarda os extratos compactados, as configurações da equipe (regras da GTIR, Regional_TAB, recorte da rede, logotipo, modelos de relatório) e os usuários. Não processa nada: o plano gratuito tem pouca CPU.
- **Tela** (`dist/online/index.html`, gerada por `npm run build`): a mesma ferramenta, com tela de login. O processamento continua no navegador de cada um. Depois de baixar a base uma vez, o navegador guarda uma cópia e só baixa de novo o que mudou.

## Segurança e LGPD

- Só quem tem usuário e senha vê a ferramenta e os dados. Não há cadastro aberto: quem cria usuários é o administrador, pela tela **Equipe**.
- Senhas guardadas com hash; senha provisória obrigatória no primeiro acesso; bloqueio de 15 minutos depois de 8 senhas erradas para o mesmo usuário vindas do mesmo IP (ou 40 do mesmo IP, somando todos os usuários). Quem está em outro IP continua entrando com a senha certa.
- HTTPS obrigatório (cookie de sessão só vai por HTTPS e expira em 12 horas).
- **Sair** encerra a sessão no servidor (uma cópia do cookie deixa de valer) e apaga a cópia da base e as configurações guardadas naquele navegador. Trocar a senha encerra as sessões nos outros computadores.
- Extratos que passem de 200 MB descompactados são recusados (o maior extrato real tem 53 MB). Para mudar o teto, defina a variável `CNES_TETO_EXTRATO_MB`.
- Registro de acessos (entradas, envios, downloads, alterações) dos últimos 180 dias, em `/api/registro`, só para administradores.
- Só um administrador apaga a base inteira. Qualquer um da equipe pode importar uma competência nova ou substituir uma existente.

## Limite de espaço

O plano gratuito tem 512 MB para tudo. Os extratos podem ocupar até **400 MB** (cerca de 10 MB por competência, ou seja, uns 3 anos). Passando disso, o servidor apaga sozinho a competência mais antiga. Para mudar o limite, defina a variável `CNES_LIMITE_MB`.

## Instalação no PythonAnywhere (uma vez)

1. Crie a conta gratuita em <https://www.pythonanywhere.com/registration/register/beginner/>. O endereço será `https://SEUUSUARIO.pythonanywhere.com`.
2. Aba **Web** → **Add a new web app** → **Next** → **Flask** → a versão mais nova do Python → aceite o caminho sugerido (`/home/SEUUSUARIO/mysite/flask_app.py`).
3. Aba **Files** → abra a pasta `mysite` → **Upload a file**: envie o `servidor/flask_app.py` deste repositório (substitui o que o PythonAnywhere criou) e o `dist/online/index.html`.
4. Aba **Consoles** → **Bash**, e crie o seu usuário de administrador (a senha é pedida na hora, sem aparecer):
   ```bash
   cd ~/mysite
   python3 flask_app.py criar-admin marcelo "Marcelo Nunes"
   ```
   Use o mesmo `python3.X` da versão escolhida no passo 2, se `python3` reclamar que não acha o Flask.
5. Aba **Web** → ligue **Force HTTPS** → clique em **Reload**.
6. Abra `https://SEUUSUARIO.pythonanywhere.com`, entre e cadastre a equipe em **Equipe**. Cada pessoa recebe uma senha provisória e cria a própria no primeiro acesso.

## Manutenção

- **Todo mês:** aba **Web** → **Run until 1 month from today**. No plano gratuito o site para se ninguém clicar nisso (o PythonAnywhere manda e-mail antes).
- **Atualizar a ferramenta:** envie de novo o `index.html` (e o `flask_app.py`, se ele mudou) para `mysite` e clique em **Reload**.
- **Cópia de segurança:** baixe pela aba **Files** o arquivo `cnes_gestor.sqlite3` (usuários e configurações). As configurações também saem por **Configurações → Exportar configurações**. Os extratos podem ser reimportados do Elasticnes.
- Não apague `segredo.txt`: sem ele, todos precisam entrar de novo.

## Testar no próprio computador

```bash
pip install flask
npm run build && cp dist/online/index.html servidor/
cd servidor
python3 flask_app.py criar-admin teste "Teste"
python3 flask_app.py rodar      # http://localhost:5000
```
