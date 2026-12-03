# Plano de Implementação: F05. Check-in

**Pré-requisitos:**
- F02, F03 e F04 concluídas (`done`).
- Branch `feat/F05-check-in` em worktree própria, com ambiente isolado: `COMPOSE_PROJECT_NAME=catraca-f05 WEB_PORT=3105` em `up.sh`, `down.sh` e `gates.sh` (AGENTS.md, regra 5 do processo).
- Nenhuma biblioteca nova. Detalhes técnicos em `spec.md`; critérios de pronto em `contract.md`.

### Etapa 1: Serviço de check-in

**1. Mensagens e normalização** - Definir as cinco mensagens literais de R10 e a normalização do código digitado.

**2. Check-in** - Implementar a lista ordenada de R10 e a admissão atômica, com a reclassificação do envio que perde a disputa.

### Etapa 2: Seção na gestão

**3. Seção de check-in** - Registrar a seção `Check-in` na página de gestão pelo ponto de extensão da F02.

**4. Rota de check-in** - Implementar o envio do código, só para o dono do evento, renderizando a página de gestão com o resultado.

**5. Documentação** - Registrar no `AGENTS.md` as convenções do check-in.
