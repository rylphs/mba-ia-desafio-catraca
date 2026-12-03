# Plano de Implementação: F03. Compra de Ingressos e Gateway Simulado

**Pré-requisitos:**
- F01 e F02 concluídas (`done`): sessão e guardas, eventos com `occupied_seats`, página pública com `publicEventSections`.
- Nenhuma biblioteca nova.
- Harness: `./scripts/up.sh`, `./scripts/down.sh --volumes`, `./scripts/gates.sh` (ver `AGENTS.md`).
- Detalhes técnicos em `spec.md`; critérios de pronto em `contract.md`.

### Etapa 1: Modelo de ingressos e gateway simulado

**1. Tabelas de ingressos e tentativas de pagamento** - Criar a migration e os tipos das tabelas de ingressos e de tentativas de pagamento, com as restrições de unicidade e de valores da spec.

**2. Configuração da escala de atrasos** - Acrescentar a escala de atrasos do gateway à configuração, recusando valores menores que 1 fora do ambiente de testes.

**3. Gateway simulado e códigos** - Implementar a tabela de cartões com o sorteio de atraso, a validação do número do cartão, o gerador de códigos de ingresso e os rótulos de status.

### Etapa 2: Compra e resolução

**4. Vagas disponíveis** - Implementar o cálculo de vagas disponíveis conforme R05.

**5. Serviço de compra** - Implementar a compra numa única transação: ocupação condicional da vaga, ingresso pendente com o preço vigente e código único, e a resposta do gateway agendada e persistida.

**6. Resolução e worker** - Implementar a aplicação de uma resposta do gateway somente a ingressos pendentes (liberando a vaga na recusa) e o worker que aplica as respostas vencidas no processo da aplicação, ligado pelo servidor.

**7. Teste de concorrência** - Criar o teste de rajada de compras simultâneas exigido pela R07, repetido em eventos novos.

### Etapa 3: Vitrine e "Meus ingressos"

**8. Área de compra** - Registrar a seção de compra na página pública do evento e a rota de compra, com as respostas para participante, visitante, organizador, cartão inválido, esgotado e evento indisponível.

**9. Meus ingressos** - Substituir a página provisória por "Meus ingressos" com os ingressos do participante, do mais recente para o mais antigo.

**10. Documentação** - Atualizar o `AGENTS.md` com as convenções de compra e ingressos e preencher no README as decisões sobre R07 e sobre a resposta assíncrona do gateway.
