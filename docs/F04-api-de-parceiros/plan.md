# Plano de Implementação: F04. API de Parceiros

**Pré-requisitos:**
- F02 e F03 concluídas (`done`): eventos, vitrine, serviço de compra, ingressos, worker do gateway.
- Nenhuma biblioteca nova.
- Harness: `./scripts/up.sh`, `./scripts/down.sh --volumes`, `./scripts/gates.sh` (ver `AGENTS.md`).
- Detalhes técnicos em `spec.md`; critérios de pronto em `contract.md`.

### Etapa 1: Base da API

**1. Chave de parceiro** - Acrescentar a chave de parceiro à configuração e ao ambiente do Compose, com o valor padrão documentado no README.

**2. Plugin da API** - Criar o escopo `/api/partner` com a verificação da chave antes de qualquer outra coisa, o parser de corpo próprio e as respostas JSON para rota desconhecida e erro inesperado.

**3. Validação e serialização** - Implementar a validação do corpo de compra e a serialização de eventos e ingressos nos formatos fixados pelo PRD.

### Etapa 2: Rotas e documentação

**4. Listagem de eventos** - Implementar a listagem dos eventos publicados e não cancelados com vagas disponíveis.

**5. Compra** - Implementar a compra pelo serviço de compra da F03, com a ordem de erros do PRD.

**6. Consulta de ingresso** - Implementar a consulta de ingresso de qualquer canal.

**7. Documentação** - Registrar no `AGENTS.md` as convenções da API de parceiros.
