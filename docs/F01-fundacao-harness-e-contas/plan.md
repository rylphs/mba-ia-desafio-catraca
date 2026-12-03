# Plano de Implementação: F01. Fundação, Harness e Contas

**Pré-requisitos:**
- Host: Docker (com Compose v2), Git, Node.js 24 LTS (só para conveniência local; tudo roda em containers).
- Imagens: `node:24-bookworm-slim`, `postgres:16-alpine`.
- Dependências: fastify 5, @fastify/view, @fastify/formbody, @fastify/cookie, ejs, kysely, pg, zod, bcryptjs; dev: typescript, tsx, vitest, eslint, typescript-eslint, @types/node, @types/pg.
- Variáveis (todas com padrão): `WEB_PORT`, `COMPOSE_PROJECT_NAME`, `DATABASE_URL`, `SESSION_SECRET`, `NODE_ENV`, `TZ`.
- Detalhes técnicos em `spec.md`; critérios de pronto em `contract.md`.

### Etapa 1: Projeto e ambiente

**1. Projeto Node/TypeScript** - Criar o projeto com TypeScript estrito, lint, Vitest e os scripts npm descritos na spec, além da estrutura de pastas `src/` e `tests/`.

**2. Configuração e servidor mínimo** - Implementar a leitura validada de configuração, a fábrica do app Fastify com views EJS, o ponto de entrada com encerramento elegante e a rota de saúde que consulta o banco.

**3. Containers** - Escrever o Dockerfile multi-stage e o docker-compose com banco, aplicação e o profile de testes, com healthchecks e portas/nomes de projeto configuráveis.

**4. Scripts do harness** - Criar os scripts de subir, derrubar e rodar os gates, com espera pela saúde, saída clara de endereços e credenciais, isolamento por nome de projeto e limpeza garantida dos containers de gates.

### Etapa 2: Banco e seed

**5. Conexão e migrations** - Configurar o Kysely com os tipos das tabelas, o helper de transação, o CLI de migrations e a migration inicial de usuários e sessões.

**6. Seed idempotente e inicialização** - Implementar a seed das duas contas de organizador e da conta de participante como upsert por e-mail, e o entrypoint do container que roda migrations, seed e servidor, nessa ordem.

**7. Infraestrutura de testes** - Criar o setup global que migra o banco de testes e os helpers compartilhados (app de teste, limpeza do banco, criação de usuário, login) que as features seguintes vão reutilizar.

### Etapa 3: Contas, sessões e layout

**8. Layout e utilitários web** - Criar o layout com cabeçalho por papel, as mensagens flash entre redirecionamentos, as páginas de erro e os helpers de formatação de data e dinheiro.

**9. Sessões** - Implementar a criação, a consulta e a destruição de sessões em banco, com cookie assinado, e o hook que identifica o usuário em toda requisição.

**10. Cadastro, login e logout** - Implementar as páginas e os envios de cadastro de participante, login e logout, com as validações e mensagens do PRD.

**11. Guardas de acesso e páginas provisórias** - Implementar as guardas de organizador e de participante e as páginas provisórias "Meus eventos" e "Meus ingressos", que as features F02 e F03 vão substituir.

### Etapa 4: Harness para agentes e documentação

**12. AGENTS.md e CLAUDE.md** - Escrever o `AGENTS.md` com comandos, regras do produto, fluxo SDD, regras do processo e mapa dos artefatos, conforme a lista obrigatória da spec, e o `CLAUDE.md` apontando para ele.

**13. Estado do projeto** - Criar o `project-state.json` com as sete features, suas pastas e waves, e marcar o status de cada uma segundo a spec.

**14. README** - Escrever o README com Como rodar, Endereços, Credenciais e chave de parceiro, e deixar as seções Mapa dos artefatos, PRs da wave paralela e Decisões estruturadas para serem completadas pelas features seguintes.
