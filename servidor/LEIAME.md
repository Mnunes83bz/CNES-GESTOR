# CNES Gestor online (equipe)

Versão da ferramenta para a equipe da GTIR usar a mesma base, com login.

- **Tela:** <https://mnunes83bz.github.io/CNES-GESTOR/> (GitHub Pages, publicada sozinha a cada mudança no `main`).
- **Servidor e dados:** <https://marcelonunes.pythonanywhere.com> (PythonAnywhere gratuito).

O repositório pode ser público porque só tem código. Nomes, CNS e extratos ficam só no servidor, e só saem para quem entrou com usuário e senha.

- **Servidor** (`flask_app.py`): Flask + SQLite. Guarda os extratos compactados, as configurações da equipe (regras da GTIR, Regional_TAB, recorte da rede, logotipo, modelos de relatório) e os usuários. Não processa nada: o plano gratuito tem pouca CPU.
- **Tela** (`dist/online/index.html`, gerada por `npm run build`; no Pages, gerada pelo `.github/workflows/pages.yml` apontando para o servidor): a mesma ferramenta, com tela de login. O processamento continua no navegador de cada um. Depois de baixar a base uma vez, o navegador guarda uma cópia e só baixa de novo o que mudou.

## Segurança e LGPD

- Só quem tem usuário e senha vê a ferramenta e os dados. Não há cadastro aberto: quem cria usuários é o administrador, pela tela **Equipe**.
- A janela **Equipe** é o painel de acesso do administrador: redefinir senha (gera uma provisória e obriga a trocar), desativar ou reativar, mudar o perfil, desconectar; ver quem está conectado e de qual IP; histórico de entradas, saídas e senhas erradas (180 dias); e desbloquear quem errou a senha demais.
- Senhas guardadas com hash; senha provisória obrigatória no primeiro acesso; bloqueio de 15 minutos depois de 8 senhas erradas para o mesmo usuário vindas do mesmo IP (ou 40 do mesmo IP, somando todos os usuários). Quem está em outro IP continua entrando com a senha certa.
- HTTPS obrigatório. A sessão é um token que vale 12 horas e cai quando a senha muda (nos outros computadores) ou o usuário é desativado.
- O servidor só aceita pedidos vindos da tela publicada (`https://mnunes83bz.github.io`); para mudar, defina `CNES_ORIGENS`.
- **Sair** encerra a sessão no servidor (uma cópia do token deixa de valer) e apaga a cópia da base e as configurações guardadas naquele navegador.
- Extratos que passem de 200 MB descompactados são recusados (o maior extrato real tem 53 MB). Para mudar o teto, defina a variável `CNES_TETO_EXTRATO_MB`.
- Registro de acessos (entradas, envios, downloads, alterações) dos últimos 180 dias, em `/api/registro`, só para administradores.
- Só um administrador apaga a base inteira. Qualquer um da equipe pode importar uma competência nova ou substituir uma existente.

## Limite de espaço

O plano gratuito tem 512 MB para tudo. Os extratos podem ocupar até **400 MB** (cerca de 10 MB por competência, ou seja, uns 3 anos). Passando disso, o servidor apaga sozinho a competência mais antiga. Para mudar o limite, defina a variável `CNES_LIMITE_MB`.

## Instalação no PythonAnywhere (uma vez)

1. Crie a conta gratuita em <https://www.pythonanywhere.com/registration/register/beginner/>. O endereço será `https://SEUUSUARIO.pythonanywhere.com`.
2. Aba **Web** → **Add a new web app** → **Next** → **Flask** → a versão mais nova do Python → aceite o caminho sugerido (`/home/SEUUSUARIO/mysite/flask_app.py`).
3. Aba **Consoles** → **Bash**. Cole os comandos abaixo: o primeiro baixa o servidor do GitHub (substitui o arquivo de exemplo) e o segundo cria o seu usuário de administrador. A senha é pedida na hora e não aparece enquanto você digita.
   ```bash
   cd ~/mysite && wget -O flask_app.py https://raw.githubusercontent.com/Mnunes83bz/CNES-GESTOR/main/servidor/flask_app.py
   python3 flask_app.py criar-admin marcelo "Marcelo Nunes"
   ```
   Se `python3` reclamar que não acha o Flask, use o mesmo `python3.X` da versão escolhida no passo 2.
4. Aba **Web** → ligue **Force HTTPS** → clique no botão verde **Reload**.
5. Abra a tela no GitHub Pages, entre e cadastre a equipe em **Equipe**. Cada pessoa recebe uma senha provisória e cria a própria no primeiro acesso.

Se o usuário do PythonAnywhere não for `MarceloNunes`, crie no GitHub a variável `CNES_SERVIDOR` (Settings → Secrets and variables → Actions → Variables) com o endereço `https://SEUUSUARIO.pythonanywhere.com` e rode de novo a publicação.

## Manutenção

- **Todo mês:** aba **Web** → **Run until 1 month from today**. No plano gratuito o site para se ninguém clicar nisso (o PythonAnywhere manda e-mail antes).
- **Atualizar a tela:** nada a fazer; cada mudança no `main` é publicada sozinha no GitHub Pages.
- **Atualizar o servidor** (quando o `flask_app.py` mudar): no console Bash, repita o `wget` do passo 3 e clique em **Reload** na aba Web.
- **Cópia de segurança:** baixe pela aba **Files** o arquivo `cnes_gestor.sqlite3` (usuários e configurações). As configurações também saem por **Configurações → Exportar configurações**. Os extratos podem ser reimportados do Elasticnes.

## Testar no próprio computador

```bash
pip install flask
npm run build && cp dist/online/index.html servidor/   # servida pelo próprio servidor
cd servidor
python3 flask_app.py criar-admin teste "Teste"
python3 flask_app.py rodar      # http://localhost:5000
```
