# Spec Técnica: F05. Check-in

**Complexidade:** simple

## 1. Visão Técnica

**O quê:** uma seção `Check-in` na página de gestão do evento (`/organizer/events/{id}`). O organizador digita o código de um ingresso e recebe exatamente uma das cinco mensagens de R10. Um ingresso confirmado é admitido uma única vez, por uma atualização condicional atômica.

**Por quê:** a entrada no evento depende de um código válido, deste evento, confirmado e ainda não usado (R10). Só o dono do evento faz check-in (R13).

**Escopo:**

**Incluído:**
- Serviço `checkInTicket` com a lista ordenada de R10 e a admissão atômica (`checked_in_at` de nulo para `now()`).
- Seção de gestão registrada pelo ponto de extensão `ext.managementSections` (F02), sem editar arquivos da F02.
- Rota `POST /organizer/events/{id}/check-in`, só para o dono (`404 Evento não encontrado` para os demais).
- Testes, inclusive a disputa de envios simultâneos repetida em ingressos novos.

**Excluído:**
- Painel do evento (F07): ele só lê o `checkedIn` gravado aqui.
- Desfazer check-in ou check-in em lote: não existem no PRD.

**Contratos de entrada (Consome):**
- F02: `loadOwnedEventOr404` (posse e status do evento), `renderManagePage({ sectionData })`, `ext.managementSections`.
- F03: `tickets` (code, event_id, status, checked_in_at).
- F04: ingressos `channel = 'partner'` vivem na mesma tabela; o `checkedIn` aparece em `GET /api/partner/tickets/{id}` sem nenhuma mudança na F04.

**Contratos de saída (Provê):**
- `tickets.checked_in_at` preenchido nos ingressos admitidos (`checkedIn` verdadeiro, usado pela F07).

## 2. Impacto na Arquitetura

```mermaid
graph TD
    ORG["Organizador"] -->|"POST /organizer/events/:id/check-in (code)"| R["src/checkin/routes.ts"]
    R --> G["requireOrganizer + loadOwnedEventOr404 (F02) → 404"]
    G --> S["checkInTicket (src/checkin/service.ts)"]
    S --> Q["SELECT ticket WHERE code AND event_id"]
    S --> U["UPDATE tickets SET checked_in_at = now() WHERE id AND status = 'confirmed' AND checked_in_at IS NULL"]
    R --> P["renderManagePage(sectionData.checkin = resultado)"]
    P --> SEC["seção checkin/section.ejs (ext.managementSections)"]
```

**Lista ordenada (R10):** a primeira condição verdadeira define a mensagem.
1. Nenhum ingresso com esse código **neste** evento (inclui código vazio e código de outro evento) → `Ingresso inválido para este evento`.
2. O evento está `cancelled` → `Evento cancelado`.
3. O ingresso não está `confirmed` → `Ingresso não confirmado`.
4. `checked_in_at` preenchido → `Ingresso já utilizado`.
5. Caso contrário, a atualização condicional admite o ingresso → `Entrada liberada`.

Se a atualização do passo 5 não afetar nenhuma linha (um envio concorrente admitiu o ingresso antes, ou um cancelamento concorrente estornou o ingresso), o serviço relê ingresso e evento e reclassifica pela mesma lista. Assim dois envios simultâneos resultam em exatamente um `Entrada liberada` e um `Ingresso já utilizado`.

## 3. Decisões Técnicas

| Decisão | Abordagem | Alternativa | Trade-off |
|---|---|---|---|
| D1 Atomicidade | `UPDATE … WHERE status = 'confirmed' AND checked_in_at IS NULL RETURNING id`; no Postgres (READ COMMITTED) o segundo envio espera a linha e reavalia o `WHERE`, sem afetar nada | `SELECT … FOR UPDATE` seguido de `UPDATE` | Uma única instrução e nenhuma transação explícita; o caso perdedor é reclassificado |
| D2 Busca | `WHERE code = normalizado AND event_id = :id`: código de outro evento é igual a código inexistente (regra 1 vence todas) | Buscar só pelo código e comparar o evento depois | Não revela que o código existe em outro evento |
| D3 Normalização | `trim()` + `toUpperCase()`; o código não é validado contra o alfabeto antes da busca | Rejeitar formatos inválidos antes | Qualquer código fora do formato simplesmente não existe → regra 1 |
| D4 Status do evento | Lido na mesma consulta do ingresso (junção com `events`), não da linha carregada antes pela rota | Usar o evento já carregado | Um cancelamento que termine entre a carga da página e o check-in é respeitado |
| D5 Resposta da rota | `200` com a página de gestão renderizada e a mensagem em destaque na seção (`data-checkin-result="<resultado>"`) | Redirecionar com flash | A mensagem fica junto do formulário, como pede a Experiência do PRD |
| D6 Seção em evento cancelado | O formulário continua disponível; vale a lista (PRD) | Esconder o formulário | É o comportamento escolhido no PRD |
| D7 Registro da seção | `registerCheckInRoutes(app, db, ext)` empurra a seção `checkin` (order 10) uma única vez | Editar `event-manage.ejs` | Usa o ponto de extensão; a F07 entra com outra ordem sem conflito |

**Suposições registradas:**
- Visitante no POST de check-in → redireciona para `/login`; participante → `403` (guarda `requireOrganizer` da F01).
- O campo do formulário se chama `code`; o valor digitado volta preenchido só quando o resultado não é `Entrada liberada`.

## 4. Visão dos Componentes

| Caminho | Novo/Modificado | Responsabilidades |
|---|---|---|
| `src/checkin/service.ts` | Novo | `CHECKIN_MESSAGES`, tipo `CheckInOutcome` (`invalid`, `event_cancelled`, `not_confirmed`, `already_used`, `admitted`), `normalizeTicketCode`, `checkInTicket(db, eventId, rawCode)` → `{ outcome, message }` |
| `src/checkin/routes.ts` | Novo | `CHECKIN_SECTION_ID = 'checkin'`; `registerCheckInRoutes(app, db, ext)`: registra a seção e o `POST /organizer/events/:id/check-in` |
| `src/views/checkin/section.ejs` | Novo | Seção `Check-in`: resultado em destaque, campo `Código do ingresso` (`name="code"`) e botão `Validar` |
| `src/app.ts` | Modificado | chama `registerCheckInRoutes(app, db, ext)` em `registerRoutes` |
| `tests/helpers/checkin.ts` | Novo | `checkIn(app, cookie, eventId, code)` e `checkInMessage(html)` |
| `tests/checkin/*.test.ts` | Novo | Seção 7 |
| `AGENTS.md` | Modificado | convenção do check-in (serviço único, admissão atômica) |

## 5. Contratos de API

**`POST /organizer/events/{id}/check-in`** (formulário, `code`)
- Dono do evento → `200`, página de gestão com a seção:
  ```html
  <p class="checkin-result" data-checkin-result="admitted" role="status">Entrada liberada</p>
  ```
  `data-checkin-result` ∈ `invalid`, `event_cancelled`, `not_confirmed`, `already_used`, `admitted`; o texto é a mensagem literal de R10.
- Organizador que não é o dono, ou evento inexistente → `404` `Evento não encontrado`; nada muda.
- Visitante → `302 /login`; participante → `403`.

## 6. Modelo de Dados

Sem migrations. Usa `tickets.checked_in_at` (F03, `timestamptz` nulo). `checkedIn` = `checked_in_at IS NOT NULL`.

## 7. Estratégia de Testes

| Arquivo | Alvo |
|---|---|
| `tests/checkin/service.test.ts` | lista ordenada, normalização, admissão única, concorrência |
| `tests/checkin/routes.test.ts` | seção na gestão, POST, posse, integração com vitrine, API e cancelamento |

| Teste | Asserções | Critério |
|---|---|---|
| `unknown and empty codes are invalid` | `ZZZZZZZZ`, `''` e `'   '` → `Ingresso inválido para este evento` | F05-AC01 |
| `code of another event is invalid even when confirmed` | ingresso confirmado de outro evento (inclusive de outro organizador) → inválido | F05-AC02 |
| `cancelled event wins over not confirmed` | ingresso pendente, evento cancelado → `Evento cancelado` | F05-AC03 |
| `pending, declined, cancelled and refunded are not confirmed` | → `Ingresso não confirmado` | F05-AC04 |
| `confirmed is admitted once` | `Entrada liberada`, depois `Ingresso já utilizado`; `checked_in_at` gravado uma vez | F05-AC05 |
| `code is trimmed and uppercased` | `"  abcd2345 "` encontra `ABCD2345` | F05-AC06 |
| `concurrent submissions admit exactly once` | 20 rodadas, cada uma com um ingresso novo e 5 envios simultâneos: exatamente 1 `admitted` e 4 `already_used` | F05-AC07 |
| `other organizer gets 404 and nothing changes` | POST do organizador B → `404 Evento não encontrado`; `checked_in_at` continua nulo | F05-AC08 |
| `section is rendered on the management page` | `Check-in`, `Código do ingresso`, `Validar`, `action="/organizer/events/{id}/check-in"`, também em evento cancelado | Experiência |
| `visitor and participant are blocked` | `302 /login` e `403` | R13 |
| `cancellation through F02 is respected` | cancelar pela rota da F02 → código do evento mostra `Evento cancelado` | XF07 |
| `showcase lifecycle` | confirmado da vitrine → `Entrada liberada`; pendente (`0003`) e recusado (`0002`) → `Ingresso não confirmado` | XF08 |
| `partner tickets` | confirmado comprado pela API → `Entrada liberada` e `GET /api/partner/tickets/{id}` com `checkedIn: true`; confirmado pela API em evento de B → inválido no evento de A | XF09 |

Critérios cross-feature deste contrato: **XF07 [F02→F05]**, **XF08 [F03→F05]**, **XF09 [F04→F05]**. Citam a F05, mas pertencem a outro contrato: XF16 [F05→F07] (F07).
