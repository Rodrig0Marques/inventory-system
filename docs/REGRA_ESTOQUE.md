# Regras de estoque e componentes

## Separacao dos modulos (17/12/2026)

O tipo persistido em ItemProfile define o modulo e seus saldos:

- `STOCK_ITEM`: itens completos estocaveis, como fones, teclados, mouses, monitores e computadores montados. Cadastro, entradas, baixas, transferencias e historico ficam em Estoque.
- `COMPONENT`: pecas eletronicas de maquina, como memoria RAM, CPU, placa-mae e SSD interno. Cadastro tecnico, saldos, movimentacoes e instalacoes ficam em Componentes.
- `UNCLASSIFIED`: legado sem evidencia suficiente para classificacao automatica. Nao pode receber entradas, baixas, transferencias disponiveis ou novas instalacoes ate a revisao em Categorias e pastas.

Somente `COMPONENT` pode ser associado a ativos, tanto em FROM_STOCK quanto em REGISTER_INSTALLED. A validacao e compartilhada com o cadastro em lote de ativos. Transferencias preservam o tipo; o destino e identificado por setor + tipo + nome e precisa ter categoria/especificacoes compativeis. A pasta nao e copiada entre setores. O mesmo nome pode existir em modulos diferentes sem misturar unidades.

Ambos os modulos criam cadastros com saldo zero pela interface. A API tambem aceita saldo inicial com movimento de entrada auditado. Editar metadados nao permite alterar saldo, setor ou tipo. Movimentos existentes permanecem ligados ao mesmo ID.

A atualizacao SQL em `backend/prisma/updates/20261217_item_domains.sql` classifica como componente somente registros com historico de AssetComponent, incluindo instalacoes ja removidas. Os demais exigem decisao do responsavel. Nao ha heuristica por nome. Consulte a ordem de atualizacao no README.

## Base funcional

Implementação baseada em `sistema estoque(1).txt`, fornecido pelo usuário: perfis reutilizáveis, baixa opcional ao associar componentes, contadores hierárquicos, cadastro de equipamentos/subpastas em lote e separação por setor (Pool).

## Perfis e unidades são diferentes

ItemProfile é o cadastro reutilizável de um item completo ou componente, com tipo explícito. Asset é o equipamento patrimonial. AssetComponent registra apenas componentes instalados em um equipamento. O cadastro com saldo zero não aumenta o total de unidades. Criar um computador montado em Estoque não cria automaticamente um patrimônio nem consome componentes de uma montagem.

```text
Total de componentes = disponíveis + instalados
Saldo de itens completos = disponíveis
Total da categoria = soma dos cadastros do modulo na categoria e descendentes
```

A soma da categoria não soma de novo os contadores de pais e filhos. Contadores gerais são calculados a partir dos perfis, uma vez por unidade. Equipamentos patrimoniais e unidades de componentes são mostrados separadamente.

## Exemplo do TXT

Antes: Memória 8gb com total 200/disponíveis 10; variante 8gb 2666Ghz com total 100/disponíveis 2. Registrar uma unidade real dessa variante que já estava instalada em um computador leva a:

```text
Memória 8gb: total 201 / disponíveis 10
8gb 2666Ghz:   total 101 / disponíveis 2
```

Se a mesma instalação usar uma unidade retirada do estoque já registrado, o total da variante permanece 100 e o disponível passa a 1.

Os nomes e unidades escritos nas especificações são rótulos livres. O sistema não interpreta, converte ou corrige automaticamente `2666Ghz`, `3200Ghz` ou qualquer outro texto do catálogo.

## Modos de associação

- FROM_STOCK: exige saldo, diminui disponíveis e aumenta instalados na mesma quantidade. Não altera o total.
- REGISTER_INSTALLED: registra unidades instaladas reais que ainda não foram contadas. Aumenta instalados e total; não altera disponíveis.

Não use REGISTER_INSTALLED para a mesma unidade física já cadastrada como disponível ou instalada. A API não consegue descobrir fisicamente essa duplicidade sem identificação unitária/serial.

## Devolução, baixa e arquivo

RETURN_TO_STOCK reduz instalados e aumenta disponíveis; o total não muda. RETIRE_INSTALLED reduz instalados e total sem aumentar disponíveis. Ambas exigem quantidade válida e motivo. As movimentações de estoque são mantidas como histórico.

Perfil sem unidades pode ser arquivado. Arquivo não apaga seu histórico nem libera seu nome para reutilização no mesmo Pool. O filtro de arquivados no catálogo permite consultar e reativar os perfis.

Arquivar, inativar ou baixar um equipamento com componentes instalados exige resolver seus componentes. A transferência entre Pools pode levar os componentes junto com o equipamento, mediante permissões de movimentação de ativos e estoque. Componentes disponíveis também podem ser transferidos diretamente pelo catálogo. As duas operações validam a compatibilidade dos perfis no destino, preservam o total global e gravam os movimentos atomicamente. Consulte os contratos atualizados em `REVISAO_FLUXOS_2026_11.md`.

## Categorias hierárquicas

Em **Categorias e pastas**, usuarios com as permissoes de categorias podem definir hierarquias como `Memoria RAM / DDR4 / 4 GB` e `Memoria RAM / DDR3 / 4 GB`. O catalogo permite navegar pelos niveis e agrega os cadastros das descendentes sem duplicar contadores.

Nomes de categorias precisam ser unicos apenas no mesmo nivel/pai. Importacoes aceitam nomes simples quando nao ambiguos e caminhos completos com ` / ` para distinguir folhas repetidas. Os modelos XLSX exportam os caminhos completos.

Categorias e pastas possuem dono explicito: Estoque, Componentes ou a area Ativos e nao patrimoniados (`itemKind = null`). Cada area possui sua propria arvore. Nomes iguais podem existir em areas diferentes; apenas irmaos do mesmo modulo precisam ter nomes unicos. Filhos pertencem ao mesmo modulo do pai e pastas tambem devem pertencer ao mesmo setor. Uma edicao nao pode trocar a area da categoria.

ItemProfile exige categoria e pasta do mesmo modulo do cadastro. Ativos, itens nao patrimoniados e importacoes usam exclusivamente a area geral. Consultas `/categories` e `/folders` retornam essa area por padrao; `?kind=STOCK_ITEM` e `?kind=COMPONENT` selecionam as estruturas exclusivas. `?kind=ALL` serve a revisao administrativa do legado, com os vinculos de setores preservados. O catalogo de cada modulo retorna somente suas categorias e rejeita filtros de pasta de outra area.

## Patrimonios individuais gerenciados no Estoque

- A selecao em Ativos e manual, entre 1 e 200 IDs distintos. Nao ha envio automatico por status, nome ou categoria. Somente os selecionados mudam de area.
- `POST /stock/patrimonial/receive` recebe `requestId` UUID, `assetIds`, `categoryId` do Estoque, `folderId` opcional e `notes` (3 a 2000 caracteres). Exige `ASSET_MOVE` e `STOCK_MANAGE`, com revalidacao dos Setores na transacao. Pastas exigem que todos os selecionados sejam do mesmo Setor; sem pasta, o lote pode ter varios Setores autorizados.
- O mesmo Asset, patrimonio, Setor, status, responsavel, preco, campos personalizados, instalacoes e historico sao preservados. Apenas `stockEnteredAt`, `stockCategoryId` e `stockFolderId` mudam. A classificacao geral de origem continua guardada para eventual retorno; as duas arvores nao sao compartilhadas.
- Cada patrimonio e uma unidade. Somente `AVAILABLE` nao arquivado conta como disponivel; `IN_USE` aparece separado, e os demais status nao aumentam o disponivel. Os totais sao calculados no backend a partir dos status atuais, incluindo todos os resultados do recorte, independentemente da paginacao.
- Nao se cria ItemProfile nem StockMovement por quantidade ao enviar patrimonios. Os saldos por quantidade continuam independentes, evitando permitir a baixa duplicada de uma mesma unidade. O envio registra AssetMovement e auditoria para cada patrimonio.
- `GET /assets` lista Ativos por padrao; `?area=stock` lista patrimonios gerenciados no Estoque, com categorias/pastas do Estoque; `?area=all` consulta ambos, respeitando Setores. O detalhe pelo mesmo ID continua acessivel. Categorias e pastas ocupadas sao protegidas contra exclusao.
- `POST /stock/patrimonial/return` recebe `requestId`, `assetIds` e `notes`; remove apenas a organizacao no Estoque e torna a exibir os itens em Ativos. Ambos os endpoints sao atomicos e idempotentes: nenhum item e alterado se o lote for invalido; repetir o mesmo requestId nao duplica historico. Arquivados devem ser reativados antes do envio/retorno.
- Alterar, arquivar, reativar ou atualizar por importacao um patrimonio do Estoque tambem exige `STOCK_MANAGE`, alem da permissao original da acao. Alterar o Setor limpa a pasta do Estoque, preservando sua categoria; os componentes seguem as regras existentes de transferencia.
- A atualizacao aditiva `20261218_stock_assets.sql` roda uma unica vez depois das duas atualizacoes de 17/12, com backup e escritas paradas. Ela nao move nem reclassifica registros existentes. Nao e necessaria em uma base nova criada com o schema atualizado.

Na revisao do legado, a categoria deve pertencer ao modulo escolhido e a pasta e selecionada entre as pastas desse modulo e setor. Se nenhuma for informada, o item fica sem pasta; a pasta geral antiga nao e compartilhada implicitamente.

A atualizacao `20261217_separate_structure.sql`, executada depois de `20261217_item_domains.sql`, copia ramos utilizados para estruturas independentes e atualiza somente os vinculos de categorias/pastas dos cadastros classificados. As estruturas originais sao preservadas na area geral. Saldos, IDs dos itens, instalacoes e movimentos sao preservados. As duas atualizacoes devem rodar uma unica vez, com backup e escritas paradas. Pastas ocupadas nao podem ser excluidas.

Definicoes de categorias sao compartilhadas entre setores apenas dentro da mesma area. Pastas, cadastros, quantidades e equipamentos respeitam os setores autorizados.

## Lotes

Até 200 equipamentos em um Pool por operação. Até 30 perfis de componente distintos no lote, com 1 a 10.000 unidades por equipamento. O mesmo perfil não pode aparecer duas vezes na lista; ajuste a quantidade na mesma linha.

Todos os equipamentos e perfis de um lote devem pertencer ao mesmo Pool ativo. A quantidade necessária é `equipamentos x quantidade por equipamento`. O lote de cadastro de equipamentos/pastas/componentes é uma transação integral: qualquer falha reverte tudo.

O campo de caminho usa `/` entre pastas, sem níveis vazios, `.` ou `..`, até 12 níveis. Nomes de pastas existentes são comparados exatamente; não há tentativa aproximada de correspondência.

Cada escrita de estoque/lote recebe requestId UUID. A repetição do mesmo identificador pelo mesmo usuário com o mesmo conteúdo retorna a operação registrada; conteúdo diferente com o mesmo identificador é rejeitado. Isso protege reenvios de rede, não detecta duas operações humanas diferentes que cadastram a mesma unidade sem serial.

## Escolhas adicionadas à descrição do usuário

O TXT não definia permissões administrativas, comportamento de devolução/baixa, transferência entre setores ou política de falha no lote. Nesta entrega foram adotados: permissão explícita por Pool; definições globais editáveis somente por ADMIN; lote integral; devolução e baixa com motivo; bloqueio de exclusão/transferência de equipamento com componentes. Estes são critérios de implementação, não detalhes adicionais extraídos do TXT.

Não há conversão automática de dados antigos, BOM aninhada (componentes dentro de componentes), serialização unitária de estoque, custeio/depreciação nem integração com coleta automática de hardware. Componentes ainda não têm importação por XLSX; a associação em lote é feita pela nova tela.
