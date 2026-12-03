# Plano de Implementação: F02. Gestão de Eventos e Vitrine

**Pré-requisitos:**
- F01 concluída (`done`): sessão, `requireOrganizer`, layout, flash, formatação, helpers de teste.
- Nenhuma dependência nova de biblioteca.
- Harness: `./scripts/up.sh`, `./scripts/down.sh`, `./scripts/gates.sh` (ver `AGENTS.md`).
- Detalhes técnicos em `spec.md`; critérios de pronto em `contract.md`.

### Etapa 1: Modelo e regras de eventos

**1. Tabela de eventos** - Criar a migration e os tipos da tabela de eventos, com as restrições de banco que protegem lotação, preço, status e vagas ocupadas.

**2. Fuso e validação** - Implementar a conversão de data e hora local com o fuso fixo do produto e a validação do formulário de evento com as mensagens do PRD.

**3. Consultas e serviço** - Implementar as consultas de evento (do organizador, públicas e da vitrine) e o serviço de criar, editar, publicar e cancelar, com lock da linha do evento e erros tipados para cada situação de estado.

**4. Pontos de extensão** - Criar o registro de extensões de eventos (seções da página de gestão, seções da página pública e hooks de cancelamento) e ligá-lo ao serviço de cancelamento e à fábrica do app.

### Etapa 2: Área do organizador

**5. Lista e criação** - Substituir a página provisória "Meus eventos" pela lista real dos eventos do organizador e implementar o formulário e o envio de criação.

**6. Página de gestão** - Implementar a página de gestão por evento, com detalhes, formulário de edição, ações conforme o status, as seções de extensão e os helpers de carregamento com posse e de renderização reutilizáveis.

**7. Editar, publicar e cancelar** - Implementar as ações da página de gestão com as respostas de sucesso, validação, estado inválido e evento alheio descritas na spec.

### Etapa 3: Vitrine, página pública e handoff

**8. Vitrine e página pública** - Substituir a vitrine vazia pela lista de eventos publicados e não cancelados e criar a página pública do evento com as seções de extensão.

**9. Helpers e convenções para as próximas features** - Criar o helper de teste de criação de eventos e documentar no `AGENTS.md` os pontos de extensão e os helpers da página de gestão.
