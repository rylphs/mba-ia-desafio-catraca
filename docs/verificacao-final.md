# Verificação final — roteiro completo na `main`

Regra 6 do processo (`AGENTS.md`): depois do último merge, todos os critérios do PRD, inclusive os cross-feature, são exercitados contra a `main` a partir de um clone limpo.

- **Data:** 2026-12-03, das 13:42 às 13:57 (America/Sao_Paulo)
- **Commit:** `5105b71b75b02d80450c465cbd70184c383f68dc` (`main`, depois dos merges dos PRs #1 e #2 e da avaliação da F07)
- **Origem:** clone limpo de `https://github.com/rylphs/mba-ia-desafio-catraca.git`
- **Quem executou:** o agente implementador (Claude Code, modelo `claude-opus-5-5`). Isto é uma verificação de integração, não uma avaliação: as avaliações independentes estão nos relatórios de cada feature (`docs/Fxx-*/reports/`).
- **Como:** os blocos de comando de cada `contract.md` foram extraídos e executados na ordem F01 → F07, exatamente como escritos. Antes de cada contrato de F02 a F07, o ambiente foi recriado com banco vazio (`./scripts/down.sh --volumes && ./scripts/up.sh`). A F01 começa pela própria subida. Modo padrão, com os atrasos reais do gateway e nenhuma variável de ambiente alterada.
- **Adaptações:**
  - arquivos temporários (`/tmp/...`) foram gravados numa pasta de rascunho;
  - no C01 da F01, os placeholders `<url-do-repo>` e `<commit-avaliado>` foram trocados pelo clone já feito no commit acima.
- **Ao final:** `./scripts/down.sh --volumes`; nenhum container restante e `git status` limpo no clone.

## Resultado

| Contrato | Itens | Critérios cobertos | Resultado |
|---|---|---|---|
| F01 · Fundação, Harness e Contas | 13 | F01-AC01..AC08 | 13/13 |
| F02 · Gestão de Eventos e Vitrine | 13 | F02-AC01..AC10, XF01 | 13/13 |
| F03 · Compra de Ingressos e Gateway Simulado | 16 | F03-AC01..AC13, XF02..XF04 | 16/16 |
| F04 · API de Parceiros | 10 | F04-AC01..AC08, XF05, XF06 | 10/10 |
| F05 · Check-in | 10 | F05-AC01..AC08, XF07..XF09 | 10/10 |
| F06 · Acerto do Cancelamento | 8 | F06-AC01..AC06, XF10..XF12 | 8/8 |
| F07 · Painel do Evento | 9 | F07-AC01..AC07, XF13..XF17 | 9/9 |
| **Total** | **79** | **78 critérios (61 por feature + 17 cross-feature)** | **79/79** |

Os 78 identificadores de critério da Seção 9 do PRD aparecem nas tabelas de mapeamento dos sete contratos, sem lacunas.

## Evidências principais

- **Gates:** `./scripts/gates.sh` passou com 33 arquivos e 168 testes, executado uma vez em cada contrato (sete execuções).
- **Rajadas de concorrência, todas em eventos novos:**

  | Rajada | Origem | Resultado |
  |---|---|---|
  | Compras pela vitrine (R07) | 20 rodadas nos gates | `5 ok, 25 sold_out` em todas |
  | Compras pela API (F04-AC06) | 2 rodadas por HTTP | `5 202` / `25 409` em cada, banco `5\|5` |
  | Check-in simultâneo (F05-AC07) | 20 rodadas nos gates + 3 por HTTP | 1 `Entrada liberada` e 4 `Ingresso já utilizado` em todas |
  | Compras simultâneas ao cancelamento (F06) | 20 rodadas nos gates + 3 por HTTP | nenhum ingresso vivo no evento cancelado; nas rodadas HTTP, 13, 20 e 24 compras aceitas, todas acertadas, vagas 0 |

- **Gateway em modo padrão:**
  - faixa rápida: aprovação aplicada 2,47 s depois da compra e recusas em 2,26 s, 3,11 s e 3,88 s;
  - faixa lenta: 32,4 s e 36,4 s;
  - aplicação até 0,25 s depois do vencimento;
  - com a aplicação parada, a resposta vencida foi aplicada assim que ela voltou.
- **Acerto do cancelamento:** já na primeira consulta (1 s), os ingressos apareciam `refunded cancelled`, tanto da vitrine quanto da API. As aprovações e recusas atrasadas foram registradas como `ignored` e os ingressos continuavam `cancelled` aos 45 s.
- **Cruzamento entre features:**
  - **F05 × F06:** com o acerto integrado, o C07 da F05 mostrou `Evento cancelado` para um código cujo ingresso já estava `refunded`, com `checkedIn` falso. O contrato aceita os dois status.
  - **F07 com F02 a F06:** o painel acompanhou a edição de lotação, a mudança de preço (`R$ 350,00`), o check-in (Check-ins 1), o acerto (Estornados 1, Receita `R$ 0,00`) e a rajada da API (Confirmados 5 em 5 s).
