# Spec Técnica: F06. Acerto do Cancelamento

**Complexidade:** simple

## 1. Visão Técnica

**O quê:** ao cancelar um evento (F02), na mesma transação, todo ingresso `confirmed` vira `refunded`, todo `pending` vira `cancelled` e as vagas ocupadas são liberadas. Respostas atrasadas do gateway não encontram mais ingresso pendente e não mudam nada.

**Por quê:** R11: o cancelamento é irreversível e acerta os ingressos em até 10 s. Fazer o acerto na própria transação do cancelamento torna o resultado imediato e atômico: ou tudo acontece, ou nada.

**Escopo:**

**Incluído:**
- Gancho de cancelamento `settleCancelledEvent(trx, event)`, registrado em `ext.cancellationHooks` (ponto de extensão da F02).
- Aviso após o cancelamento: `Evento cancelado. Ingressos confirmados foram estornados e pendentes foram cancelados.`
- Testes: acerto, preservação de `declined` e `checkedIn`, atomicidade com falha forçada, gateway atrasado, compra concorrente com o cancelamento.

**Excluído:**
- Estorno real em gateway: o gateway é simulado e o estorno é só a mudança de status (PRD).
- Painel (F07): ele só lê os status gravados aqui.

**Contratos de entrada (Consome):**
- F02: `cancelEvent` (trava a linha do evento `FOR UPDATE`, muda o status para `cancelled` e roda os ganchos na mesma transação; se um gancho lança erro, desfaz tudo e a rota mostra `Não foi possível cancelar o evento. Tente novamente.`).
- F03: `tickets.status`; `resolveTicket`/`processDuePayments` só alteram ingressos `WHERE status = 'pending'` e travam o evento antes; o contador `events.occupied_seats`.
- F04: ingressos `channel = 'partner'` (mesma tabela) e `GET /api/partner/tickets/{id}`.

**Contratos de saída (Provê):**
- Ingressos acertados: `refunded` (antes `confirmed`) e `cancelled` (antes `pending`), usados pela F07.

## 2. Impacto na Arquitetura

```mermaid
sequenceDiagram
    participant O as Organizador
    participant R as POST /organizer/events/:id/cancel (F02)
    participant S as cancelEvent (F02)
    participant H as settleCancelledEvent (F06)
    O->>R: Cancelar evento
    R->>S: transação
    S->>S: SELECT evento FOR UPDATE; status published → cancelled
    S->>H: gancho (mesma transação)
    H->>H: UPDATE tickets: confirmed → refunded, pending → cancelled
    H->>H: UPDATE events: occupied_seats − (acertados)
    S-->>R: COMMIT (ou ROLLBACK se algo lançar erro)
    R-->>O: 302 + aviso de acerto
```

**Concorrência (ordem de locks: evento primeiro, depois ingressos):**
- **Compra × cancelamento:** a compra faz `UPDATE events … WHERE status = 'published' AND occupied_seats < capacity`, que trava a linha do evento. Se a compra trava primeiro, o cancelamento espera o commit dela e acerta o ingresso novo. Se o cancelamento trava primeiro, a compra reavalia o `WHERE` depois do commit, não encontra evento publicado e falha com `event_not_available`. Nunca sobra ingresso pendente em evento cancelado.
- **Gateway × cancelamento:** a resolução da F03 trava o evento antes do ingresso. Se resolve antes, o cancelamento acerta o novo status (`confirmed` → `refunded`; `declined` fica). Se resolve depois, o ingresso já não está `pending` e a resposta é registrada como `ignored`.

## 3. Decisões Técnicas

| Decisão | Abordagem | Alternativa | Trade-off |
|---|---|---|---|
| D1 Onde acertar | Gancho síncrono na transação do cancelamento | Job assíncrono após o cancelamento | Acerto imediato (bem dentro dos 10 s) e atômico; o volume é pequeno (eventos até 100.000 lugares, uma instrução `UPDATE`) |
| D2 Instrução | Um único `UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END WHERE event_id = :id AND status IN ('pending', 'confirmed')` | Duas instruções | Uma passada; `declined` e `checked_in_at` intocados por construção |
| D3 Vagas | `occupied_seats = occupied_seats − (linhas acertadas)`, mantendo o invariante "ocupadas = pendentes + confirmados" (fica 0) | `occupied_seats = 0` | Se o invariante estivesse quebrado, a restrição `occupied_seats ≥ 0` do banco denuncia em vez de esconder |
| D4 Registro | `registerCancellationSettlement(ext)` em `src/settlement/register.ts`, chamado em `registerRoutes`; idempotente (não registra duas vezes o mesmo gancho) | Editar `cancelEvent` | Usa o ponto de extensão da F02 |
| D5 Aviso | A constante `EVENT_ACTION_MESSAGES.cancelledOk` (F02) passa a ter o texto do PRD | Flash próprio da F06 | O aviso é o da Experiência da F06; só a string muda e nenhum critério da F02 depende do texto antigo |
| D6 Atualização de `updated_at` | Os ingressos acertados têm `updated_at = now()` | Não alterar | Rastreabilidade do acerto |

**Suposições registradas:**
- `payment_attempts` de ingressos acertados não são apagados: o worker os processa no vencimento e registra `result = 'ignored'` (comportamento da F03), o que também serve de evidência.
- Cancelar duas vezes já responde `409 Evento cancelado não pode ser alterado` (F02); a F06 só garante que o segundo pedido não roda o acerto de novo (a transação para antes dos ganchos).

## 4. Visão dos Componentes

| Caminho | Novo/Modificado | Responsabilidades |
|---|---|---|
| `src/settlement/service.ts` | Novo | `settleCancelledEvent(trx, event)` → `{ refunded, cancelled }`: acerta ingressos e libera as vagas |
| `src/settlement/register.ts` | Novo | `registerCancellationSettlement(ext)`: empurra o gancho em `ext.cancellationHooks` uma única vez |
| `src/events/service.ts` | Modificado | `EVENT_ACTION_MESSAGES.cancelledOk` = `Evento cancelado. Ingressos confirmados foram estornados e pendentes foram cancelados.` |
| `src/app.ts` | Modificado | chama `registerCancellationSettlement(ext)` em `registerRoutes` |
| `tests/settlement/*.test.ts` | Novo | Seção 7 |
| `AGENTS.md` | Modificado | convenção do acerto do cancelamento |

## 5. Contratos de API

Sem rotas novas. Efeitos observáveis:
- `POST /organizer/events/{id}/cancel` → `302 /organizer/events/{id}`; a página mostra o aviso `Evento cancelado. Ingressos confirmados foram estornados e pendentes foram cancelados.`, o status `Cancelado` e nenhum formulário de edição.
- Falha no acerto → `500` com `Não foi possível cancelar o evento. Tente novamente.` (F02); o evento continua `published`.
- `GET /api/partner/tickets/{id}` → `"status":"refunded"` ou `"cancelled"` imediatamente após o cancelamento.
- "Meus ingressos" → `estornado` / `cancelado`.

## 6. Modelo de Dados

Sem migrations. Transições novas de `tickets.status`: `confirmed → refunded`, `pending → cancelled` (as duas só pelo acerto). `events.occupied_seats` volta a 0 no cancelamento.

## 7. Estratégia de Testes

| Arquivo | Alvo |
|---|---|
| `tests/settlement/settlement.test.ts` | acerto, preservação, atomicidade, gateway atrasado, concorrência |
| `tests/settlement/routes.test.ts` | aviso, "Meus ingressos", API de parceiros, vitrine e edição após o cancelamento |

| Teste | Asserções | Critério |
|---|---|---|
| `confirmed become refunded and pending become cancelled` | depois do cancelamento: `refunded`, `cancelled`; `occupied_seats` = 0 | F06-AC01 |
| `late gateway responses change nothing` | aprovação (`0003`) e recusa (`0004`) atrasadas → `ignored`; status continua `cancelled`; vagas continuam 0 | F06-AC02 |
| `declined stays declined and checked-in is preserved` | `declined` intacto; confirmado com `checked_in_at` → `refunded` com `checked_in_at` igual | F06-AC03 |
| `my tickets shows estornado and cancelado` | rótulos na linha de cada código | F06-AC04 |
| `cancelled event is closed` | vagas 0, página pública `404`, compra na vitrine `404`, pela API `404 event_not_available`, edição e publicação `409` | F06-AC05 |
| `forced failure rolls back everything` | gancho que lança erro depois do acerto → `500` com `Não foi possível cancelar o evento. Tente novamente.`; evento `published`; ingressos e `occupied_seats` inalterados | F06-AC06 |
| `cancel twice does not settle again` | segundo cancelamento → `409 Evento cancelado não pode ser alterado` | Capacidades |
| `purchases racing a cancellation never leave a pending ticket` | 20 rodadas: compras simultâneas ao cancelamento num evento novo → nenhum ingresso `pending` ou `confirmed` no evento cancelado; `occupied_seats` = 0 | Tratamento de Erros |
| `cancel action settles in the same operation` | logo após o `302`: evento fora da vitrine, edição e publicação recusadas, ingressos acertados | XF10 |
| `showcase tickets: estornado, and cancelado after a late approval` | confirmado → `estornado`; pendente `0003` → `cancelado`, e continua após `resolveAllDue` | XF11 |
| `partner tickets are settled` | API: confirmado → `refunded`, pendente → `cancelled`; continua `cancelled` após a resposta atrasada; nova compra pela API → `404 event_not_available` | XF12 |

Critérios cross-feature deste contrato: **XF10 [F02→F06]**, **XF11 [F03→F06]**, **XF12 [F04→F06]**. Citam a F06, mas pertencem a outro contrato: XF17 [F06→F07] (F07).
