# Inventory System v7.5

Sistema corporativo de inventario e gestao patrimonial com **Ativos**, **Estoque** e **Componentes** separados, controle por Pool e permissoes granulares por usuario.

## Stack

- Node.js 22
- TypeScript 5.9
- Fastify 5
- Prisma 6
- PostgreSQL 15
- Next.js 15.5.25
- React 19
- Docker Compose

## Conceitos

### Ativos
Patrimonios principais e individualmente controlados, como notebooks, desktops, monitores, cadeiras, transformadores, veiculos e outros bens.

A tela **Ativos** e o ponto central para consulta e possui filtros por:

- busca textual;
- Pool;
- Categoria;
- Status.

### Estoque
A tela **Estoque** (`/stock`) controla itens completos estocaveis: fones de ouvido,
teclados, mouses, monitores e computadores montados. Possui cadastro, saldo
disponivel, entradas, baixas, transferencias e historico proprios.
Esses itens nao podem ser instalados como componentes de um ativo.

Em **Ativos**, marque os patrimonios desejados e clique em **Enviar para Estoque**.
Escolha uma categoria do Estoque, uma pasta opcional do mesmo Setor e informe o motivo.
Somente os selecionados sao enviados (ate 200 por lote). Patrimonio, responsavel,
status, componentes instalados e historico permanecem no mesmo cadastro.
Itens em uso podem ser enviados; somente os de status **Disponivel**, nao arquivados,
contam como disponiveis. O lote exige `ASSET_MOVE` e `STOCK_MANAGE`.

O Estoque abre em **Itens com patrimonio**, com filtros, status e acesso ao historico
individual. Use **Retornar selecionados para Ativos** para desfazer a organizacao.
A categoria e pasta de origem sao preservadas para esse retorno. **Itens por quantidade**
continua controlando unidades sem patrimonio individual, com entradas/baixas proprias.
Enviar um patrimonio nunca cria saldo por quantidade, evitando contagem duplicada.

### Componentes
A tela **Componentes** (`/components`) controla pecas internas de maquinas:
memoria RAM, processadores, placas-mae e armazenamento interno.
Possui cadastro tecnico, saldos disponivel/instalado, entradas, baixas,
transferencias, historico e associacao aos ativos.

Cada novo cadastro recebe seu tipo explicitamente e comeca com saldo zero;
registre entradas na propria pagina. Saldos e historicos sao filtrados pelo tipo
persistido (`STOCK_ITEM` ou `COMPONENT`), inclusive na API. As duas telas usam
a permissao `STOCK_MANAGE` e respeitam os setores do usuario.

### Categorias e pastas
`/structure` organiza os grupos e especificacoes, por exemplo:

- Memoria RAM / DDR4 / 4 GB
- Memoria RAM / DDR3 / 4 GB
- Perifericos / Fones de ouvido

As abas **Estoque**, **Componentes** e **Ativos e nao patrimoniados** possuem
arvores independentes. Categorias, pastas e subpastas pertencem a uma unica area;
nao podem ser compartilhadas nem movidas entre modulos. Os atalhos de Estoque e
Componentes abrem diretamente sua respectiva aba em `/structure?module=stock`
ou `/structure?module=components`.

Os nomes sao unicos entre irmaos da mesma area; uma categoria ou pasta chamada
`Reserva` pode existir em ambos os modulos sem vinculo entre elas. Filhos
pertencem sempre a mesma area do pai. Pastas tambem pertencem a um setor, e o
filtro de pasta inclui suas descendentes. A API rejeita categorias/pastas de
outra area, inclusive em edicoes, importacoes e classificacao do legado.
Nas importacoes de ativos e nao patrimoniados, use o caminho completo quando
o nome da categoria for ambiguo; os modelos XLSX ja exibem esses caminhos.

### Atualizacao de uma base existente (separacao dos modulos)
Antes de iniciar o backend atualizado sobre uma base antiga, pare as escritas,
faca backup e execute uma unica vez, a partir da pasta `backend`:

```powershell
npx prisma db execute --schema prisma/schema.prisma --file prisma/updates/20261217_item_domains.sql
npx prisma db execute --schema prisma/schema.prisma --file prisma/updates/20261217_separate_structure.sql
npx prisma db execute --schema prisma/schema.prisma --file prisma/updates/20261218_stock_assets.sql
npm run prisma:generate
```

O script preserva IDs, quantidades e movimentacoes. Cadastros com historico real
de instalacao tornam-se componentes; os demais ficam `UNCLASSIFIED` e aparecem
em **Categorias e pastas > Cadastros antigos para revisar**, fora dos totais dos
dois modulos ate a classificacao manual. A revisao preserva o saldo e o historico,
exige `STOCK_MANAGE` e nao permite transformar um cadastro com instalacoes em
item de estoque. O modulo de um cadastro ja classificado nao muda por edicao.
Execute somente os scripts que ainda nao foram aplicados, na ordem acima. Se as duas
atualizacoes de 17/12 ja foram aplicadas, execute **somente** `20261218_stock_assets.sql`.
Cada script deve ser executado uma unica vez.
O segundo copia os ramos usados por Estoque/Componentes para arvores exclusivas,
incluindo os ancestrais, e atualiza os vinculos dos cadastros. Categorias que ja
eram explicitamente de um modulo tambem sao copiadas, mesmo vazias. As pastas
sao copiadas conforme o uso real por itens; pastas vazias permanecem na area
original. As estruturas originais continuam disponiveis para ativos, nao
patrimoniados e itens aguardando classificacao. IDs dos itens, saldos,
instalacoes e historicos nao mudam.
O terceiro adiciona campos opcionais para a organizacao dos patrimonios no Estoque.
Nenhum ativo e movido automaticamente; todos continuam em Ativos ate serem selecionados.
Nao execute esses scripts sobre uma base nova ja criada com o schema atualizado.
Nao e necessario resetar o banco nem aceitar perda de dados no `db push`.

### Pools
Pools representam setores, unidades ou agrupamentos. Cada Pool pode possuir ativos, pastas e estoque.

Na interface existem caminhos independentes:

- **Ver ativos** -> `/assets?poolId=<id>`
- **Ver estoque** -> `/stock?poolId=<id>`
- **Detalhes** -> `/pools/<id>`

## Permissoes granulares

O Pool define **onde** o usuario pode atuar e a permissao define **o que** ele pode fazer.

Permissoes disponiveis:

```text
GLOBAL_ASSET_LOOKUP
GLOBAL_DASHBOARD_STATS
ASSET_CREATE
ASSET_EDIT
ASSET_MOVE
ASSET_DELETE
IMPORT_ASSETS
POOL_CREATE
POOL_EDIT
POOL_DELETE
CATEGORY_CREATE
CATEGORY_EDIT
CATEGORY_DELETE
FOLDER_CREATE
FOLDER_DELETE
STOCK_MANAGE
```

`ADMIN` possui acesso global. A administracao de usuarios continua exclusiva de ADMIN para evitar escalada de privilegios.

Um usuario nao-ADMIN com `POOL_CREATE` recebe automaticamente acesso ao Pool que criar.

## Consulta global por patrimonio

Usuarios com `GLOBAL_ASSET_LOOKUP` podem localizar ate 50 patrimonios exatos por consulta, separados por nova linha, virgula ou ponto e virgula.

Exemplo:

```text
C0595
C0594
C0593
```

A resposta informa os encontrados e tambem os codigos em `notFound`.

## Dashboard global

Com `GLOBAL_DASHBOARD_STATS`, estes indicadores consideram todos os Pools:

- Total de ativos
- Valor patrimonial
- Em uso
- Disponiveis

Distribuicao por Pool e categorias continuam seguindo o escopo normal do usuario.

## Instalacao local

### Demonstracao do frontend sem banco

Crie `frontend/.env.local` com `NEXT_PUBLIC_LOCAL_DEMO=true` e execute
`npm run dev:frontend`. Abra `http://localhost:3000/login` e entre com
**admin@local.test** / **Demo123!**.

Esse modo mostra dados ficticios para revisar a interface, principalmente
**Categorias e pastas**, **Estoque** e **Componentes**, sem backend ou banco.
Permite apenas consulta; operacoes de gravacao exibem uma mensagem e nao sao
enviadas ao servidor. Algumas consultas detalhadas nao estao disponiveis.
Funciona apenas em desenvolvimento em `localhost`, `127.0.0.1` ou `::1`;
fica desabilitado no build de producao mesmo com a variavel ativada.
Para voltar ao login normal, defina `NEXT_PUBLIC_LOCAL_DEMO=false`, reinicie
o frontend e entre com uma conta real.

Copie o exemplo de ambiente:

```bash
cp .env.example .env
```

Gere uma chave JWT:

```bash
openssl rand -hex 32
```

Coloque o valor em `JWT_SECRET` no `.env`.

Para desenvolvimento local, `NEXT_PUBLIC_API_URL` pode ser:

```env
NEXT_PUBLIC_API_URL=http://localhost:3333
```

Instale as dependencias:

```bash
npm install
npm run prisma:generate --workspace backend
```

Suba com Docker:

```bash
docker compose up -d --build
```

Padroes do Compose desta distribuicao:

- frontend: `3000:3000`
- backend: `3333:3333`
- PostgreSQL: `5432:5432`

A instalacao de producao existente pode manter portas externas diferentes. Preserve o `docker-compose.yml` e o `.env` ja homologados quando estiver atualizando um servidor existente.

No build:

Nao deixe `http://localhost:3333` embutido no bundle de producao.

## Atualizacao segura de uma instalacao existente

Antes de atualizar, faca backup:

```bash
cd /home/ciadocredito/inventory-system

docker compose exec -T db \
  pg_dump -U inventory inventory \
  > backup_before_v7_5_$(date +%Y%m%d_%H%M%S).sql
```

Depois de copiar os arquivos, reconstrua a aplicacao:

```bash
docker compose build --no-cache backend frontend

docker compose up -d \
  --no-deps \
  --force-recreate backend frontend
```

Valide:

```bash
docker compose ps
docker compose logs --tail=150 backend
curl -i http://localhost:3333/health
```

### Nunca use no banco real

```bash
docker compose down -v
docker volume rm ...
prisma migrate reset
```

O backend usa `prisma db push` no startup. Nao aceite reset ou perda de dados automaticamente.

## Dependencias atualizadas nesta distribuicao

Backend:

- `@fastify/jwt` `^10.2.2`
- SheetJS XLSX `0.20.3` pelo CDN oficial

Frontend:

- Next.js `15.5.25`

Nao execute `npm audit fix --force` automaticamente, pois isso pode aplicar upgrades major que exigem revisao.

## Importacao

Formatos:

- CSV
- XLS
- XLSX
- XML

Colunas padrao:

```text
patrimonio
nome
pool
categoria
descricao
fabricante
modelo
preco
localizacao
responsavel
```

Pool ou categoria invalidos rejeitam a linha. A importacao nao cria Pools ou categorias automaticamente.

## Cloudflare e upload de Excel

O upload pode disparar o OWASP Managed Rules `949110: Inbound Anomaly Score Exceeded`.

A excecao recomendada deve ser restrita a:

```text
POST /imports/assets/preview
POST /imports/assets
```

No Cloudflare use `Skip/Ignorar` somente para **Managed WAF Rules** nesses endpoints. Nao desative Rate Limiting, regras personalizadas ou protecao de bots sem necessidade.

## Usuario inicial em banco novo

Em um banco totalmente novo, o seed cria:

```text
admin@inventory.local
admin123
```

Troque a senha imediatamente pela tela de usuarios.

## Testes

Depois de instalar as dependencias:

```bash
npm run prisma:generate --workspace backend
npm run build --workspace backend
npm run build --workspace frontend
```

Testes de dominio:

```bash
npm test --workspace backend
```

Teste de integracao isolado:

```bash
docker compose -f compose.test.yml up --build --abort-on-container-exit --exit-code-from tests
```

Nunca aponte a suite de integracao para o banco de producao.

## Documentacao

- `README-V7.5.md` - resumo das alteracoes da v7.5
- `docs/PERMISSOES_V7.5.md` - permissoes granulares
- `docs/CONTEXTO_INVENTORY_V7_5_DESKTOP.md` - contexto para continuidade no ChatGPT Desktop
- `docs/ATUALIZACAO_V7.md` - orientacoes historicas da v7
- `docs/REGRA_ESTOQUE.md` - regras de estoque/componentes
- `docs/VERIFICACAO_V7.5.md` - validacoes realizadas nesta entrega
