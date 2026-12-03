# Spec Técnica: F07. Painel do Evento

**Complexidade:** simple

## 1. Visão Técnica

**O quê:** uma seção `Painel` na página de gestão do evento (`/organizer/events/{id}`) com seis números de R12: Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita e Estornados. Cada número fica num elemento com `data-metric` estável. Os números são calculados no banco a cada carregamento, contando todos os canais.

**Por quê:** o organizador acompanha vendas e porta (R12). Os números dependem do que as outras features gravam: o preço pago (F03), o canal de parceiros (F04), o check-in (F05) e o acerto do cancelamento (F06).

**Escopo:**

**Incluído:**
- Consulta agregada `loadEventMetrics` (uma instrução, contagens com `FILTER`).
- Seção `dashboard` registrada por `ext.managementSections` (F02), sem editar arquivos da F02. Aparece também quando a página é renderizada por um POST da seção de check-in (F05), porque `renderManagePage` renderiza todas as seções.
- Testes de cada número e dos critérios cross-feature.

**Excluído:**
- Atualização automática (o PRD pede "recarregar para atualizar"), cache, gráficos e exportação.

**Contratos de entrada (Consome):**
- F02: `capacity` e `status` do evento; `ext.managementSections`; posse garantida pela rota de gestão (`404` para outro organizador).
- F03: `tickets.status`, `tickets.price_paid_cents`.
- F04: ingressos `channel = 'partner'` (mesma tabela, sem filtro de canal).
- F05: `tickets.checked_in_at`.
- F06: ingressos `refunded` e `cancelled`.

## 2. Impacto na Arquitetura

```mermaid
graph TD
    P["GET /organizer/events/:id (F02) / POST check-in (F05)"] --> RM["renderManagePage → renderSections"]
    RM --> SEC["seção dashboard (order 5)"]
    SEC --> L["loadEventMetrics(db, event)"]
    L --> Q["SELECT count(*) FILTER (…) , sum(price_paid_cents) FILTER (…) FROM tickets WHERE event_id"]
    SEC --> V["dashboard/section.ejs (data-metric)"]
```

**Definições (R12):**

| Métrica | `data-metric` | Cálculo |
|---|---|---|
| Confirmados | `confirmed` | `count(*) FILTER (WHERE status = 'confirmed')` |
| Pendentes | `pending` | `count(*) FILTER (WHERE status = 'pending')` |
| Check-ins | `checkins` | `count(*) FILTER (WHERE status = 'confirmed' AND checked_in_at IS NOT NULL)` |
| Vagas disponíveis | `available` | `0` se o evento está `cancelled`; senão `max(0, capacity − pendentes − confirmados)` (R05) |
| Receita | `revenue` | `coalesce(sum(price_paid_cents) FILTER (WHERE status = 'confirmed'), 0)`, formatada com `formatMoney` (`R$ 350,00`) |
| Estornados | `refunded` | `count(*) FILTER (WHERE status = 'refunded')` |

## 3. Decisões Técnicas

| Decisão | Abordagem | Alternativa | Trade-off |
|---|---|---|---|
| D1 Fonte das vagas | Calculadas das contagens de ingressos, com a fórmula literal de R05 | Usar `events.occupied_seats` | Independente do contador da compra; os dois coincidem pelo invariante (testado) |
| D2 Consulta | Uma única instrução com `FILTER`, usando o índice `tickets_event_status_idx` | Seis consultas | Um acesso ao banco por carregamento, sem cache (PRD) |
| D3 Leitura do evento | A seção relê `capacity` e `status` do evento na mesma consulta (subconsulta) | Usar a linha carregada pela rota | Números coerentes entre si num único instante |
| D4 Posição | `order: 5`, antes do check-in (`order: 10`) | Depois do check-in | O painel fica no topo das seções e continua visível depois de um check-in |
| D5 Marcação | `<dd data-metric="…">valor</dd>`, um por linha, com o rótulo literal em `<dt>` | Tabela | Fácil de extrair por HTTP (`sed`) e semanticamente uma lista de definições |

**Suposições registradas:** a seção não mostra nada além dos seis números e dos rótulos; os números de um evento em rascunho são todos zero, exceto Vagas disponíveis (= lotação).

## 4. Visão dos Componentes

| Caminho | Novo/Modificado | Responsabilidades |
|---|---|---|
| `src/dashboard/service.ts` | Novo | `EventMetrics` e `loadEventMetrics(db, eventId)` → `{ confirmed, pending, checkins, available, revenueCents, refunded }` |
| `src/dashboard/register.ts` | Novo | `DASHBOARD_SECTION_ID = 'dashboard'`; `registerDashboard(db, ext)` empurra a seção uma única vez |
| `src/views/dashboard/section.ejs` | Novo | Seção `Painel` com os seis rótulos e `data-metric` |
| `src/app.ts` | Modificado | chama `registerDashboard(db, ext)` em `registerRoutes` |
| `tests/helpers/dashboard.ts` | Novo | `metricsOf(html)` → objeto com os seis valores (texto) |
| `tests/dashboard/*.test.ts` | Novo | Seção 7 |
| `AGENTS.md` | Modificado | convenção do painel |

## 5. Contratos de API

Sem rotas novas. Na página `/organizer/events/{id}` (dono do evento), dentro da seção:

```html
<section class="dashboard">
  <h2>Painel</h2>
  <dl>
    <div><dt>Confirmados</dt><dd data-metric="confirmed">3</dd></div>
    <div><dt>Pendentes</dt><dd data-metric="pending">1</dd></div>
    <div><dt>Check-ins</dt><dd data-metric="checkins">1</dd></div>
    <div><dt>Vagas disponíveis</dt><dd data-metric="available">1</dd></div>
    <div><dt>Receita</dt><dd data-metric="revenue">R$ 350,00</dd></div>
    <div><dt>Estornados</dt><dd data-metric="refunded">0</dd></div>
  </dl>
</section>
```

Outro organizador → `404 Evento não encontrado`, sem nenhum `data-metric` (F02).

## 6. Modelo de Dados

Sem migrations. Lê `events` (capacity, status) e `tickets` (status, price_paid_cents, checked_in_at) pelo índice `tickets_event_status_idx`.

## 7. Estratégia de Testes

| Arquivo | Alvo |
|---|---|
| `tests/dashboard/metrics.test.ts` | `loadEventMetrics`: cada definição de R12 |
| `tests/dashboard/section.test.ts` | seção na página de gestão e integração com F02–F06 |

| Teste | Asserções | Critério |
|---|---|---|
| `section shows the six labelled metrics` | rótulos literais e os seis `data-metric`; evento novo: 0, 0, 0, lotação, `R$ 0,00`, 0 | F07-AC01 |
| `confirmed includes checked-in; checkins only confirmed checked-in` | 2 confirmados, 1 com check-in → Confirmados 2, Check-ins 1; estornado com check-in não conta em Check-ins | F07-AC02 |
| `revenue sums the price paid by confirmed tickets` | 100 + 100 + 150 (preço alterado no meio) = `R$ 350,00`; pendente, recusado, cancelado e estornado não somam | F07-AC03, XF14 |
| `available follows R05` | lotação − pendentes − confirmados; igual a `capacity − occupied_seats`; 0 quando cancelado | F07-AC04 |
| `refunded are counted apart` | estornados fora de Confirmados e de Receita | F07-AC05 |
| `pending drops when the gateway answers` | Pendentes 1 → 0 após `resolveAllDue`, visível ao recarregar | F07-AC06, XF14 |
| `other organizer gets 404` | `404`, sem `data-metric` | F07-AC07 |
| `capacity edit and cancellation through F02` | lotação 2 → 3 aumenta Vagas em 1; após cancelar, 0 | XF13 |
| `partner burst counts` | 30 compras simultâneas pela API em 5 lugares + resolução → Confirmados 5, Vagas 0 | XF15 |
| `check-ins come from F05` | `Entrada liberada` → Check-ins 1; `Ingresso já utilizado` → 1; Confirmados igual; painel visível na resposta do POST | XF16 |
| `settlement through F06` | 1 confirmado + 1 pendente, cancelar → 0, 0, 0, 0, `R$ 0,00`, 1 | XF17 |

Critérios cross-feature deste contrato: **XF13 [F02→F07]**, **XF14 [F03→F07]**, **XF15 [F04→F07]**, **XF16 [F05→F07]**, **XF17 [F06→F07]**. Nenhum critério cross-feature que cite a F07 pertence a outro contrato.
