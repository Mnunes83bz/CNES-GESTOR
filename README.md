# CNES Gestor 2.0

Ferramenta da **GTIR (Gestão Técnica da Informação e Regionalização) da Fundação Municipal de Saúde de Niterói** para analisar os extratos de profissionais do CNES baixados do [Elasticnes](https://elasticnes.saude.gov.br/profissionais).

Para quem usa, é um único arquivo HTML que funciona offline: abrir no navegador, arrastar o CSV e pronto. Nada é enviado para servidores.

> **Estado:** prévia. Telas prontas: Importar e processar, Dashboard, Equipes, Profissionais, Unidades (com a Regional_TAB editável), Relatórios, Evolução (gráficos mês a mês e comparação entre duas competências: quem entrou, quem saiu e equipes que mudaram de situação), Redistribuição (cada equipe contra o padrão do seu tipo, saldo por regional e sugestões de remanejamento "de → para"), Diagnóstico e Configurações.

## Versão online da equipe

Além do arquivo único, há uma versão com login para a equipe usar a mesma base: a tela em <https://mnunes83bz.github.io/CNES-GESTOR/> (GitHub Pages) e o servidor `servidor/flask_app.py` no PythonAnywhere, onde ficam os dados. Instalação, segurança e limites em [`servidor/LEIAME.md`](servidor/LEIAME.md).

## Como usar

Para a equipe: o guia rápido fica dentro da ferramenta, no menu **Como usar**, e também em PDF para imprimir: [`docs/Guia_rapido_CNES_Gestor.pdf`](docs/Guia_rapido_CNES_Gestor.pdf).

1. Baixe o arquivo [`dist/CNES_Gestor_2.0.html`](dist/CNES_Gestor_2.0.html) e abra no Chrome ou Edge.
2. No Elasticnes, exporte o extrato de profissionais da UF RJ em **CSV**.
3. Arraste o CSV para a tela **Importar e processar**.

O Elasticnes baixa sempre com o mesmo nome (`CNES - EXTRATO PROFISSIONAIS SUS.csv`). O nome não importa: a competência é lida da coluna `dt_comp` de dentro do arquivo. Para guardar vários meses, use uma subpasta por competência (ex.: `ElaticCNES\2026\SET26`, `ElaticCNES\2026\OUT26`) e importe a pasta inteira com **Escolher pasta** ou arrastando-a. Cada importação se soma à base; se a competência já estiver carregada, o arquivo novo a substitui. **Limpar a base** recomeça do zero.

A base fica guardada no próprio navegador (IndexedDB, CSV original compactado: cerca de 10 MB por competência) e volta sozinha ao abrir ou atualizar a página. Nada é enviado para servidores; em computador compartilhado, use **Limpar a base** ao terminar. A tela mostra a competência de cada arquivo, avisa quando o nome da pasta não bate com o conteúdo e quando a mesma competência vem em dois arquivos diferentes.

## O que mudou em relação à versão 28

| | Versão 28 | 2.0 |
| --- | --- | --- |
| Tamanho | 1,1 MB | ~100 KB |
| Processar o extrato de 10/2026 (96.922 linhas) | ~14 s | ~3 s |
| Trocar o modo de análise | 1,4 a 4,7 s | 0,1 a 0,4 s |
| Identificação da equipe | nome da equipe | INE |
| Leitura do CSV | Latin-1 (acentos estragados) | UTF-8 |
| Arquivo importado duas vezes | linhas duplicadas | detectado e ignorado |

Erros de classificação corrigidos (contagens no extrato de 10/2026, estado do RJ):

- Equipe prisional (EAPP) contada como EAP: 420 linhas.
- eMAESM e EMAD contadas como eMulti: 112 e 390 linhas.
- Médico residente (CBO 2231F9) contado como fonoaudiólogo: 164 linhas.
- Médico veterinário (CBO 2233) contado como médico: 17 linhas.
- Equipes homônimas na mesma unidade fundidas numa só: 288 equipes.
- Vínculo 010302 (temporário privado) sem classificação por causa da acentuação: 1.831 linhas.

## Estrutura

```
src/
  config/     regras de negócio editáveis (CBO, tipos de equipe, vínculos, Regional_TAB, rede)
  core/       funções puras, sem tela: normalizar, classificar, avaliar equipes, processar, agregar
  exportar/   gerador XLSX com formatação e cabeçalho da GTIR
  app/        interface (main.ts) e processamento em segundo plano (worker.ts)
testes/       testes automatizados (Vitest), um para cada erro corrigido
scripts/      rodar.ts: processa um extrato pela linha de comando
build.mjs     gera dist/CNES_Gestor_2.0.html (arquivo único) e dist/online/index.html (versão da equipe)
servidor/     servidor da versão online (Flask + SQLite, PythonAnywhere)
```

As regras de negócio ficam em `src/config/padrao.ts`. Itens marcados com `À CLASSIFICAR` aguardam decisão da GTIR.

## Desenvolvimento

Requer Node.js 20 ou mais recente.

```bash
npm install
npm test               # testes
python3 -m unittest discover -s testes/servidor   # testes do servidor (precisa do Flask)
npm run typecheck      # checagem de tipos
npm run build          # gera dist/CNES_Gestor_2.0.html
npm run processar -- extrato.csv saida.json
```

## Dados pessoais

Os extratos do CNES trazem nomes e CNS de profissionais. Eles **nunca** devem ser versionados neste repositório: o `.gitignore` bloqueia arquivos `.csv`, `.xlsx` e a pasta `dados/`.

## Várias medidas no mesmo relatório

Em **Contar**, a medida principal; em **Mostrar também**, outras medidas (ex.: profissionais e carga horária). Cada coluna ganha uma subcoluna por medida, e o grupo **Total** traz o total de cada uma, recontado pela sua própria regra. Com mais de uma medida a tabela mostra só valores (sem %), e a variação entre competências fica para relatórios de uma medida.

## Regras da GTIR (tela Diagnóstico)

A tela Diagnóstico lista o que está sem classificação na base (vínculos, famílias de CBO ainda não revisadas e tipos de equipe desconhecidos) e permite criar regras sem mexer no código:

- **Vínculo:** código completo ou prefixo (`09` alcança `090100` e `090200`); o prefixo mais longo vence.
- **CBO:** família (4 dígitos) ou código completo (6 caracteres); o código vence a família. “Outros” marca a família como revisada sem mudar números.
- **Tipo de equipe:** código do CNES → sigla. Siglas fora da lista da APS ficam como “fora da APS”.

Toda regra exige justificativa e mostra antes de salvar quantos registros, profissionais e equipes mudam. As regras ficam no navegador (com “Desfazer”), podem ser exportadas e importadas em JSON e são citadas na aba “Sobre este relatório” das exportações. O código está em `src/core/regras.ts`.

## Conferência dos relatórios

Os 18 modelos prontos da tela Relatórios são recalculados de forma independente, em Python, e comparados com o motor:

```bash
npx tsx scripts/validar_relatorios.ts extrato.csv relatorios_motor.json   # motor + confere detalhe x célula
python3 validacao/recalcular_relatorios.py relatorios_motor.json relatorios_motor_linhas.json
```

Com o extrato de 10/2026: 69.462 números comparados nos três modos de análise, zero diferenças; 4.210 células da rede com o detalhe batendo com o número.

## Configurações

- **Recorte da rede principal**: município, natureza jurídica, gestão e se exige atender SUS. Antes de salvar, a tela mostra quantos profissionais, unidades e registros entram com o novo recorte.
- **Tabelas de classificação em uso**: vínculos, CBO e tipos de equipe, com a origem de cada linha (padrão, regra da GTIR ou aguardando decisão), quantos registros usam o código e como ele aparece no extrato. “Alterar” abre o mesmo diálogo de regra do Diagnóstico.
- **Logotipo do PDF**.
- **Cópia de segurança**: exporta e restaura num .json a Regional_TAB, as regras, os modelos de relatório, o logotipo e o recorte. Não leva extratos, nomes nem CNS. A restauração pode ser desfeita.
- **Dados guardados**: apagar a base guardada ou voltar todas as configurações ao padrão (também pode ser desfeito).
