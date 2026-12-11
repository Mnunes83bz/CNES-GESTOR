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
- A base é uma só para toda a equipe. Só administradores importam, substituem ou excluem extratos; os demais usuários veem a base que os administradores enviaram (a tela de importar mostra só a lista, sem botões).
- O navegador envia o extrato enxuto: só as colunas que a ferramenta usa, compactado. O teto é de 400 MB descompactado por extrato (variável `CNES_TETO_EXTRATO_MB`).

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

- **Todo mês:** aba **Web** → **Run until 1 month from today**. No plano gratuito o site para se ninguém clicar nisso (o PythonAnywhere manda e-mail antes). Veja “Aviso de renovação” abaixo.
- **Atualizar a tela:** nada a fazer; cada mudança no `main` é publicada sozinha no GitHub Pages.
- **Atualizar o servidor** (quando o `flask_app.py` mudar): no console Bash, repita o `wget` do passo 3 e clique em **Reload** na aba Web.
- **Cópias de segurança:** veja a seção abaixo.

## Aviso de renovação

Para o administrador não esquecer de renovar, a ferramenta mostra na barra lateral **“Site no ar até DD/MM · faltam X dias”** e, a partir de 7 dias do fim, um aviso ao entrar. Os detalhes e o passo a passo ficam em **Equipe → Site no ar**.

De onde vem a data:

- **Com token de API (recomendado, uma vez só):** no PythonAnywhere, **Account → API token → Create a new API token**, e depois **Reload** na aba Web. O PythonAnywhere entrega o token ao site (variável `API_TOKEN`) e o servidor lê a data certa de expiração, conferindo a cada hora. Depois de renovar, a data se atualiza sozinha.
- **Sem token:** depois de renovar, clique em **Renovei hoje** (no aviso ou na aba Site no ar). A ferramenta conta um mês a partir dessa data. Também dá para informar uma data passada, ou rodar no console `cd ~/mysite && python3 flask_app.py renovei`.

## Histórico de alterações

Toda mudança nas regras da GTIR, na Regional_TAB (inclusive as classificações feitas em Unidades), no recorte da rede, nos modelos de relatório e no logotipo fica guardada com quem fez, quando e o que mudou (por exemplo, “vínculo 0901: INTERMEDIADO → CONTRATO”). O administrador vê a lista em **Equipe → Alterações** e pode **desfazer** qualquer uma: a configuração volta a como estava antes daquela mudança (e as mudanças feitas depois nela também saem; a ferramenta avisa antes). O desfazer também fica registrado e pode ser desfeito. Ficam as últimas 400 alterações dos últimos 180 dias. Quem estiver com a ferramenta aberta vê a mudança ao recarregar a página.

## Cópias de segurança

O plano gratuito do PythonAnywhere (contas criadas depois de janeiro de 2026) não tem tarefas agendadas. Por isso o próprio servidor faz a cópia: **no primeiro acesso de cada dia** ele guarda uma cópia do banco na pasta `~/mysite/backups/`. Não é preciso configurar nada.

- **O que entra:** usuários (com a senha em hash), configurações e classificações (regras da GTIR, Regional_TAB, recorte, logotipo, modelos), regras do Diagnóstico, a lista de competências importadas e o registro de acessos. Sessões abertas e senhas erradas ficam de fora.
- **O que não entra:** os extratos (até 400 MB). Eles podem ser baixados de novo do Elasticnes, e o PC da GTIR já guarda os CSV.
- **Quantas ficam:** as dos últimos 7 dias, uma por semana das últimas 4 semanas e uma por mês dos últimos 6 meses (e todas as das últimas 48 horas). Cada cópia tem poucas centenas de KB; o total fica bem abaixo de 20 MB.
- **Cópia fora do servidor:** em **Equipe → Cópias de segurança**, o administrador baixa qualquer cópia para o computador. Se passar 7 dias sem ninguém baixar, a ferramenta lembra o administrador ao entrar. Guarde os arquivos numa pasta do computador de trabalho (não em repositório nem em nuvem pessoal: há nomes e IPs da equipe).
- **Fazer uma cópia na hora:** botão **Fazer uma cópia agora** na mesma aba, ou no console Bash: `cd ~/mysite && python3 flask_app.py copia`.

### Restaurar uma cópia de segurança

1. Se a cópia está no seu computador, envie o arquivo pela aba **Files** para a pasta `~/mysite/backups/`. O arquivo baixado pela tela se chama `cnes-gestor-copia-....sqlite3.gz`; não precisa renomear, use no comando abaixo o nome como ele estiver lá.
2. Aba **Consoles** → **Bash**:
   ```bash
   cd ~/mysite && ls backups/
   python3 flask_app.py restaurar backups/copia-2026-12-10.sqlite3.gz
   ```
   Antes de trocar, o servidor guarda uma cópia do estado atual (então dá para desfazer: rode o mesmo comando com o arquivo que ele mostrar). A lista de extratos e a data da última renovação continuam as de hoje. Usuários, senhas, configurações, regras e o histórico de alterações voltam a como estavam na cópia.
3. Aba **Web** → **Reload**. Todos precisam entrar de novo (as sessões abertas caem).

Esse caminho foi testado de ponta a ponta num servidor local em 11/12/2026: fazer a cópia pela tela, baixar, mudar as regras e enviar um extrato, restaurar pelo console e reiniciar. As regras voltaram às da cópia, o extrato enviado depois continuou na base, as sessões antigas deixaram de valer e a restauração apareceu no Histórico de acessos.

Se a conta do PythonAnywhere for perdida: crie a conta e o site de novo (passos 1 a 4 da instalação, sem o `criar-admin`), envie a cópia para `~/mysite/backups/`, rode o `restaurar` e clique em **Reload**. Depois, reimporte os extratos pela tela **Importar**.

## Testar no próprio computador

```bash
pip install flask
npm run build && cp dist/online/index.html servidor/   # servida pelo próprio servidor
cd servidor
python3 flask_app.py criar-admin teste "Teste"
python3 flask_app.py rodar      # http://localhost:5000
```
