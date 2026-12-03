# Plano de Implementação: F07. Painel do Evento

**Pré-requisitos:**
- F01 a F06 concluídas (`done`) e integradas na `main`.
- Nenhuma biblioteca nova. Harness: `./scripts/up.sh`, `./scripts/down.sh --volumes`, `./scripts/gates.sh` (ver `AGENTS.md`).
- Detalhes técnicos em `spec.md`; critérios de pronto em `contract.md`.

### Etapa 1: Métricas

**1. Consulta das métricas** - Implementar o cálculo dos seis números de R12 numa única consulta ao banco, contando todos os canais.

### Etapa 2: Seção e documentação

**2. Seção do painel** - Registrar a seção `Painel` na página de gestão pelo ponto de extensão da F02, com os rótulos literais e os atributos `data-metric`.

**3. Documentação** - Registrar no `AGENTS.md` as convenções do painel.
