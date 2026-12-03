# Catraca

## 1. Resumo Executivo

A Catraca é um produto web de venda de ingressos para eventos pequenos — shows em bar, workshops e meetups. Organizadores criam e operam os próprios eventos (editam, publicam, cancelam, fazem o check-in do público e acompanham um painel por evento); participantes criam conta, compram um ingresso por compra numa vitrine pública e veem os próprios ingressos com um código único; parceiros externos vendem o mesmo estoque por uma API HTTP de contrato fixo, autenticada por chave. O pagamento passa por um gateway externo — simulado no modo padrão — que responde de forma assíncrona, depois de segundos ou dezenas de segundos.

O valor central é a **consistência quando as features se encontram**. A tentativa anterior entregou features que funcionavam sozinhas e falhavam juntas: um evento cancelado continuava deixando gente entrar, o painel somava estorno como receita e um show de 100 lugares vendeu 112 ingressos num pico de vendas. O MVP da Catraca trata as regras que atravessam features (R01–R13) como o próprio produto: um único conjunto de vagas compartilhado por todos os canais de venda e garantido sob concorrência, um único ciclo de vida de ingresso que todas as features leem e escrevem do mesmo jeito, e um cancelamento irreversível que acerta todos os ingressos e nunca é desfeito por uma resposta atrasada do gateway.

Em alto nível, a Catraca é uma única aplicação web Node.js/TypeScript renderizada no servidor, com PostgreSQL, que sobe com um único comando via Docker Compose e com a seed carregada. As compras nascem `pending` dentro de uma transação que ocupa a vaga de forma atômica, a resposta volta imediatamente e um worker em segundo plano aplica depois o resultado do gateway — mas somente em ingressos que ainda estão pendentes.

## 2. Problema e Oportunidade

### O Problema

**Venda acima da lotação sob concorrência**
- Um show de 100 lugares vendeu 112 ingressos (12% acima da lotação) num pico de vendas na primeira tentativa.
- Cada ingresso excedente vira estorno, comprador irritado na porta e lotação do local estourada.
- A lógica "verifica e depois insere" passa em todo teste de requisição única e só falha com requisições simultâneas.

**Features que discordam sobre o mesmo ingresso**
- Um evento cancelado continuou liberando entrada porque o check-in ignorava o estado do evento.
- O painel somou estornos como receita porque não sabia que o status estornado existia.
- Vendas pela API de parceiros correm o risco de ficar invisíveis para lotação, painel ou check-in se forem um caminho de código separado.

**Pagamentos assíncronos que concorrem com ações do organizador**
- O gateway responde em 2–5 s para a maioria dos cartões e em 30–40 s para os lentos.
- Uma aprovação atrasada que chega depois do cancelamento pode ressuscitar um ingresso como confirmado.
- Esperar o gateway dentro da requisição de compra trava o comprador por até 40 s.

**Dados de organizador vazando entre contas**
- Páginas de gestão acessadas por URL podem expor evento, números e ingressos de outro organizador se a posse só for verificada na listagem.

### A Oportunidade

- **Venda acima da lotação → ocupação atômica de vaga:** a transação de compra ocupa a vaga com uma única escrita condicional (ou um lock de linha) no evento, de modo que as vagas ocupadas nunca passam da lotação, qualquer que seja o canal ou a concorrência; comprovado por um teste automatizado de rajada repetido em eventos novos.
- **Features que discordam → um único modelo de ingresso e um único serviço de compra:** vitrine e API de parceiros chamam o mesmo serviço de compra; check-in, cancelamento e painel leem os mesmos status de ingresso e a mesma definição de vagas ocupadas (R05).
- **Pagamentos concorrentes → resolução só de pendentes:** o resultado do gateway é aplicado com "atualize somente se ainda estiver pendente", e o cancelamento acerta todos os ingressos na mesma transação que cancela o evento, então uma resposta atrasada não encontra nada para mudar.
- **Vazamento de dados → posse verificada a cada requisição:** toda rota de organizador carrega o evento filtrando pelo organizador logado; um evento alheio é indistinguível de um evento inexistente.

## 3. Público-Alvo

### Usuários Principais

**Visitante**
- Sem login; navega pela vitrine de eventos publicados.
- Precisa ver nome, data/hora, local, preço e se ainda há vagas.
- É redirecionado ao login antes de comprar e nunca chega à área de organizador.

**Participante**
- Cria conta com nome, e-mail e senha; entra e sai.
- Compra um ingresso por compra com um cartão de 16 dígitos e espera resposta imediata.
- Confere "Meus ingressos" (evento, status e código), recarregando a página para ver o resultado do gateway.

**Organizador**
- Contas criadas apenas pela seed; não se cadastra pelo produto.
- Cria, edita, publica e cancela os próprios eventos numa página de gestão por evento, com URL própria.
- Faz o check-in na porta pelo código do ingresso e acompanha o painel do evento (confirmados, pendentes, check-ins, vagas disponíveis, receita, estornados).

**Parceiro (sistema externo)**
- Vende ingressos programaticamente por `/api/partner/*`, autenticado pelo cabeçalho `X-Api-Key`.
- Depende de um contrato fixo: campos, status HTTP e códigos de erro exatos.
- Suas compras não ficam vinculadas a contas de participante, mas contam em tudo exatamente como as da vitrine.

### Perfil Comportamental

Todas as personas atuam sobre o mesmo estoque pequeno (eventos de 1 a algumas centenas de lugares) e esperam que o produto concorde consigo mesmo: o que a vitrine mostra, o que a API lista, o que a porta aceita e o que o painel conta precisam descrever os mesmos ingressos no mesmo momento — no máximo depois de recarregar a página (não há atualização em tempo real).

## 4. Objetivos

### Objetivos do Produto

1. **Garantir** que as vagas ocupadas nunca passem da lotação sob compras simultâneas de qualquer canal.
2. **Manter** todas as features consistentes com o ciclo de vida único do ingresso (pending, confirmed, declined, cancelled, refunded) e com o campo `checkedIn`.
3. **Responder** às compras imediatamente e aplicar o resultado do gateway de forma assíncrona, sem nunca sobrescrever um ingresso já acertado.
4. **Acertar** os cancelamentos de forma irreversível e rápida.
5. **Subir** o produto inteiro, com a seed, com um único comando a partir de um clone limpo, usando no host apenas Docker, Git e Node.js.

### Métricas de Sucesso

1. 30 compras simultâneas pela API de parceiros num evento novo de 5 lugares produzem exatamente 5 × `202` e 25 × `409`, em 20 de 20 rodadas consecutivas (teste automatizado nos gates) e em 2 de 2 rodadas manuais com o comando de rajada de F04-AC06.
2. Depois do último merge, os 78 critérios de aceite da Seção 9 — incluindo os 17 cross-feature (XF01–XF17) e todos os números do painel — passam na `main` a partir de um clone limpo.
3. A resposta da compra volta em menos de 1 s para qualquer cartão (inclusive os de 30–40 s); um cartão final `0001` aparece `confirmado` em até 5 s da compra.
4. Após o cancelamento, 100% dos ingressos confirmados ficam `refunded` e 100% dos pendentes ficam `cancelled` em até 10 s, e 0 ingressos mudam de status quando o gateway responde depois (verificado 45 s após a compra).
5. `./scripts/up.sh` sobe o produto com a seed carregada, com zero passos manuais; `./scripts/down.sh` deixa 0 containers do projeto rodando e a porta 3000 fechada; um segundo `up` funciona e roda a seed de novo.

## 5. Histórias de Usuário

### F01. Fundação, Harness e Contas
- Como desenvolvedor ou avaliador, quero rodar `./scripts/up.sh` num clone limpo para que produto, banco e seed subam sem nenhum outro passo.
- Como desenvolvedor ou avaliador, quero rodar `./scripts/down.sh` para que todo container e porta abertos pela subida sejam liberados.
- Como desenvolvedor ou agente, quero rodar `./scripts/gates.sh` para que lint, typecheck e testes automatizados rodem em containers e devolvam um único código de saída.
- Como agente de código, quero um `AGENTS.md` na raiz para encontrar num só lugar os comandos do harness, as regras do projeto e o mapa dos artefatos.
- Como visitante, quero criar uma conta de participante com nome, e-mail e senha para poder comprar ingressos.
- Como participante ou organizador, quero entrar com e-mail e senha e sair para que minha sessão controle o que posso fazer.
- Como sistema, quero criar pela seed, de forma idempotente, dois organizadores e um participante para que toda execução comece com credenciais conhecidas e sem erro de chave duplicada.
- Como sistema, quero impedir visitantes e participantes de acessar a área de organizador para que só organizadores cheguem a ela.

### F02. Gestão de Eventos e Vitrine
- Como organizador, quero criar um evento com nome, data e hora de início, local, lotação e preço para que ele exista como rascunho.
- Como organizador, quero ver a lista dos meus eventos com o status de cada um para abrir a página de gestão de cada evento.
- Como organizador, quero que cada evento tenha uma página de gestão com URL própria para editar, publicar e cancelar ali.
- Como organizador, quero editar os dados, a lotação e o preço de um evento para ajustá-lo antes ou durante as vendas.
- Como organizador, quero publicar um rascunho para que ele apareça na vitrine e aceite compras.
- Como organizador, quero cancelar um evento publicado para que ele pare de vender, saia da vitrine e fique somente leitura para sempre.
- Como visitante, quero ver a vitrine de eventos publicados e não cancelados e abrir a página de um evento para decidir a compra.
- Como organizador, quero que outros organizadores não consigam ver nem operar meus eventos, nem pela URL, para que meus dados fiquem privados.

### F03. Compra de Ingressos e Gateway Simulado
- Como participante, quero comprar um ingresso na página do evento informando um cartão de 16 dígitos para receber na hora um ingresso pendente.
- Como participante, quero ver `Ingressos esgotados` no lugar do formulário de compra quando não houver vaga para saber que não posso comprar.
- Como participante, quero que "Meus ingressos" liste cada ingresso que comprei com evento, status, código e valor pago para acompanhar o pagamento e apresentar o código na porta.
- Como sistema, quero que um ingresso pendente ocupe vaga até a resposta do gateway para que a lotação nunca seja excedida com pagamentos em andamento.
- Como sistema, quero que o gateway simulado responda conforme os quatro últimos dígitos do cartão e o atraso correspondente para que os fluxos de pagamento sejam reproduzíveis sem chaves reais.
- Como sistema, quero que respostas do gateway só alterem ingressos que ainda estão pendentes para que nenhum estado posterior (por exemplo, após cancelamento) seja sobrescrito.
- Como sistema, quero que a ocupação da vaga seja atômica para que compras simultâneas nunca excedam a lotação.

### F04. API de Parceiros
- Como parceiro, quero listar os eventos à venda com vagas disponíveis e preço em centavos para oferecê-los.
- Como parceiro, quero comprar um ingresso para um e-mail de comprador com um número de cartão e receber na hora `202` com id do ingresso, código e status `pending`.
- Como parceiro, quero consultar qualquer ingresso pelo id, de qualquer canal de venda, para acompanhar status e check-in.
- Como parceiro, quero códigos de erro precisos (`unauthorized`, `invalid_request`, `event_not_available`, `sold_out`, `ticket_not_found`) para que minha integração reaja corretamente.

### F05. Check-in
- Como organizador, quero digitar o código de um ingresso na página de gestão do meu evento e receber exatamente uma das cinco mensagens de check-in para saber se libero a entrada.
- Como organizador, quero que um ingresso só possa entrar uma vez para que o código não seja reutilizado.
- Como organizador, quero que ingressos de outros eventos, não confirmados ou de evento cancelado sejam recusados com a mensagem certa para que ninguém entre indevidamente.

### F06. Acerto do Cancelamento
- Como organizador, quero que cancelar meu evento estorne todo ingresso confirmado e cancele todo pendente em até 10 segundos para que a situação dos compradores fique resolvida.
- Como participante, quero que meu ingresso de um evento cancelado apareça como `estornado` ou `cancelado` em "Meus ingressos" para saber o que aconteceu.
- Como sistema, quero que respostas atrasadas do gateway não mexam em ingressos já acertados para que um cancelamento nunca seja desfeito.

### F07. Painel do Evento
- Como organizador, quero que a página de gestão mostre Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita e Estornados do evento para saber como vão as vendas e a porta.
- Como organizador, quero que a receita some o que cada ingresso confirmado efetivamente pagou para que mudanças de preço e estornos apareçam corretamente.
- Como organizador, quero que o painel conte igualmente as vendas da vitrine e da API de parceiros para que os números batam com a realidade.

## 6. Funcionalidades

As regras de negócio e os status de ingresso abaixo são a fonte normativa do produto: toda feature, spec e contrato os referencia pelo ID, e os textos entre crases (mensagens, valores de API) são reproduzidos literalmente.

### Regras de Negócio

**Eventos**
- **R01.** Um evento tem nome, data e hora de início, local, lotação (inteiro, mínimo 1) e preço (em reais, maior que zero). A data de início precisa estar no futuro, ao criar e ao editar.
- **R02.** Todo evento nasce como rascunho. Só evento publicado e não cancelado aparece na vitrine e na listagem da API de parceiros e aceita compras.
- **R03.** A lotação nunca pode ficar menor que as vagas ocupadas (R05). Mudança de preço vale só para as compras feitas depois dela.
- **R04.** Cada evento tem uma página de gestão com endereço (URL) próprio, onde o organizador edita, publica, cancela, faz o check-in e vê o painel.

**Vagas e compra**
- **R05.** Vagas ocupadas são os ingressos pendentes mais os confirmados. Vagas disponíveis são a lotação menos as vagas ocupadas; em evento cancelado, são zero.
- **R06.** Cada compra é de um ingresso, feita pelo participante na vitrine ou pelo parceiro na API. A compra nasce pendente, já ocupa vaga e é respondida sem esperar o gateway.
- **R07.** Sem vaga disponível, a compra é recusada: a vitrine exibe `Ingressos esgotados` (no lugar da compra ou como resposta à tentativa) e a API responde `sold_out`. As vagas ocupadas nunca passam da lotação, nem com compras simultâneas.
- **R08.** Quando o gateway aprova, o ingresso fica confirmado. Quando recusa, fica recusado e a vaga é liberada.
- **R09.** Cada ingresso tem um código único, usado no check-in. Em "Meus ingressos", o participante vê o evento, o status e o código de cada ingresso que comprou.

**Check-in**
- **R10.** Na página de gestão do evento, o organizador informa o código de um ingresso. A primeira situação verdadeira da lista abaixo, seguindo a ordem, define a mensagem exibida. Em evento cancelado, a mensagem `Evento cancelado` pode aparecer no lugar do campo de check-in; se o campo continuar disponível, vale a lista.
  1. O código não existe ou é de outro evento: `Ingresso inválido para este evento`
  2. O evento está cancelado: `Evento cancelado`
  3. O ingresso não está confirmado: `Ingresso não confirmado`
  4. O ingresso já passou pelo check-in: `Ingresso já utilizado`
  5. Nenhuma das anteriores: `Entrada liberada`

**Cancelamento**
- **R11.** O organizador pode cancelar um evento publicado, e o cancelamento é irreversível: o evento sai da vitrine e da API, não vende mais e não pode ser editado nem republicado. Em até 10 segundos, os ingressos confirmados passam a estornados e os pendentes a cancelados. Resposta do gateway que chegue depois não muda o status de nenhum deles.

**Painel**
- **R12.** A página de gestão mostra o painel do evento, contando as vendas da vitrine e da API com as definições abaixo.
  - **Confirmados:** ingressos confirmados, inclusive os que já passaram pelo check-in
  - **Pendentes:** ingressos pendentes
  - **Check-ins:** ingressos confirmados que já passaram pelo check-in
  - **Vagas disponíveis:** conforme R05
  - **Receita:** soma do valor pago pelos ingressos confirmados, com o preço vigente no momento de cada compra
  - **Estornados:** ingressos estornados

**Acesso**
- **R13.** Na área de organizador, cada organizador só vê e opera os próprios eventos, inclusive quando acessa diretamente o endereço da página de gestão de um evento de outro organizador. Participante e visitante não acessam a área de organizador.

### Status do Ingresso

Na interface aparece o rótulo; na API, o valor.

| Rótulo (interface) | Valor (API) | Quando se aplica |
|---|---|---|
| pendente | `pending` | compra criada, aguardando a resposta do gateway |
| confirmado | `confirmed` | o gateway aprovou |
| recusado | `declined` | o gateway recusou |
| cancelado | `cancelled` | estava pendente quando o evento foi cancelado |
| estornado | `refunded` | estava confirmado quando o evento foi cancelado |

Ter passado pelo check-in não é um status: é uma informação à parte (na API, o campo `checkedIn`).

### F01. Fundação, Harness e Contas

**Capacidades:**
- **Stack:** servidor Node.js LTS + TypeScript (páginas HTML renderizadas no servidor com formulários HTML simples, mais rotas JSON para a API de parceiros), PostgreSQL 16, Docker Compose. Nenhum runtime além de Docker, Git e Node.js é exigido no host; o resto roda em containers.
- **Endereços:** produto `$WEB = http://localhost:3000`; API de parceiros `$API = http://localhost:3000` (rotas sob `/api/partner`). Porta configurável por `WEB_PORT`; nome do projeto Compose configurável por `COMPOSE_PROJECT_NAME`, para que worktrees em paralelo rodem ambientes isolados.
- **Comandos do harness (raiz do repositório):**
  - `./scripts/up.sh` — constrói as imagens, sobe banco e aplicação, roda migrações e seed, espera `GET /health` responder `200` e imprime `$WEB`/`$API`. Sai com código diferente de zero se a aplicação não ficar saudável em 120 s.
  - `./scripts/down.sh` — para e remove todos os containers e redes que a subida criou (`docker compose down --remove-orphans`); o volume de dados é mantido para que o próximo `up` comprove a idempotência da seed. `./scripts/down.sh --volumes` remove também o volume.
  - `./scripts/gates.sh` — roda lint, typecheck e a suíte completa de testes automatizados (unitários + integração contra um banco de testes descartável) dentro de containers; código de saída `0` só se tudo passar.
- **Seed (upsert idempotente por e-mail, roda em todo `up`):**
  - Organizador A — `org.a@catraca.dev` / `catraca123`, nome "Organizadora A"
  - Organizador B — `org.b@catraca.dev` / `catraca123`, nome "Organizador B"
  - Participante — `participante@catraca.dev` / `catraca123`, nome "Participante Seed"
  - Rodar a seed duas vezes seguidas não gera erro e mantém exatamente essas 3 contas de seed.
- **Contas:** papéis `organizer` e `participant`. Senhas guardadas com hash (bcrypt ou argon2). E-mail único, sem distinção de maiúsculas e sem espaços nas pontas. Nome com 1–100 caracteres; senha com no mínimo 8. O cadastro sempre cria `participant`; não existe forma de criar organizador pelo produto.
- **Sessões:** cookie de sessão HTTP-only, sessões guardadas no PostgreSQL; sair destrói a sessão.
- **Guarda de acesso para `/organizer/*`:** visitante → redirecionado para `/login`; participante → página `403` com `Acesso restrito a organizadores`; organizador → liberado (a posse de cada evento é verificada pela F02).
- **Layout comum:** cabeçalho com link para `/` (Vitrine) e, conforme a sessão, `/signup` + `/login`, ou `/my-tickets` (participante), ou `/organizer/events` (organizador), além do botão de sair.
- **Idioma da interface:** português (pt-BR); datas exibidas em `America/Sao_Paulo` como `dd/mm/aaaa hh:mm`; valores como `R$ 1.234,56`.
- **Arquivos de harness para agentes:** `AGENTS.md` (comandos, regras do projeto, mapa dos artefatos), `CLAUDE.md` apontando para o `AGENTS.md`, `project-state.json` listando cada feature com `status` e `latestReport`, `README.md` com como rodar, endereços e credenciais da seed (as features seguintes e a integração final completam as seções Mapa dos artefatos e Decisões).

**Experiência:**
- `/signup`: formulário Nome, E-mail, Senha → em caso de sucesso o participante fica logado e é redirecionado para `/` com `Conta criada com sucesso`. Erros aparecem acima do formulário, mantendo nome e e-mail digitados.
- `/login`: formulário E-mail, Senha → organizador vai para `/organizer/events`, participante para `/`.
- Sair (POST `/logout`) → redireciona para `/` sem sessão.

**Tratamento de Erros:**
- E-mail duplicado no cadastro → `E-mail já cadastrado`.
- E-mail mal formado → `E-mail inválido`; senha com menos de 8 caracteres → `A senha deve ter pelo menos 8 caracteres`; nome vazio → `Informe seu nome`.
- E-mail ou senha errados → `E-mail ou senha inválidos` (mesma mensagem para os dois casos, sem revelar se a conta existe).
- Banco indisponível na subida → `up.sh` tenta por 120 s e então sai com código diferente de zero, imprimindo o final dos logs dos containers.
- Seed rodando sobre contas existentes → upsert, nunca falha de chave duplicada.

### F02. Gestão de Eventos e Vitrine

**Provê:**
- Registros de evento — id (`evt_` + texto aleatório), organizador, nome, data e hora de início, local, lotação, preço vigente em centavos, status (`draft`, `published`, `cancelled`), contador de vagas ocupadas (usado por F03, F04, F05, F06, F07)
- Listagem da vitrine e estrutura da página pública do evento em `/events/{id}` para eventos publicados e não cancelados (usado por F03)
- Página de gestão por evento em `/organizer/events/{id}`, com guarda de posse e seções que features posteriores preenchem: check-in e painel (usado por F05, F07)
- Ação de cancelar na página de gestão, que marca o evento como `cancelled` e expõe o ponto onde o acerto dos ingressos roda na mesma transação (usado por F06)
- Validação da mudança de lotação contra as vagas ocupadas (usado por F03)

**Capacidades:**
- Campos (R01): Nome com 1–120 caracteres; Data e hora de início (`datetime-local`, interpretada em `America/Sao_Paulo`); Local com 1–200 caracteres; Lotação inteira ≥ 1 (máximo 100000); Preço em reais (`100`, `100,00` ou `100.00`), > 0, no máximo 2 casas decimais, máximo R$ 100.000,00, guardado como centavos inteiros.
- A data e hora de início precisa estar estritamente no futuro ao criar e ao editar (R01).
- Ciclo de vida (R02, R11): nasce `draft` (rótulo Rascunho) → `published` (Publicado) pelo botão Publicar → `cancelled` (Cancelado) por Cancelar evento. Só rascunhos podem ser publicados; só publicados podem ser cancelados; cancelado é final: sem edição, sem publicação, sem compra.
- A lotação nunca pode ficar abaixo das vagas ocupadas (ingressos pendentes + confirmados, R03/R05); a verificação e a atualização rodam na mesma transação, com lock na linha do evento. Aumentar é sempre permitido.
- Mudança de preço vale só para compras feitas depois dela (R03): o evento guarda o preço vigente; cada ingresso guarda o próprio valor pago (F03).
- A vitrine `/` lista eventos publicados e não cancelados, em ordem crescente de data de início, cada um com nome, data/hora, local, preço e link para `/events/{id}` (R02). Rascunho ou cancelado responde `404` em `/events/{id}`.
- Posse (R13): `/organizer/events` lista só os eventos do organizador logado; toda rota `/organizer/events/{id}` (GET e todos os POSTs de ação) carrega o evento filtrando pelo organizador logado e responde `404` com `Evento não encontrado` — sem exibir nenhum dado do evento — quando ele é de outro organizador ou não existe.

**Experiência:**
- `/organizer/events`: tabela Nome, Data, Status, Lotação, Preço + botão `Novo evento`.
- `/organizer/events/new`: formulário de criação → em caso de sucesso redireciona para a página de gestão do evento com `Evento criado como rascunho`.
- `/organizer/events/{id}` (R04): cabeçalho com nome e status; formulário de edição preenchido (oculto quando cancelado, substituído por `Evento cancelado — edição indisponível`); botões `Publicar` (só rascunho) e `Cancelar evento` (só publicado, com confirmação do navegador `Cancelar este evento? Esta ação é irreversível.`); espaços reservados para as seções Check-in (F05) e Painel (F07).
- `/events/{id}` (pública): nome, data/hora, local, preço; área de compra preenchida pela F03.

**Tratamento de Erros:**
- Data de início no passado → `A data de início precisa estar no futuro` (criação e edição).
- Lotação abaixo das vagas ocupadas → `A lotação não pode ser menor que as vagas ocupadas (N)`, onde N é a contagem atual de ocupadas; nada é salvo.
- Lotação inválida → `A lotação deve ser um número inteiro maior ou igual a 1`; preço inválido → `O preço deve ser maior que zero`; nome/local vazios → `Campo obrigatório`.
- Editar, publicar ou cancelar evento cancelado (por exemplo, POST repetido) → página `409` com `Evento cancelado não pode ser alterado`; nada muda.
- Qualquer ação em evento alheio ou inexistente → `404` `Evento não encontrado`; nada muda.

### F03. Compra de Ingressos e Gateway Simulado

**Consome:**
- F02: registros de evento — id, status, lotação, preço vigente em centavos, contador de vagas ocupadas; listagem da vitrine e estrutura da página pública do evento; validação da mudança de lotação contra as vagas ocupadas

**Provê:**
- Serviço de compra — cria um ingresso `pending` para um evento e um comprador (conta de participante ou e-mail do comprador), ocupando a vaga de forma atômica, registrando o valor pago e agendando a resposta do gateway; devolve id, código e status do ingresso, ou um resultado `sold_out` / `event_not_available` / cartão inválido (usado por F04)
- Registros de ingresso — id (`tkt_` + texto aleatório), código único de 8 caracteres, id do evento, status (`pending`, `confirmed`, `declined`, `cancelled`, `refunded`), campo `checkedIn`, valor pago em centavos, comprador (conta de participante ou e-mail do comprador), canal de venda (`showcase`, `partner`) (usado por F04, F05, F06, F07)
- Cálculo de vagas disponíveis conforme R05 — lotação menos vagas ocupadas, zero para evento cancelado (usado por F04, F07)
- Resolução do gateway só para pendentes — uma resposta do gateway altera um ingresso somente enquanto ele ainda está `pending` (usado por F06)

**Capacidades:**
- Um ingresso por compra (R06). O número do cartão precisa ter exatamente 16 dígitos; caso contrário a compra é rejeitada antes de existir qualquer ingresso.
- Vagas ocupadas = pendentes + confirmados; disponíveis = lotação − ocupadas; evento cancelado → 0 (R05).
- Ocupação da vaga (R07): numa única transação, um incremento condicional no contador de ocupadas do evento, que só tem sucesso enquanto `ocupadas < lotação` e o status é `published` (ou um `SELECT … FOR UPDATE` equivalente na linha do evento), seguido da inserção do ingresso. Nenhum resultado de compras simultâneas pode passar da lotação. Comprovado por teste automatizado nos gates: 30 compras simultâneas num evento de 5 lugares resultam em exatamente 5 sucessos, repetido 20 vezes em eventos novos.
- A compra responde sem esperar o gateway (R06): resposta em menos de 1 s para qualquer cartão.
- Gateway simulado (modo padrão; não existe chave de pagamento em nenhuma configuração) responde conforme os 4 últimos dígitos do cartão:
  - `0001` aprovado após 2–5 s; `0002` recusado após 2–5 s; `0003` aprovado após 30–40 s; `0004` recusado após 30–40 s; qualquer outro final recusado após 2–5 s. O atraso é aleatório uniforme dentro da faixa.
  - A resposta agendada é persistida (tentativa de pagamento com horário previsto) e aplicada por um worker em segundo plano no processo da aplicação, consultando no mínimo a cada 500 ms, de modo que as respostas sobrevivem ao fim da requisição.
  - `GATEWAY_DELAY_SCALE` (padrão `1`) multiplica os atrasos; só ambientes de teste podem usar valor menor.
- Resolução (R08): aprovado → `confirmed`; recusado → `declined` e a vaga é liberada (contador de ocupadas decrementado) na mesma transação. Ambos só se aplicam `WHERE status = 'pending'`; um ingresso que não está pendente nunca é alterado (R11).
- Valor pago = preço do evento no momento da compra (R03).
- Código do ingresso (R09): 8 caracteres de `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, único entre todos os ingressos (restrição de unicidade, regerado em caso de colisão).
- Só participantes compram na vitrine; visitantes são redirecionados para `/login`, organizadores recebem `Apenas participantes podem comprar ingressos`.

**Experiência:**
- `/events/{id}` (participante logado): `Vagas disponíveis: N` e um formulário `Número do cartão` + `Comprar ingresso`. Quando N = 0, o formulário é substituído por `Ingressos esgotados` (R07).
- Envio → redireciona para `/my-tickets` com `Compra recebida! Aguardando confirmação do pagamento.`
- Se a vaga foi ocupada entre o carregamento da página e o envio → a página do evento é renderizada de novo com `Ingressos esgotados`.
- `/my-tickets` (R09): uma linha por ingresso comprado pelo participante logado, do mais recente para o mais antigo: Evento, Data, Status (rótulo `pendente`, `confirmado`, `recusado`, `cancelado`, `estornado`), Código, Valor pago, Check-in (`sim`/`não`). Recarregar mostra o status mais recente (sem tempo real).

**Tratamento de Erros:**
- Cartão sem 16 dígitos → `Número do cartão inválido`; nenhum ingresso criado, nenhuma vaga ocupada.
- Sem vaga disponível → `Ingressos esgotados`; nenhum ingresso criado.
- Evento em rascunho, cancelado ou inexistente → `404` `Evento não disponível`.
- Resposta do gateway para ingresso que não está mais pendente → ignorada (registrada em log), sem mudança de estado.
- Queda/reinício do worker → as respostas vencidas continuam sendo aplicadas na consulta seguinte, porque estão persistidas.

### F04. API de Parceiros

**Consome:**
- F02: registros de evento — id, nome, data e hora de início, preço vigente em centavos, status
- F03: serviço de compra; registros de ingresso — id, código, id do evento, status, campo `checkedIn`; cálculo de vagas disponíveis

**Provê:**
- Ingressos do canal de parceiros criados e consultados por HTTP — id do ingresso, código, status, `checkedIn` (usado por F05, F06, F07)

**Capacidades (contrato fixo — campos, status HTTP e códigos de erro não podem mudar, porque parceiros e avaliação dependem deles literalmente):**
- Toda rota exige o cabeçalho `X-Api-Key` igual à chave de parceiro (`PARTNER_API_KEY`, padrão `catraca-partner-key`, documentada no README). Ausente ou inválida → `401` `{"error":"unauthorized"}`, verificado antes de qualquer outra coisa.
- `GET /api/partner/events` → `200` com array de eventos publicados e não cancelados: `{ "id", "name", "startsAt", "priceCents", "availableSeats" }`; `startsAt` em ISO-8601 com offset (ex.: `2026-12-05T21:00:00-03:00`); `availableSeats` conforme R05.
- `POST /api/partner/events/{eventId}/purchases` com JSON `{ "buyerEmail", "cardNumber" }` → `202` `{ "ticketId", "code", "status": "pending" }`. Ordem dos erros depois da chave: corpo inválido (campo faltando, e-mail mal formado, cartão sem 16 dígitos, corpo que não é JSON) → `422` `{"error":"invalid_request"}`; evento inexistente, em rascunho ou cancelado → `404` `{"error":"event_not_available"}`; sem vaga → `409` `{"error":"sold_out"}`.
- `GET /api/partner/tickets/{ticketId}` → `200` `{ "ticketId", "code", "eventId", "status", "checkedIn" }` para ingressos de qualquer canal; inexistente → `404` `{"error":"ticket_not_found"}`.
- IDs são strings (`evt_…`, `tkt_…`). Compras de parceiros não ficam vinculadas a contas de participante (só o e-mail do comprador é guardado), mas usam o serviço de compra da F03, então contam para lotação, painel, check-in e cancelamento exatamente como as da vitrine.

**Experiência:**
- Só JSON, `Content-Type: application/json; charset=utf-8`; nenhuma página de erro HTML em `/api/partner/*` (rotas desconhecidas → `404` `{"error":"not_found"}`).

**Tratamento de Erros:**
- Chave ausente/inválida → `401` `unauthorized`.
- Corpo inválido → `422` `invalid_request`.
- Evento fora de venda → `404` `event_not_available`.
- Esgotado (inclusive ao perder uma disputa concorrente) → `409` `sold_out`.
- Ingresso desconhecido → `404` `ticket_not_found`.

### F05. Check-in

**Consome:**
- F02: status e posse do evento; seção de check-in na página de gestão
- F03: registros de ingresso — código, id do evento, status, campo `checkedIn`
- F04: ingressos do canal de parceiros — código, id do ingresso, `checkedIn` lido de volta por `GET /api/partner/tickets/{ticketId}`

**Provê:**
- Campo `checkedIn` marcado nos ingressos admitidos (usado por F07)

**Capacidades (R10 — a primeira condição verdadeira, nesta ordem, define a mensagem, literal):**
1. O código não existe ou é de outro evento → `Ingresso inválido para este evento`
2. O evento está cancelado → `Evento cancelado`
3. O ingresso não está `confirmed` → `Ingresso não confirmado`
4. O ingresso já passou pelo check-in → `Ingresso já utilizado`
5. Nenhuma das anteriores → `Entrada liberada`, e o `checkedIn` do ingresso passa a verdadeiro
- O código digitado tem espaços removidos nas pontas e é convertido para maiúsculas antes da busca.
- A admissão (caso 5) é uma atualização condicional atômica (`checkedIn = false` → `true`); dois envios simultâneos do mesmo código resultam em um `Entrada liberada` e um `Ingresso já utilizado`.
- Só o dono do evento faz check-in (POST em evento alheio → `404` `Evento não encontrado`, nada muda) (R13).
- Em evento cancelado o campo continua disponível e vale a lista ordenada (logo, um código válido deste evento resulta em `Evento cancelado`).

**Experiência:**
- Seção `Check-in` em `/organizer/events/{id}`: campo `Código do ingresso` + `Validar`. Após o envio, a página mostra a mensagem resultante em destaque acima do formulário e mantém o painel visível.

**Tratamento de Erros:**
- Código vazio → `Ingresso inválido para este evento`.
- Envio duplo simultâneo → exatamente uma admissão.
- Evento alheio → `404`, sem mudança de estado.

### F06. Acerto do Cancelamento

**Consome:**
- F02: ação de cancelar e status do evento
- F03: registros de ingresso — status; resolução do gateway só para pendentes
- F04: ingressos do canal de parceiros — id e status lidos de volta pela API

**Provê:**
- Ingressos acertados — `refunded` (antes confirmados) e `cancelled` (antes pendentes) (usado por F07)

**Capacidades (R11):**
- Na mesma transação que muda o evento para `cancelled`: todo ingresso `confirmed` → `refunded`, todo ingresso `pending` → `cancelled`, e o contador de vagas ocupadas é liberado. O acerto fica visível imediatamente (bem dentro do limite de 10 s).
- Ingressos `declined` continuam `declined`; os valores de `checkedIn` são preservados.
- Respostas do gateway que chegam depois não encontram ingresso pendente e não mudam nada (resolução só de pendentes da F03).
- Evento cancelado: vagas disponíveis 0 (R05), fora da vitrine e da listagem de parceiros, compras recusadas nos dois canais, sem edição, sem republicação.
- Cancelar duas vezes não tem efeito e responde `Evento cancelado não pode ser alterado`.

**Experiência:**
- Depois de confirmar `Cancelar evento`, a página de gestão recarrega com status `Cancelado`, o aviso `Evento cancelado. Ingressos confirmados foram estornados e pendentes foram cancelados.`, sem formulário de edição e com o painel refletindo o acerto.
- Participantes veem `estornado` / `cancelado` em "Meus ingressos" ao recarregar.

**Tratamento de Erros:**
- Falha no meio do acerto → a transação inteira é desfeita; o evento continua `published` e o organizador vê `Não foi possível cancelar o evento. Tente novamente.`
- Aprovação do gateway para ingresso agora cancelado → ignorada.
- Compra concorrente durante o cancelamento → ou termina antes do cancelamento (e é acertada por ele) ou falha com `sold_out`/`event_not_available`; nunca sobra ingresso pendente em evento cancelado.

### F07. Painel do Evento

**Consome:**
- F02: lotação, status e seção do painel na página de gestão do evento
- F03: registros de ingresso — status, valor pago; cálculo de vagas disponíveis
- F04: ingressos do canal de parceiros — contados como os da vitrine
- F05: campo `checkedIn`
- F06: ingressos acertados — `refunded`, `cancelled`

**Capacidades (R12 — rótulos literais):**
- **Confirmados:** ingressos `confirmed`, inclusive os que já passaram pelo check-in.
- **Pendentes:** ingressos `pending`.
- **Check-ins:** ingressos `confirmed` com `checkedIn = true`.
- **Vagas disponíveis:** conforme R05 (lotação − pendentes − confirmados; 0 quando cancelado).
- **Receita:** soma do valor pago dos ingressos `confirmed`, formatada como `R$ 350,00` (estornados, cancelados, recusados e pendentes nunca contam).
- **Estornados:** ingressos `refunded`.
- Conta todos os canais (vitrine e API de parceiros). Calculado no banco a cada carregamento da página (sem cache).

**Experiência:**
- Seção `Painel` em `/organizer/events/{id}` com seis números rotulados, cada um num elemento com atributo estável `data-metric` (`confirmed`, `pending`, `checkins`, `available`, `revenue`, `refunded`), para facilitar a avaliação por HTTP. Recarregar para atualizar.

## 7. Fora de Escopo

**Ambientes e operação**
- Deploy ou qualquer ambiente além do Docker Compose local.
- Atualização em tempo real (WebSockets, polling no navegador); recarregar a página basta.

**Pagamentos e mensagens**
- Gateway de pagamento real, tratamento de dados reais de cartão, chaves de pagamento.
- E-mail, SMS ou notificações push (incluindo recuperação de senha).

**Contas**
- Cadastro de organizador ou gestão de organizadores pelo produto.
- Edição de perfil, recuperação de senha, login social.

**Ingressos**
- Mais de um ingresso por compra, mapa de assentos, categorias de ingresso ou descontos.
- Cancelamento ou transferência de ingresso pelo participante; estornos parciais.
- Vincular compras da API de parceiros a contas de participante.

**Qualidade além das regras de negócio**
- Design visual e app mobile; nenhum critério avalia layout.
- Fusos horários além de um único fuso fixo (`America/Sao_Paulo`).
- Internacionalização; a interface é só em português.

## 8. Grafo de Dependências

### Parte 1: Tabela de Dependências

| # | Feature | Prioridade | Dependências |
|---|---------|------------|--------------|
| F01 | Fundação, Harness e Contas | 1 | Nenhuma |
| F02 | Gestão de Eventos e Vitrine | 1 | F01 |
| F03 | Compra de Ingressos e Gateway Simulado | 1 | F01, F02 |
| F04 | API de Parceiros | 1 | F02, F03 |
| F05 | Check-in | 1 | F02, F03, F04 |
| F06 | Acerto do Cancelamento | 1 | F02, F03, F04 |
| F07 | Painel do Evento | 1 | F02, F03, F04, F05, F06 |

Justificativa das arestas menos óbvias: F05 e F06 dependem da F04 porque as regras exigem que ingressos da API de parceiros se comportem exatamente como os da vitrine no check-in e no cancelamento, e os contratos delas verificam isso pela API. F07 depende de F05 e F06 porque Check-ins e Estornados são produzidos por elas, e a falha clássica "painel soma estorno como receita" só pode ser verificada com cancelamentos reais.

### Parte 2: Features de Fundação
Estas features montam a infraestrutura compartilhada do projeto. Num projeto do zero, precisam ser implementadas em sequência, antes ou junto de qualquer feature que dependa delas:
- **F01 Fundação, Harness e Contas** — cria o servidor Node/TypeScript, o Docker Compose, o schema/migrações do PostgreSQL, a autenticação por sessão e a guarda por papel, o layout comum, a seed, os scripts do harness (`up`, `down`, `gates`), o `AGENTS.md`, o `CLAUDE.md`, o `project-state.json` e o README.

### Parte 3: Waves de Execução
Features da mesma wave podem ser construídas em paralelo. Uma wave só começa depois que todas as features das waves anteriores estão concluídas.

**Observação:** features de fundação (ver "Features de Fundação" acima) não podem rodar em paralelo num projeto do zero, mesmo que apareçam juntas numa wave — elas compartilham arquivos de estrutura e precisam ser implementadas em sequência até a base estar pronta.

- **Wave 1**: F01
- **Wave 2**: F02
- **Wave 3**: F03
- **Wave 4**: F04
- **Wave 5**: F05, F06
- **Wave 6**: F07

A Wave 5 é a wave paralela: F05 e F06 são implementadas ao mesmo tempo, em branches/worktrees separadas, e integradas à `main` por pull requests.

### Parte 4: Níveis de Prioridade
- **1** = Essencial — o produto não funciona sem ela
- **2** = Importante — agrega valor significativo
- **3** = Desejável — melhoria incremental

### Parte 5: Diagrama Mermaid

```mermaid
graph TD
  F01[F01 Fundação] --> F02[F02 Eventos]
  F01 --> F03[F03 Compra]
  F02 --> F03
  F02 --> F04[F04 API Parceiros]
  F03 --> F04
  F02 --> F05[F05 Check-in]
  F03 --> F05
  F04 --> F05
  F02 --> F06[F06 Cancelamento]
  F03 --> F06
  F04 --> F06
  F02 --> F07[F07 Painel]
  F03 --> F07
  F04 --> F07
  F05 --> F07
  F06 --> F07
```

## 9. Critérios de Aceite

### F01. Fundação, Harness e Contas
- [ ] **F01-AC01** Num clone limpo, `./scripts/up.sh` sai com `0` sem nenhum outro passo; em seguida `GET $WEB/health` responde `200`, `GET $WEB/` responde `200` e as três contas da seed conseguem entrar.
- [ ] **F01-AC02** `./scripts/down.sh` não deixa nenhum container do projeto rodando (`docker ps` não mostra nenhum) e `curl $WEB/` falha ao conectar.
- [ ] **F01-AC03** Rodar `./scripts/up.sh` de novo depois do `down` sai com `0`, roda a seed de novo sem erro e as credenciais da seed continuam entrando; o banco continua com exatamente uma conta por e-mail da seed.
- [ ] **F01-AC04** `./scripts/gates.sh` roda lint, typecheck e testes automatizados e sai com `0`; introduzir um teste que falha faz ele sair com código diferente de zero.
- [ ] **F01-AC05** A configuração padrão não contém nenhuma chave de pagamento e o produto sobe sem nenhum segredo além dos padrões documentados.
- [ ] **F01-AC06** Um visitante se cadastra em `/signup` com nome, e-mail e senha, fica logado e é redirecionado para `/` com `Conta criada com sucesso`; um segundo cadastro com o mesmo e-mail mostra `E-mail já cadastrado`; um e-mail inválido mostra `E-mail inválido`; uma senha de 7 caracteres mostra `A senha deve ter pelo menos 8 caracteres`.
- [ ] **F01-AC07** O login com credenciais da seed funciona para um organizador (vai para `/organizer/events`) e para o participante (vai para `/`); uma senha errada mostra `E-mail ou senha inválidos`; depois de sair, `/my-tickets` redireciona para `/login`.
- [ ] **F01-AC08** `/organizer/events` redireciona um visitante para `/login` e responde a um participante (da seed ou recém-cadastrado) com `403` e `Acesso restrito a organizadores`. _(R13)_
- [ ] **F01-AC09** O `AGENTS.md` na raiz lista os comandos de subir, derrubar e gates, as regras do projeto e o mapa dos artefatos; o `CLAUDE.md` aponta para o `AGENTS.md`; o `project-state.json` lista F01–F07 com `status` e `latestReport`; o `README.md` documenta como rodar, `$WEB`/`$API`, as credenciais da seed e a chave de parceiro.

### F02. Gestão de Eventos e Vitrine
- [ ] **F02-AC01** O organizador A cria um evento com nome, data e hora de início no mês seguinte, local, lotação 2 e preço `100,00`; ele é salvo como `Rascunho`, guardado com preço de 10000 centavos e listado em `/organizer/events` de A. _(R01, R02)_
- [ ] **F02-AC02** Criar um evento com a data de ontem é rejeitado com `A data de início precisa estar no futuro` e nada é salvo; editar um evento existente para uma data passada é rejeitado com a mesma mensagem. _(R01)_
- [ ] **F02-AC03** Lotação `0`, lotação `1.5` e preço `0` são rejeitados, cada um com a mensagem correspondente; lotação `1` e preço `0,01` são aceitos. _(R01)_
- [ ] **F02-AC04** Um rascunho não aparece na vitrine `/` e `GET /events/{id}` responde `404`; depois de `Publicar`, ele aparece na vitrine com nome, data/hora, local e preço, e a página do evento responde `200`. _(R02)_
- [ ] **F02-AC05** Cada evento tem sua página de gestão em `/organizer/events/{id}`, onde editar, publicar e cancelar ficam disponíveis conforme o status. _(R04)_
- [ ] **F02-AC06** Sem ingressos vendidos, a lotação pode ser reduzida para 1 e aumentada para 3; os novos valores persistem. _(R03)_
- [ ] **F02-AC07** Mudar o preço de `100,00` para `150,00` é aceito e a vitrine mostra `R$ 150,00`. _(R03)_
- [ ] **F02-AC08** O organizador A cancela um evento publicado: o status vira `Cancelado`, ele sai da vitrine, o formulário de edição é substituído por `Evento cancelado — edição indisponível`, e POSTs repetidos de edição ou publicação respondem `409` com `Evento cancelado não pode ser alterado` sem mudar dados; rascunhos não oferecem a ação de cancelar. _(R11, R02)_
- [ ] **F02-AC09** A lista `/organizer/events` do organizador B não mostra os eventos de A; B abrindo a URL de gestão de A recebe `404` `Evento não encontrado`, sem nome nem números do evento no HTML; POSTs de B para editar, publicar ou cancelar o evento de A respondem `404` e não mudam nada. _(R13)_
- [ ] **F02-AC10** Um visitante abrindo a URL de gestão de A é redirecionado para `/login`; o participante da seed recebe `403`; nenhuma das respostas contém o nome do evento. _(R13)_

### F03. Compra de Ingressos e Gateway Simulado
- [ ] **F03-AC01** Um participante logado compra um evento publicado em `/events/{id}` com `4000000000000001`: é redirecionado para `/my-tickets`, que mostra o nome do evento, o status `pendente` e um código de 8 caracteres; recarregando em até 5 s, aparece `confirmado`. _(R06, R08, R09)_
- [ ] **F03-AC02** Uma compra com `4000000000000002` fica `recusado` em 2–5 s e as vagas disponíveis do evento voltam ao valor anterior. _(R05, R08)_
- [ ] **F03-AC03** Num evento de 1 lugar, uma compra com `4000000000000003` deixa o ingresso `pendente` e a página do evento mostra `Ingressos esgotados` no lugar do formulário até o gateway responder (≥ 30 s); com `4000000000000004`, a vaga é liberada depois da recusa (30–40 s) e o formulário volta. _(R05, R06, R07, R08)_
- [ ] **F03-AC04** Uma compra com cartão `123` ou `40000000000000011` (17 dígitos) mostra `Número do cartão inválido` e nenhum ingresso é criado (a contagem de ingressos do participante não muda).
- [ ] **F03-AC05** Com vagas disponíveis em 0, a página do evento mostra `Ingressos esgotados` no lugar do formulário; um POST de compra enviado mesmo assim renderiza a página de novo com `Ingressos esgotados` e não cria ingresso. _(R07)_
- [ ] **F03-AC06** O teste automatizado de concorrência nos gates dispara 30 compras simultâneas num evento de 5 lugares e obtém exatamente 5 sucessos e 25 esgotados, em 20 rodadas consecutivas com eventos novos; o contador de ocupadas é igual ao número de ingressos pendentes+confirmados após cada rodada. _(R07)_
- [ ] **F03-AC07** Todo código de ingresso tem 8 caracteres do alfabeto permitido e é único entre todos os ingressos (restrição de unicidade presente no banco). _(R09)_
- [ ] **F03-AC08** A requisição de compra com `4000000000000003` responde em menos de 1 s. _(R06)_
- [ ] **F03-AC09** O gateway simulado segue a tabela de cartões: `0001` aprovado e `0002`/qualquer outro final recusado em 2–5 s, `0003` aprovado e `0004` recusado em 30–40 s (testes automatizados com atrasos escalados, mais pelo menos uma execução em modo padrão por faixa). _(R08)_
- [ ] **F03-AC10** Um ingresso comprado a `100,00` mantém valor pago `R$ 100,00` em "Meus ingressos" depois que o organizador muda o preço para `150,00`; um ingresso comprado depois mostra `R$ 150,00`. _(R03)_
- [ ] **F03-AC11** Uma resposta do gateway para um ingresso que não está mais `pending` não muda nada (teste automatizado: mudar um ingresso pendente para `cancelled`, entregar uma aprovação, o status continua `cancelled`). _(R11)_
- [ ] **F03-AC12** Um visitante que clica em `Comprar ingresso` é redirecionado para `/login`; um organizador recebe `Apenas participantes podem comprar ingressos`.
- [ ] **F03-AC13** "Meus ingressos" lista só os ingressos do participante logado, do mais recente para o mais antigo, com Evento, Data, Status, Código, Valor pago e Check-in. _(R09)_

### F04. API de Parceiros
- [ ] **F04-AC01** `GET /api/partner/events` com a chave responde `200` e um array cujos itens têm exatamente `id`, `name`, `startsAt` (ISO-8601 com offset), `priceCents` e `availableSeats`, contendo só eventos publicados e não cancelados. _(R02, R05)_
- [ ] **F04-AC02** Um `POST /api/partner/events/{id}/purchases` válido responde `202` com `ticketId`, `code` e `"status":"pending"`. _(R06)_
- [ ] **F04-AC03** Ordem dos erros da compra: sem `buyerEmail`, e-mail mal formado, `"cardNumber":"123"` e corpo que não é JSON respondem, cada um, `422` `{"error":"invalid_request"}` — mesmo para evento inexistente; corpo válido para evento inexistente, em rascunho ou cancelado responde `404` `{"error":"event_not_available"}`; corpo válido para evento esgotado responde `409` `{"error":"sold_out"}`. _(R07)_
- [ ] **F04-AC04** `GET /api/partner/tickets/{ticketId}` responde `200` com `ticketId`, `code`, `eventId`, `status` e `checkedIn`; um id desconhecido responde `404` `{"error":"ticket_not_found"}`. _(R09)_
- [ ] **F04-AC05** Nas três rotas, sem o cabeçalho `X-Api-Key` e com uma chave errada, a resposta é `401` `{"error":"unauthorized"}`, inclusive quando o corpo também é inválido.
- [ ] **F04-AC06** A rajada de 30 compras simultâneas abaixo, num evento novo de 5 lugares (`$E` = id do evento), imprime exatamente `5 202` e `25 409`, em duas rodadas com dois eventos novos. _(R07)_
  ```bash
  seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" \
    -X POST "$API/api/partner/events/$E/purchases" \
    -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
    -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c
  ```
- [ ] **F04-AC07** Uma compra com `4000000000000004` fica `pending` e `availableSeats` cai 1; em até 45 s ela fica `declined` e `availableSeats` volta. _(R05, R08)_
- [ ] **F04-AC08** Uma compra de parceiro com o e-mail do participante da seed em `buyerEmail` não aparece em "Meus ingressos" desse participante.

### F05. Check-in
- [ ] **F05-AC01** Um código que não existe (`ZZZZZZZZ`) mostra `Ingresso inválido para este evento`. _(R10)_
- [ ] **F05-AC02** Um código confirmado de outro evento mostra `Ingresso inválido para este evento` (a regra 1 vence todas as outras). _(R10)_
- [ ] **F05-AC03** Um código deste evento, com o evento cancelado, mostra `Evento cancelado`, mesmo que o ingresso não esteja confirmado (a regra 2 vence a regra 3). _(R10)_
- [ ] **F05-AC04** Um código pendente ou recusado mostra `Ingresso não confirmado`. _(R10)_
- [ ] **F05-AC05** Um código confirmado mostra `Entrada liberada` na primeira vez e `Ingresso já utilizado` na segunda. _(R10)_
- [ ] **F05-AC06** Um código em minúsculas e com espaços nas pontas é aceito como o mesmo código. _(R10)_
- [ ] **F05-AC07** Dois envios simultâneos do mesmo código confirmado produzem exatamente um `Entrada liberada` (teste automatizado). _(R10)_
- [ ] **F05-AC08** O POST de check-in do organizador B no evento de A responde `404` `Evento não encontrado` e não muda o `checkedIn` do ingresso. _(R13)_

### F06. Acerto do Cancelamento
- [ ] **F06-AC01** Cancelar um evento com um ingresso confirmado e um pendente transforma-os em `refunded` e `cancelled` em até 10 s (verificado consultando a cada 1 s). _(R11)_
- [ ] **F06-AC02** Um ingresso pendente com cartão `4000000000000003` no momento do cancelamento continua `cancelled` 45 s depois da compra (a aprovação atrasada não mudou nada); o mesmo vale para uma recusa atrasada de `4000000000000004`. _(R11)_
- [ ] **F06-AC03** Um ingresso `declined` continua `declined` após o cancelamento, e um ingresso confirmado que já passou pelo check-in vira `refunded` mantendo `checkedIn: true`. _(R11)_
- [ ] **F06-AC04** "Meus ingressos" do participante mostra `estornado` para o ingresso antes confirmado e `cancelado` para o antes pendente. _(R09, R11)_
- [ ] **F06-AC05** Após o cancelamento, as vagas disponíveis são 0, a compra pela vitrine é impossível (página do evento `404`) e o evento não pode ser editado nem republicado. _(R05, R11)_
- [ ] **F06-AC06** O cancelamento é atômico: um teste automatizado que força uma falha durante o acerto deixa o evento `published` e todos os ingressos inalterados. _(R11)_

### F07. Painel do Evento
- [ ] **F07-AC01** A página de gestão mostra os rótulos `Confirmados`, `Pendentes`, `Check-ins`, `Vagas disponíveis`, `Receita` e `Estornados`, cada um com seu elemento `data-metric`. _(R12)_
- [ ] **F07-AC02** Confirmados conta os ingressos confirmados, inclusive os que já passaram pelo check-in; Check-ins conta só ingressos confirmados com `checkedIn` verdadeiro. _(R12)_
- [ ] **F07-AC03** Receita soma o valor pago só dos ingressos confirmados: dois confirmados a R$ 100,00 e um a R$ 150,00 mostram `R$ 350,00`. _(R03, R12)_
- [ ] **F07-AC04** Vagas disponíveis é igual a lotação − pendentes − confirmados, e 0 para evento cancelado. _(R05, R12)_
- [ ] **F07-AC05** Estornados conta os ingressos estornados, que ficam fora de Confirmados e de Receita. _(R11, R12)_
- [ ] **F07-AC06** Pendentes conta os ingressos pendentes e diminui quando o gateway responde, visível ao recarregar. _(R08, R12)_
- [ ] **F07-AC07** O organizador B nunca vê os números do painel de A (a URL de gestão responde `404`). _(R13)_

### Integração Cross-Feature
- [ ] **XF01** [F01→F02] Uma sessão de organizador criada pelo login da F01 é aceita por `/organizer/events` e pela criação de eventos da F02, e os eventos criados pertencem a esse organizador; uma sessão de participante recebe `403` e um visitante é redirecionado para `/login` em todas as rotas de organizador da F02. _(R13)_
- [ ] **XF02** [F01→F03] Uma conta de participante criada pelo `/signup` da F01 consegue comprar na vitrine e vê o ingresso em "Meus ingressos"; o participante da seed não vê esse ingresso. _(R09)_
- [ ] **XF03** [F02→F03] Só eventos publicados e não cancelados pela F02 aceitam compras na vitrine: um rascunho e um evento cancelado respondem `404` na página do evento e um POST de compra repetido não cria ingresso; depois que a F02 muda o preço, a próxima compra da F03 guarda o novo preço e os ingressos anteriores mantêm o deles. _(R02, R03, R11)_
- [ ] **XF04** [F02→F03] A validação de lotação da F02 usa as vagas ocupadas mantidas pela F03: com um ingresso confirmado e um pendente num evento de 2 lugares, reduzir a lotação para 1 é rejeitado com `A lotação não pode ser menor que as vagas ocupadas (2)`, e aumentar para 3 é aceito e mostra 1 vaga disponível. _(R03, R05)_
- [ ] **XF05** [F02→F04] A listagem de parceiros espelha o ciclo de vida da F02: um rascunho está ausente; depois de publicado aparece com `priceCents` 10000 para R$ 100,00 e `availableSeats` igual à lotação; depois de editar o preço para R$ 150,00 mostra 15000; depois do cancelamento está ausente. _(R02, R11)_
- [ ] **XF06** [F03→F04] A API de parceiros e a vitrine compartilham as vagas e o ciclo de vida da F03: num evento de 2 lugares, uma compra pela vitrine e uma pela API deixam `availableSeats` em 0, a compra seguinte pela API recebe `409` `sold_out` e a vitrine mostra `Ingressos esgotados`; `GET /api/partner/tickets/{id}` devolve também o status de um ingresso comprado na vitrine. _(R05, R06, R07, R08)_
- [ ] **XF07** [F02→F05] O check-in respeita o estado e a posse do evento da F02: depois que o evento é cancelado pela F02, um código desse evento mostra `Evento cancelado`; o organizador B não consegue fazer check-in no evento de A. _(R10, R11, R13)_
- [ ] **XF08** [F03→F05] O check-in lê o ciclo de vida do ingresso da F03: um ingresso confirmado da vitrine mostra `Entrada liberada`; um pendente (cartão `0003`) e um recusado (cartão `0002`) mostram `Ingresso não confirmado`. _(R08, R10)_
- [ ] **XF09** [F04→F05] Ingressos da API de parceiros funcionam no check-in exatamente como os da vitrine: um código confirmado comprado pela API mostra `Entrada liberada` e depois `GET /api/partner/tickets/{id}` mostra `"checkedIn": true`; um código confirmado comprado pela API para um evento do organizador B mostra `Ingresso inválido para este evento` no evento de A. _(R10)_
- [ ] **XF10** [F02→F06] A ação de cancelar da F02 dispara o acerto da F06 na mesma operação: logo após cancelar, o evento está fora da vitrine, não pode ser editado nem republicado, e seus ingressos já estão acertados. _(R11)_
- [ ] **XF11** [F03→F06] A resolução do gateway da F03 respeita o acerto da F06: um ingresso da vitrine confirmado antes do cancelamento aparece `estornado` em "Meus ingressos" depois dele, e um ingresso pendente com cartão `0003` aparece `cancelado` e continua assim depois da aprovação atrasada do gateway. _(R08, R11)_
- [ ] **XF12** [F04→F06] Ingressos de parceiros são acertados como os da vitrine: após o cancelamento, `GET /api/partner/tickets/{id}` mostra `refunded` para um ingresso confirmado da API e `cancelled` para um pendente em até 10 s, continua `cancelled` 45 s após a compra, e uma nova compra pela API responde `404` `event_not_available`. _(R11)_
- [ ] **XF13** [F02→F07] O painel fica na página de gestão da F02 e acompanha os dados da F02: aumentar a lotação de 2 para 3 aumenta Vagas disponíveis em 1, e após o cancelamento Vagas disponíveis é 0. _(R04, R05, R12)_
- [ ] **XF14** [F03→F07] Os números do painel acompanham o ciclo de vida e o preço registrado pela F03: Pendentes conta um ingresso pendente e cai para 0 depois que o gateway responde; Receita após compras a R$ 100,00, R$ 100,00 e R$ 150,00 (preço alterado no meio) é `R$ 350,00`. _(R03, R08, R12)_
- [ ] **XF15** [F04→F07] Vendas da API de parceiros contam no painel: depois da rajada de 30 compras num evento novo de 5 lugares, em até 10 s o painel mostra Confirmados 5 e Vagas disponíveis 0. _(R07, R12)_
- [ ] **XF16** [F05→F07] Os check-ins do painel vêm da F05: depois de `Entrada liberada`, Check-ins vira 1; um `Ingresso já utilizado` em seguida mantém 1; Confirmados não muda. _(R10, R12)_
- [ ] **XF17** [F06→F07] Depois que a F06 acerta um cancelamento com um ingresso confirmado e um pendente, o painel mostra Confirmados 0, Pendentes 0, Check-ins 0, Vagas disponíveis 0, Receita `R$ 0,00` e Estornados 1. _(R11, R12)_

### Rastreabilidade das Regras

| Regra | Critérios |
|-------|-----------|
| R01 | F02-AC01, F02-AC02, F02-AC03 |
| R02 | F02-AC01, F02-AC04, F02-AC08, F04-AC01, XF03, XF05 |
| R03 | F02-AC06, F02-AC07, F03-AC10, F07-AC03, XF03, XF04, XF14 |
| R04 | F02-AC05, XF13 |
| R05 | F03-AC02, F03-AC03, F04-AC01, F04-AC07, F06-AC05, F07-AC04, XF04, XF06, XF13 |
| R06 | F03-AC01, F03-AC03, F03-AC08, F04-AC02, XF06 |
| R07 | F03-AC03, F03-AC05, F03-AC06, F04-AC03, F04-AC06, XF06, XF15 |
| R08 | F03-AC01, F03-AC02, F03-AC03, F03-AC09, F04-AC07, F07-AC06, XF06, XF08, XF11, XF14 |
| R09 | F03-AC01, F03-AC07, F03-AC13, F04-AC04, F06-AC04, XF02 |
| R10 | F05-AC01, F05-AC02, F05-AC03, F05-AC04, F05-AC05, F05-AC06, F05-AC07, XF07, XF08, XF09, XF16 |
| R11 | F02-AC08, F03-AC11, F06-AC01, F06-AC02, F06-AC03, F06-AC04, F06-AC05, F06-AC06, F07-AC05, XF03, XF05, XF07, XF10, XF11, XF12, XF17 |
| R12 | F07-AC01, F07-AC02, F07-AC03, F07-AC04, F07-AC05, F07-AC06, XF13, XF14, XF15, XF16, XF17 |
| R13 | F01-AC08, F02-AC09, F02-AC10, F05-AC08, F07-AC07, XF01, XF07 |
