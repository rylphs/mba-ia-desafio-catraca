# Plano de Implementação: F06. Acerto do Cancelamento

**Pré-requisitos:**
- F02, F03 e F04 concluídas (`done`).
- Branch `feat/F06-acerto-do-cancelamento` em worktree própria, com ambiente isolado: `COMPOSE_PROJECT_NAME=catraca-f06 WEB_PORT=3106` em `up.sh`, `down.sh` e `gates.sh` (AGENTS.md, regra 5 do processo).
- Nenhuma biblioteca nova. Detalhes técnicos em `spec.md`; critérios de pronto em `contract.md`.

### Etapa 1: Acerto na transação do cancelamento

**1. Serviço de acerto** - Implementar o acerto dos ingressos do evento cancelado e a liberação das vagas.

**2. Registro do gancho** - Registrar o acerto como gancho de cancelamento pelo ponto de extensão da F02.

### Etapa 2: Aviso e documentação

**3. Aviso do cancelamento** - Trocar o aviso exibido depois do cancelamento pelo texto da Experiência da F06.

**4. Documentação** - Registrar no `AGENTS.md` as convenções do acerto do cancelamento.
