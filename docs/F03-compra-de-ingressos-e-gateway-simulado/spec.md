# Spec Técnica: F03. Compra de Ingressos e Gateway Simulado

**Complexidade:** complex

## 1. Visão Técnica

**O quê:** a compra de um ingresso por evento publicado, com ocupação atômica da vaga (R07), resposta imediata (R06) e resolução assíncrona por um gateway simulado (R08). O gateway sorteia o atraso pela tabela de cartões e persiste a resposta agendada em `payment_attempts`; um worker no processo da aplicação aplica as respostas vencidas, só enquanto o ingresso está `pending`. Inclui a área de compra na página pública do evento (seção de extensão da F02) e "Meus ingressos" (R09).

**Por quê:** a compra é o caminho único de vagas e de ciclo de vida do ingresso. A vitrine usa o serviço agora e a API de parceiros (F04) vai usá-lo depois. Check-in (F05), acerto do cancelamento (F06) e painel (F07) leem os ingressos e os status gravados aqui.

**Escopo:**

**Incluído:**
- Migration `0003_tickets_payments` (tabelas `tickets` e `payment_attempts`) e tipos.
- Configuração `GATEWAY_DELAY_SCALE` (padrão `1`; valor `< 1` só com `NODE_ENV=test`).
- Gateway simulado (tabela de cartões, sorteio do atraso), serviço de compra (`purchaseTicket`), resolução (`applyGatewayResponse`) e worker (`processDuePayments`, `startGatewayWorker`).
- Cálculo de vagas disponíveis (`availableSeats`, R05).
- Seção de compra em `/events/{id}` (`Vagas disponíveis: N`, formulário ou `Ingressos esgotados`) e `POST /events/{id}/purchase`.
- `/my-tickets` real, substituindo a página provisória da F01.
- Teste de concorrência nos gates (30 compras × 5 lugares × 20 rodadas).
- `AGENTS.md` (convenções de compra e ingressos) e `README.md` (Decisões: R07 e gateway).

**Excluído:**
- API de parceiros (F04), que só chama `purchaseTicket` com `{ buyerEmail }` e `channel: 'partner'`.
- Check-in (F05): a coluna `checked_in_at` é criada aqui, mas só a F05 grava nela.
- Acerto do cancelamento (F06): a F06 muda `pending`→`cancelled` e `confirmed`→`refunded` e libera as vagas. A resolução da F03 já ignora o que não está `pending`.
- Painel (F07).

**Contratos de entrada (Consome):**
- F02: `events` (id, status, capacity, price_cents, occupied_seats); `ext.publicEventSections` e `renderPublicEventPage` (página pública); `findPublicEvent`; a validação de lotação da F02 lê `occupied_seats`, que a F03 mantém (XF04).
- F01: sessão (`request.user`), `requireParticipant`, `setFlash`, `newId`/`randomToken`, `formatMoney`/`formatDateTime`.

**Contratos de saída (Provê):**
- `purchaseTicket(db, input, opts)` → `{ ok: true, ticket }` ou `{ ok: false, reason: 'invalid_card' | 'sold_out' | 'event_not_available' }` (F04).
- `tickets` (id `tkt_…`, code, event_id, status, checked_in_at, price_paid_cents, buyer_user_id ou buyer_email, channel) (F04, F05, F06, F07).
- `availableSeats(event)` (F04, F07).
- `applyGatewayResponse(db, ticketId, outcome)`, que só altera ingressos `pending` (F06).
- `ticketStatusLabel(status)` (F05, F07).

## 2. Impacto na Arquitetura

```mermaid
graph TD
    P["Participante"] -->|"POST /events/{id}/purchase"| R["src/tickets/routes.ts"]
    API["F04 API de parceiros"] -.->|"mesmo serviço"| S
    R --> S["purchaseTicket (src/tickets/purchase.ts)"]
    S -->|"1 transação: UPDATE condicional em events + INSERT tickets + INSERT payment_attempts"| DB[("events / tickets / payment_attempts")]
    S --> G["gateway simulado (src/tickets/gateway.ts): outcome + due_at"]
    W["worker 250 ms (src/tickets/worker.ts)"] -->|"SKIP LOCKED: tentativas vencidas"| DB
    W --> A["applyGatewayResponse: WHERE status = 'pending'"]
    A --> DB
    PUB["/events/{id} (F02)"] --> SEC["seção 'purchase' (vagas, formulário ou esgotado)"]
    MY["/my-tickets"] --> DB
```

**Fluxo da compra (R06, R07):**
1. Normaliza o cartão (remove espaços) e exige exatamente 16 dígitos. Se não tiver, devolve `invalid_card` antes de qualquer escrita.
2. Abre a transação e roda `UPDATE events SET occupied_seats = occupied_seats + 1, updated_at = now() WHERE id = $1 AND status = 'published' AND occupied_seats < capacity RETURNING price_cents`.
3. Se o UPDATE não afetou nenhuma linha, lê o evento: inexistente ou não publicado → `event_not_available`; publicado → `sold_out`. A transação é desfeita sem nenhuma escrita.
4. Insere o ingresso `pending` com `price_paid_cents = price_cents` retornado (R03) e um código novo. Usa `ON CONFLICT (code) DO NOTHING`; se não inseriu, gera outro código (até 5 tentativas).
5. Insere a tentativa de pagamento: `outcome` e `due_at = now() + atraso sorteado × GATEWAY_DELAY_SCALE`.
6. Faz o commit e responde. Nada espera o gateway.

O `UPDATE` condicional é atômico: o Postgres serializa as escritas na linha do evento, e cada compra concorrente reavalia `occupied_seats < capacity` sobre o valor já confirmado pela anterior. O `CHECK (occupied_seats <= capacity)` da F02 é a última linha de defesa.

**Fluxo do worker (R08, R11):**
- Roda a cada 250 ms, sem sobrepor execuções.
- Em cada execução, repete até não haver mais tentativas vencidas (máximo 100):
  1. Abre uma transação e trava uma tentativa: `SELECT … FROM payment_attempts WHERE processed_at IS NULL AND due_at <= now() ORDER BY due_at LIMIT 1 FOR UPDATE SKIP LOCKED`.
  2. Chama `applyGatewayResponse` dentro da mesma transação.
  3. Marca `processed_at` e o `result`: `applied` ou `ignored`.
- `applyGatewayResponse`:
  - aprovado → `UPDATE tickets SET status='confirmed' … WHERE id=$1 AND status='pending'`;
  - recusado → `UPDATE tickets SET status='declined' … WHERE id=$1 AND status='pending' RETURNING event_id`. Se atualizou, também roda `UPDATE events SET occupied_seats = occupied_seats - 1 WHERE id = event_id`.
  - Nenhuma linha atualizada → `ignored`, com registro em log.
- As tentativas ficam persistidas, então um reinício da aplicação só adia a aplicação até a primeira execução depois de subir.

## 3. Decisões Técnicas

| Decisão | Abordagem | Alternativa | Trade-off |
|---|---|---|---|
| D1 Ocupação da vaga (R07) | `UPDATE` condicional com `RETURNING` (escolha do usuário) | `SELECT … FOR UPDATE` + checagem em código | Uma instrução atômica, sem lock explícito no código |
| D2 Worker | Consulta a cada 250 ms, uma tentativa por transação com `FOR UPDATE SKIP LOCKED` (escolha do usuário) | Timer por compra + varredura | Um único caminho; seguro com várias instâncias; sobrevive a reinício |
| D3 Escala dos atrasos | `GATEWAY_DELAY_SCALE` positivo (padrão 1); `< 1` faz a configuração falhar fora de `NODE_ENV=test` (escolha do usuário) | Permitir em qualquer ambiente | O produto no ar sempre usa os tempos reais (regra 6 do AGENTS.md) |
| D4 Worker nos testes | `buildApp` não liga o worker; `src/server.ts` liga depois do `listen` e desliga no shutdown. Os testes chamam `processDuePayments(db, now)` com um `now` futuro ou ligam o worker com intervalo curto | Worker sempre ligado | Testes determinísticos, sem espera real |
| D5 Código do ingresso | 8 caracteres de `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` via `randomToken`; `ON CONFLICT (code) DO NOTHING` + nova tentativa (até 5) | Capturar a violação de unicidade | `ON CONFLICT` não aborta a transação |
| D6 Cartão | Só os 4 últimos dígitos são persistidos (`card_last4`); espaços são removidos antes da validação | Guardar o número | Nenhum dado sensível no banco |
| D7 Atraso | Uniforme em milissegundos: `min + random × (max − min)`, multiplicado pela escala | Atraso inteiro em segundos | Cobre toda a faixa contínua |
| D8 Área de compra | Seção `purchase` (ordem 10) em `ext.publicEventSections`, visível para todos. Visitante que envia vai para `/login`; organizador que envia recebe `403 Apenas participantes podem comprar ingressos` | Esconder o formulário de quem não é participante | O critério F03-AC12 exige o clique de visitante e de organizador |
| D9 Respostas da compra na vitrine | Sucesso: `302 /my-tickets` + flash. Cartão inválido: `422`, página do evento com a mensagem. Esgotado: `409`, página do evento com `Ingressos esgotados`. Indisponível: `404 Evento não disponível` | Redirecionar com flash em todos os casos | Status verificáveis por `curl`; nada é criado nos erros |

**Suposições registradas:**
- Visitantes e organizadores veem `Vagas disponíveis: N` e o formulário: o PRD descreve o formulário para participantes e não proíbe exibi-lo aos demais.
- Um participante pode comprar mais de um ingresso do mesmo evento, um por compra (R06).
- A coluna Check-in de "Meus ingressos" mostra `não` até a F05 gravar `checked_in_at`.
- Folga do worker: uma resposta é aplicada até 250 ms depois de `due_at`, mais o tempo da transação. Os itens do contrato toleram 0,5 s nas bordas superiores das faixas.

## 4. Visão dos Componentes

| Caminho | Novo/Modificado | Responsabilidades |
|---|---|---|
| `src/db/migrations/0003_tickets_payments.ts` | Novo | tabelas `tickets` e `payment_attempts` (Seção 6) |
| `src/db/migrations/index.ts` | Modificado | registra `0003_tickets_payments` |
| `src/db/schema.ts` | Modificado | `TicketStatus`, `SaleChannel`, `TicketsTable`, `PaymentOutcome`, `PaymentAttemptsTable` |
| `src/config.ts` | Modificado | `GATEWAY_DELAY_SCALE` com a regra de D3 e a mensagem `GATEWAY_DELAY_SCALE < 1 só é permitido com NODE_ENV=test` |
| `src/tickets/codes.ts` | Novo | `TICKET_CODE_ALPHABET`, `newTicketCode()` |
| `src/tickets/gateway.ts` | Novo | `GATEWAY_TABLE`, `decideGatewayResponse(cardNumber, scale, random?)` → `{ outcome, delayMs }`; `normalizeCardNumber`, `isValidCardNumber` |
| `src/tickets/availability.ts` | Novo | `availableSeats(event)` → `cancelled ? 0 : max(0, capacity − occupied_seats)` |
| `src/tickets/purchase.ts` | Novo | `purchaseTicket(db, { eventId, buyer: { userId } \| { email }, channel, cardNumber }, { delayScale, random? })`; tipos `PurchaseResult`, `TicketRow`; `PURCHASE_MESSAGES` |
| `src/tickets/resolution.ts` | Novo | `applyGatewayResponse(conn, ticketId, outcome)` → `'applied' \| 'ignored'` |
| `src/tickets/worker.ts` | Novo | `processDuePayments(db, { now?, limit?, log? })` → número de tentativas processadas; `startGatewayWorker(db, log, intervalMs = 250)` → `stop()` |
| `src/tickets/labels.ts` | Novo | `ticketStatusLabel`: `pending`→`pendente`, `confirmed`→`confirmado`, `declined`→`recusado`, `cancelled`→`cancelado`, `refunded`→`estornado` |
| `src/tickets/routes.ts` | Novo | `registerTicketRoutes(app, db, ext, config)`: registra a seção `purchase`, `POST /events/:id/purchase`, `GET /my-tickets` |
| `src/tickets/placeholder.ts`, `src/views/tickets/my-tickets-placeholder.ejs` | Removido | substituídos por `routes.ts` e `my-tickets.ejs` |
| `src/views/tickets/purchase-section.ejs` | Novo | `Vagas disponíveis: N`; se `N > 0`: formulário `action="/events/{id}/purchase"` com `cardNumber` (`Número do cartão`) e botão `Comprar ingresso`; se `N = 0`: `Ingressos esgotados`, sem formulário; mensagem de erro (`error`) quando houver |
| `src/views/tickets/my-tickets.ejs` | Novo | tabela com cabeçalhos `Evento`, `Data`, `Status`, `Código`, `Valor pago`, `Check-in`; uma linha `<tr data-code="{código}">` por ingresso, com as células nessa ordem (Check-in `sim`/`não`) |
| `src/app.ts` | Modificado | `registerTicketRoutes(app, db, ext, config)` no lugar da página provisória |
| `src/server.ts` | Modificado | liga `startGatewayWorker` depois do `listen` e o para no shutdown |
| `tests/helpers/tickets.ts` | Novo | `buyTicket(app, cookie, eventId, card)`, `CARDS` (`approveFast: 4000000000000001`, `declineFast: …0002`, `approveSlow: …0003`, `declineSlow: …0004`), `resolveAllDue(db)` (processa com `now` + 1 h) |
| `AGENTS.md` | Modificado | convenções: `purchaseTicket` é o único caminho de compra; `availableSeats`; status só mudam `WHERE status = 'pending'`; worker e escala |
| `README.md` | Modificado | Decisões: "R07 sob concorrência" e "Resposta assíncrona do gateway" |

## 5. Contratos de API

| Método | Caminho | Quem | Sucesso | Falhas |
|---|---|---|---|---|
| GET | `/events/{id}` | todos | `200` com a seção de compra | `404 Evento não disponível` (F02) |
| POST | `/events/{id}/purchase` | participante | `302 Location: /my-tickets`, flash `Compra recebida! Aguardando confirmação do pagamento.` | visitante → `302 /login`; organizador → `403 Apenas participantes podem comprar ingressos`; evento indisponível → `404 Evento não disponível`; cartão inválido → `422`, página do evento com `Número do cartão inválido`; sem vaga → `409`, página do evento com `Ingressos esgotados` |
| GET | `/my-tickets` | participante | `200` com a tabela | visitante → `302 /login`; organizador → `403 Acesso restrito a participantes` (F01) |

Corpo da compra (formulário): `cardNumber=4000000000000001`.

**Resultado do serviço (para a F04):**
```json
{ "ok": true, "ticket": { "id": "tkt_k3f9q2m7xw4a", "code": "K7PX2QMA", "status": "pending", "eventId": "evt_…", "pricePaidCents": 10000 } }
{ "ok": false, "reason": "sold_out" }
{ "ok": false, "reason": "event_not_available" }
{ "ok": false, "reason": "invalid_card" }
```

**Tabela do gateway (R08):**

| Final do cartão | Resultado | Atraso (escala 1) |
|---|---|---|
| `0001` | `approved` | 2–5 s |
| `0002` | `declined` | 2–5 s |
| `0003` | `approved` | 30–40 s |
| `0004` | `declined` | 30–40 s |
| outro | `declined` | 2–5 s |

## 6. Modelo de Dados

**Tabela `tickets`**

| Coluna | Tipo | Nulo | Padrão | Descrição |
|---|---|---|---|---|
| `id` | `text` | não | — | `tkt_` + 12 caracteres |
| `code` | `text` | não | — | 8 caracteres de `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` |
| `event_id` | `text` | não | — | FK `events` |
| `buyer_user_id` | `text` | sim | — | participante (vitrine) |
| `buyer_email` | `text` | sim | — | comprador da API (F04) |
| `channel` | `text` | não | — | `showcase`, `partner` |
| `status` | `text` | não | `'pending'` | `pending`, `confirmed`, `declined`, `cancelled`, `refunded` |
| `price_paid_cents` | `integer` | não | — | preço do evento no momento da compra |
| `checked_in_at` | `timestamptz` | sim | — | gravado pela F05 (`checkedIn` = não nulo) |
| `created_at` | `timestamptz` | não | `now()` | — |
| `updated_at` | `timestamptz` | não | `now()` | — |

Restrições e índices: `tickets_pkey`; `tickets_code_key UNIQUE (code)`; `tickets_code_check CHECK (code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$')`; `tickets_status_check`; `tickets_channel_check`; `tickets_price_check CHECK (price_paid_cents > 0)`; `tickets_buyer_check CHECK (buyer_user_id IS NOT NULL OR buyer_email IS NOT NULL)`; FKs `event_id → events(id)` e `buyer_user_id → users(id)`; `tickets_event_status_idx (event_id, status)`; `tickets_buyer_idx (buyer_user_id, created_at DESC)`.

**Tabela `payment_attempts`**

| Coluna | Tipo | Nulo | Padrão | Descrição |
|---|---|---|---|---|
| `id` | `text` | não | — | `pay_` + 12 caracteres |
| `ticket_id` | `text` | não | — | FK `tickets`, `UNIQUE` |
| `card_last4` | `text` | não | — | 4 últimos dígitos |
| `outcome` | `text` | não | — | `approved`, `declined` |
| `due_at` | `timestamptz` | não | — | horário previsto da resposta |
| `created_at` | `timestamptz` | não | `now()` | — |
| `processed_at` | `timestamptz` | sim | — | quando o worker aplicou |
| `result` | `text` | sim | — | `applied`, `ignored` |

Índice `payment_attempts_due_idx (due_at) WHERE processed_at IS NULL`.

**Migration `0003_tickets_payments` (SQL equivalente):**
```sql
CREATE TABLE tickets (
  id text PRIMARY KEY,
  code text NOT NULL CONSTRAINT tickets_code_key UNIQUE
    CONSTRAINT tickets_code_check CHECK (code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$'),
  event_id text NOT NULL REFERENCES events(id),
  buyer_user_id text REFERENCES users(id),
  buyer_email text,
  channel text NOT NULL CONSTRAINT tickets_channel_check CHECK (channel IN ('showcase','partner')),
  status text NOT NULL DEFAULT 'pending'
    CONSTRAINT tickets_status_check CHECK (status IN ('pending','confirmed','declined','cancelled','refunded')),
  price_paid_cents integer NOT NULL CONSTRAINT tickets_price_check CHECK (price_paid_cents > 0),
  checked_in_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tickets_buyer_check CHECK (buyer_user_id IS NOT NULL OR buyer_email IS NOT NULL)
);
CREATE INDEX tickets_event_status_idx ON tickets (event_id, status);
CREATE INDEX tickets_buyer_idx ON tickets (buyer_user_id, created_at DESC);
CREATE TABLE payment_attempts (
  id text PRIMARY KEY,
  ticket_id text NOT NULL CONSTRAINT payment_attempts_ticket_key UNIQUE REFERENCES tickets(id),
  card_last4 text NOT NULL,
  outcome text NOT NULL CONSTRAINT payment_attempts_outcome_check CHECK (outcome IN ('approved','declined')),
  due_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  result text CONSTRAINT payment_attempts_result_check CHECK (result IN ('applied','ignored'))
);
CREATE INDEX payment_attempts_due_idx ON payment_attempts (due_at) WHERE processed_at IS NULL;
```

**Invariante:** `events.occupied_seats` = número de ingressos `pending` + `confirmed` do evento. A F03 mantém esse número na compra (+1) e na recusa (−1); a F06 vai mantê-lo no acerto.

## 7. Estratégia de Testes

| Arquivo | Tipo | Alvo |
|---|---|---|
| `tests/tickets/gateway.test.ts` | Unitário | tabela, faixas de atraso com escala 1 e com escala reduzida, validação do cartão |
| `tests/tickets/codes.test.ts` | Unitário | formato do código |
| `tests/tickets/config.test.ts` | Unitário | regra de `GATEWAY_DELAY_SCALE` |
| `tests/tickets/purchase.test.ts` | Integração | serviço e rota de compra |
| `tests/tickets/resolution.test.ts` | Integração | worker e resolução |
| `tests/tickets/concurrency.test.ts` | Integração | R07 em rajada |
| `tests/tickets/my-tickets.test.ts` | Integração | "Meus ingressos" e preço pago |

| Teste | Asserções | Critério |
|---|---|---|
| `gateway follows the card table` | finais 0001/0002/0003/0004/9999 → outcome correto | F03-AC09 |
| `delays fall in the bands at scale 1` | 1000 sorteios: 2000–5000 ms e 30000–40000 ms; extremos com `random` 0 e 0,999 | F03-AC09 (modo padrão da lógica) |
| `delays are scaled in tests` | escala 0,01 → 20–50 ms e 300–400 ms | F03-AC09 |
| `card must have 16 digits` | `123`, 17 dígitos, letras → inválido; espaços removidos | F03-AC04 |
| `delay scale below 1 requires NODE_ENV=test` | `production` + `0.5` lança erro; `test` + `0.01` aceita; padrão 1 | D3 |
| `ticket codes use the allowed alphabet` | 1000 códigos casam com a regex | F03-AC07 |
| `participant purchase creates pending ticket and redirects` | `302 /my-tickets`, flash, status `pending`, código válido, `occupied_seats` +1, tentativa com `due_at` futuro e `card_last4` | F03-AC01, XF02 |
| `purchase responds without waiting the gateway` | cartão 0003 em < 1000 ms | F03-AC08 |
| `invalid card creates nothing` | `123` e 17 dígitos → `422` + `Número do cartão inválido`; 0 ingressos; vagas iguais | F03-AC04 |
| `sold out page and post` | capacidade 1 ocupada → página com `Ingressos esgotados` e sem formulário; POST → `409` + `Ingressos esgotados`; nenhum ingresso novo | F03-AC05, F03-AC03 |
| `draft, cancelled and missing events refuse purchases` | `404 Evento não disponível`; nada criado | XF03 |
| `visitor and organizer cannot buy` | visitante `302 /login`; organizador `403 Apenas participantes podem comprar ingressos`; nada criado | F03-AC12 |
| `approval confirms and decline frees the seat` | `resolveAllDue` → `confirmed` (vagas iguais) / `declined` (vagas −1); resultado `applied` | F03-AC01, F03-AC02 |
| `worker applies responses with scaled delays` | worker real (intervalo 20 ms, escala 0,01): 0001 confirmado e 0002 recusado em < 1 s; 0003 continua pendente até ~300 ms e confirma depois | F03-AC09, F03-AC03 |
| `response for a non pending ticket changes nothing` | ingresso pendente mudado para `cancelled`; aprovação entregue → continua `cancelled`, resultado `ignored`, vagas iguais | F03-AC11 |
| `due attempts survive a restart` | tentativa vencida criada com o worker parado; novo `processDuePayments` aplica | robustez |
| `30 concurrent purchases on 5 seats, 20 rounds` | por rodada, evento novo: exatamente 5 `ok` e 25 `sold_out`; `occupied_seats` = 5 = pendentes + confirmados; imprime `R07 burst round N/20: 5 ok, 25 sold_out` | F03-AC06 |
| `codes are unique in the database` | inserir código duplicado viola `tickets_code_key` | F03-AC07 |
| `my tickets lists own tickets newest first` | colunas Evento, Data, Status, Código, Valor pago, Check-in; ordem; rótulos `pendente`/`confirmado`/`recusado`; `não`; outro participante não vê | F03-AC13, XF02 |
| `price paid is kept after a price change` | compra a 100,00; preço → 150,00; nova compra; `R$ 100,00` e `R$ 150,00` | F03-AC10, XF03 |
| `capacity check uses occupied seats from purchases` | evento de 2 lugares, um confirmado e um pendente; edição para 1 → `422` com a mensagem (2); para 3 → aceita; página pública `Vagas disponíveis: 1` | XF04 |

Critérios cross-feature que pertencem a este contrato: **XF02 [F01→F03]**, **XF03 [F02→F03]** e **XF04 [F02→F03]**. Os que citam a F03 mas pertencem a outros contratos: XF06 (F04), XF08 (F05), XF11 (F06) e XF14 (F07).
