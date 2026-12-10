# CNES Gestor 2.0

Ferramenta da **GTIR (Gestão Técnica da Informação e Regionalização) da Fundação Municipal de Saúde de Niterói** para analisar os extratos de profissionais do CNES baixados do [Elasticnes](https://elasticnes.saude.gov.br/profissionais).

Para quem usa, é um único arquivo HTML que funciona offline: abrir no navegador, arrastar o CSV e pronto. Nada é enviado para servidores.

> **Estado:** prévia. Telas prontas: Importar e processar, Dashboard, Equipes, Profissionais e Unidades (com a Regional_TAB editável). Em construção: Relatórios, Diagnóstico e Configurações.

## Como usar

1. Baixe o arquivo [`dist/CNES_Gestor_2.0.html`](dist/CNES_Gestor_2.0.html) e abra no Chrome ou Edge.
2. No Elasticnes, exporte o extrato de profissionais da UF RJ em **CSV**.
3. Arraste o CSV para a tela **Importar e processar**.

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
build.mjs     gera dist/CNES_Gestor_2.0.html em arquivo único
```

As regras de negócio ficam em `src/config/padrao.ts`. Itens marcados com `À CLASSIFICAR` aguardam decisão da GTIR.

## Desenvolvimento

Requer Node.js 20 ou mais recente.

```bash
npm install
npm test               # testes
npm run typecheck      # checagem de tipos
npm run build          # gera dist/CNES_Gestor_2.0.html
npm run processar -- extrato.csv saida.json
```

## Dados pessoais

Os extratos do CNES trazem nomes e CNS de profissionais. Eles **nunca** devem ser versionados neste repositório: o `.gitignore` bloqueia arquivos `.csv`, `.xlsx` e a pasta `dados/`.
