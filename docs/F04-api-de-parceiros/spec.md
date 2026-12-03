# Spec Técnica: F04. API de Parceiros

**Complexidade:** medium

## 1. Visão Técnica

**O quê:** uma API JSON em `/api/partner` para parceiros listarem eventos à venda, comprarem ingressos em nome de um comprador (identificado só pelo e-mail) e consultarem ingressos de qualquer canal. Toda rota exige o cabeçalho `X-Api-Key`. Campos, status HTTP e códigos de erro são os do PRD, literalmente.

**Por quê:** é o segundo canal de venda. Ele precisa usar exatamente o mesmo serviço de compra da vitrine (`purchaseTicket`, F03), para que vagas, gateway, cancelamento, check-in e painel tratem os dois canais do mesmo jeito (regra 5 do AGENTS.md).

**Escopo:**

**Incluído:**
- `PARTNER_API_KEY` na configuração (padrão `catraca-partner-key`).
- Plugin Fastify com prefixo `/api/partner`, contendo:
  - autenticação por chave no `onRequest`;
  - parser de corpo próprio;
  - handlers de 404 e de erro em JSON.
- `GET /api/partner/events`, `POST /api/partner/events/{eventId}/purchases`, `GET /api/partner/tickets/{ticketId}`.
- Testes (inclusive a rajada de 30 compras pela API) e documentação no `AGENTS.md`.

**Excluído:**
- Check-in (F05), acerto do cancelamento (F06) e painel (F07). Ingressos de parceiros entram neles automaticamente, por virem de `tickets`.
- Paginação, filtros e várias chaves por parceiro: o PRD define uma única chave e nenhum desses recursos.

**Contratos de entrada (Consome):**
- F02: `listShowcaseEvents` (eventos publicados, ordem por data), `toIsoWithOffset`.
- F03: `purchaseTicket` com `buyer: { email }` e `channel: 'partner'`; `tickets` (id, code, event_id, status, checked_in_at); `availableSeats`; `isValidCardNumber`/`normalizeCardNumber`.

**Contratos de saída (Provê):**
- Ingressos com `channel = 'partner'` e `buyer_email`, criados e consultados por HTTP (usados por F05, F06, F07).

## 2. Impacto na Arquitetura

```mermaid
graph TD
    PARC["Parceiro (X-Api-Key)"] --> PL["plugin /api/partner (src/partner/routes.ts)"]
    PL --> AUTH["onRequest: chave → 401 unauthorized"]
    AUTH --> PARSE["parser próprio: corpo como texto"]
    PARSE --> H1["GET /events → listShowcaseEvents + availableSeats"]
    PARSE --> H2["POST /events/:eventId/purchases → valida corpo (422) → purchaseTicket"]
    PARSE --> H3["GET /tickets/:ticketId → tickets"]
    H2 --> SVC["purchaseTicket (F03): mesmo caminho da vitrine"]
    PL --> NF["404 not_found / 500 internal_error em JSON"]
```

**Ordem de verificação da compra:**
1. Chave (`onRequest`, antes do parse do corpo) → `401 unauthorized`.
2. Corpo: precisa ser JSON de objeto, com `buyerEmail` string de e-mail válido e `cardNumber` string de 16 dígitos. Qualquer falha → `422 invalid_request`, mesmo para evento inexistente.
3. `purchaseTicket`: `event_not_available` → `404`; `sold_out` → `409`; sucesso → `202`.

## 3. Decisões Técnicas

| Decisão | Abordagem | Alternativa | Trade-off |
|---|---|---|---|
| D1 Encapsulamento | Plugin Fastify registrado com `prefix: '/api/partner'`; hooks, parser, 404 e error handler valem só dentro dele | Rotas soltas com checagem em cada handler | A ordem de verificação fica garantida para todas as rotas, inclusive as desconhecidas |
| D2 Autenticação | Hook `onRequest` compara `X-Api-Key` com `PARTNER_API_KEY` usando `crypto.timingSafeEqual` (tamanhos diferentes = inválida) | Comparação com `===` | Roda antes do parse do corpo; sem vazamento por tempo de resposta |
| D3 Corpo | O plugin remove os parsers padrão e registra um parser `*` que entrega o corpo como texto; o handler faz `JSON.parse` e valida com Zod | Parser JSON do Fastify | JSON inválido, corpo vazio ou outro `Content-Type` viram `422 invalid_request`, e não `400`/`415` do Fastify |
| D4 Validação | Zod: `buyerEmail` string, sem espaços nas pontas, válida em `z.email()`, gravada em minúsculas; `cardNumber` string que, sem espaços, tem 16 dígitos; campos extras ignorados | Aceitar número JSON no cartão | Cartão só como string evita perda de precisão em números de 16 dígitos |
| D5 Rotas desconhecidas | `setNotFoundHandler` do plugin → `404 {"error":"not_found"}`, depois da checagem da chave | 404 sem chave | Toda rota exige a chave (PRD) |
| D6 Erros inesperados | Error handler do plugin → `500 {"error":"internal_error"}`, com log | Página HTML de erro | O PRD proíbe HTML em `/api/partner/*` |
| D7 Content-Type | Toda resposta usa `application/json; charset=utf-8` | Padrão do Fastify | É o valor literal do PRD |
| D8 Ordem da listagem | Por `startsAt` crescente (a mesma consulta da vitrine) | Sem ordem definida | Determinística; um único caminho de leitura |

**Suposições registradas:**
- `GET /api/partner/events` lista também eventos publicados já iniciados, como a vitrine (R02 não filtra por data).
- A compra pela API não exige que o e-mail corresponda a uma conta. Mesmo que corresponda, o ingresso não fica vinculado a ela (F04-AC08).
- Método diferente numa rota conhecida (ex.: `DELETE /api/partner/events`) responde `404 not_found`.

## 4. Visão dos Componentes

| Caminho | Novo/Modificado | Responsabilidades |
|---|---|---|
| `src/config.ts` | Modificado | `PARTNER_API_KEY` (string, mínimo 1 caractere, padrão `catraca-partner-key`) |
| `src/partner/auth.ts` | Novo | `isValidPartnerKey(header, expected)` com comparação em tempo constante |
| `src/partner/schemas.ts` | Novo | `parsePurchaseBody(raw: string)` → `{ ok: true, data: { buyerEmail, cardNumber } }` ou `{ ok: false }` |
| `src/partner/serializers.ts` | Novo | `toPartnerEvent(event)` → `{ id, name, startsAt, priceCents, availableSeats }`; `toPartnerTicket(ticket)` → `{ ticketId, code, eventId, status, checkedIn }` |
| `src/partner/routes.ts` | Novo | `registerPartnerApi(app, db, config)`: registra o plugin com hooks, parser, rotas, 404 e error handler; `PARTNER_ERRORS` |
| `src/app.ts` | Modificado | chama `registerPartnerApi(app, db, config)` em `registerRoutes` |
| `docker-compose.yml` | Modificado | `PARTNER_API_KEY: ${PARTNER_API_KEY:-catraca-partner-key}` no serviço `app` |
| `tests/helpers/partner.ts` | Novo | `PARTNER_KEY`, `partner(app, method, url, body?, key?)` |
| `tests/partner/*.test.ts` | Novo | Seção 7 |
| `AGENTS.md` | Modificado | convenção: a API de parceiros vive em `src/partner/`, responde só JSON e compra via `purchaseTicket` |

## 5. Contratos de API

Todas as respostas: `Content-Type: application/json; charset=utf-8`.

**Autenticação (todas as rotas, inclusive desconhecidas):** sem `X-Api-Key` ou com valor diferente da chave → `401`
```json
{"error":"unauthorized"}
```

**`GET /api/partner/events`** → `200`
```json
[{"id":"evt_k3f9q2m7xw4a","name":"Jazz no Porão","startsAt":"2026-12-05T21:00:00-03:00","priceCents":10000,"availableSeats":2}]
```

**`POST /api/partner/events/{eventId}/purchases`**
- Corpo: `{"buyerEmail":"ana@example.com","cardNumber":"4000000000000001"}`
- `202` → `{"ticketId":"tkt_p2x8m4k9q3za","code":"K7PX2QMA","status":"pending"}`
- `422` → `{"error":"invalid_request"}`: corpo que não é JSON de objeto, `buyerEmail` ausente ou mal formado, `cardNumber` ausente ou sem 16 dígitos.
- `404` → `{"error":"event_not_available"}`: evento inexistente, em rascunho ou cancelado.
- `409` → `{"error":"sold_out"}`.

**`GET /api/partner/tickets/{ticketId}`**
- `200` → `{"ticketId":"tkt_p2x8m4k9q3za","code":"K7PX2QMA","eventId":"evt_k3f9q2m7xw4a","status":"pending","checkedIn":false}`. Vale para ingressos de qualquer canal.
- `404` → `{"error":"ticket_not_found"}`.

**Rota desconhecida sob `/api/partner`** (com chave válida) → `404 {"error":"not_found"}`.

## 6. Modelo de Dados

Sem tabelas novas. Usa `events` (F02) e `tickets`/`payment_attempts` (F03); as compras de parceiros gravam `channel = 'partner'`, `buyer_email` em minúsculas e `buyer_user_id = NULL`.

## 7. Estratégia de Testes

| Arquivo | Alvo |
|---|---|
| `tests/partner/auth.test.ts` | chave nas três rotas e em rota desconhecida |
| `tests/partner/events.test.ts` | listagem e ciclo de vida (XF05) |
| `tests/partner/purchases.test.ts` | compra, ordem dos erros, rajada, vitrine × API (XF06) |
| `tests/partner/tickets.test.ts` | consulta de ingresso |

| Teste | Asserções | Critério |
|---|---|---|
| `missing or wrong key is 401 on every route` | sem chave e com chave errada → `401 {"error":"unauthorized"}`, inclusive com corpo inválido, evento inexistente e rota desconhecida | F04-AC05 |
| `responses are JSON with charset` | `content-type` = `application/json; charset=utf-8` nas respostas de sucesso e de erro | Experiência |
| `lists only published events with exact fields` | rascunho, publicado e cancelado → só o publicado; chaves exatamente `availableSeats, id, name, priceCents, startsAt`; `startsAt` com `-03:00`; `availableSeats` = lotação − ocupadas | F04-AC01 |
| `listing mirrors the event lifecycle` | rascunho ausente → publicado com `priceCents` 10000 e `availableSeats` = lotação → preço 150,00 vira 15000 → cancelado ausente | XF05 |
| `valid purchase returns 202 pending` | `202` com `ticketId` `tkt_…`, `code` de 8 caracteres e `status: pending`; ingresso `channel = partner`, `buyer_email` em minúsculas, sem `buyer_user_id` | F04-AC02 |
| `error order: invalid body before event` | sem `buyerEmail`, e-mail mal formado, `cardNumber` `"123"`, cartão numérico, corpo não JSON e corpo vazio → `422`, inclusive para evento inexistente | F04-AC03 |
| `unavailable and sold out` | inexistente, rascunho e cancelado → `404 event_not_available`; esgotado → `409 sold_out`; nada é criado | F04-AC03 |
| `30 concurrent API purchases on 5 seats` | duas rodadas com eventos novos, via `inject` em paralelo: 5 × `202` e 25 × `409` | F04-AC06 |
| `slow decline frees the seat` | cartão 0004 → `pending` e `availableSeats` −1; `resolveAllDue` → `declined` e `availableSeats` volta | F04-AC07 |
| `partner purchase is not linked to the participant account` | `buyerEmail` = e-mail do participante → não aparece em `/my-tickets` dele | F04-AC08 |
| `showcase and API share seats and lifecycle` | evento de 2 lugares: uma compra pela vitrine e uma pela API → `availableSeats` 0; a próxima pela API → `409 sold_out`; a vitrine mostra `Ingressos esgotados`; `GET /tickets/{id}` do ingresso da vitrine → `200` com o status | XF06 |
| `ticket lookup` | `200` com as cinco chaves e `checkedIn: false`; depois de gravar `checked_in_at` → `true`; desconhecido → `404 ticket_not_found` | F04-AC04 |

Critérios cross-feature que pertencem a este contrato: **XF05 [F02→F04]** e **XF06 [F03→F04]**. Os que citam a F04 mas pertencem a outros contratos: XF09 (F05), XF12 (F06) e XF15 (F07).
