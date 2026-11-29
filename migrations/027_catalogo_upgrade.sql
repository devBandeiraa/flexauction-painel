-- ---------------------------------------------------------------------------
-- Catálogo de opções de upgrade (seções 5.6 e 6.7; tarefa 6.7)
-- ---------------------------------------------------------------------------
-- A seção 5.6 pede duas coisas desta tarefa:
--
--   "Apresentar opções de upgrade: mais memória, CPU, armazenamento, máquina
--    adicional, homologação ou redundância."
--   "Simular impacto no preço e eventual cobrança proporcional."
--
-- O desenho segue de três escolhas:
--
-- 1. **O catálogo é da Flex, não da empresa.** Não há `organization_id` aqui:
--    a oferta é a mesma para toda a carteira, e é por isso que a leitura da
--    Central pode trazê-la sem recorte por empresa. O que é por empresa — o
--    modelo de responsabilidade financeira, os ambientes, o que já está
--    contratado — continua em `024`/`025`, e é de lá que a simulação tira a
--    base. Preço negociado de um cliente é item de proposta (`013`), não linha
--    de catálogo.
--
-- 2. **Preço de tabela nasce vazio.** `preco_mensal_centavos` e
--    `preco_unico_centavos` são anuláveis, e as opções que esta migração
--    semeia entram com os dois nulos: nenhum preço da Flex Auction foi
--    definido por uma pessoa, e inventar número aqui faria a Central simular
--    cobrança a partir de ficção. Opção sem preço aparece como "preço sob
--    consulta" e a simulação diz que o valor vem na análise comercial — o que
--    é verdade. Nenhum script semeia preço: quem precisa de valor para
--    verificar publica e devolve a nulo (é o que o script do navegador faz),
--    e produção espera a decisão humana (pendência registrada).
--
-- 3. **O incremento é a unidade de venda.** `quantidade_incremento` +
--    `unidade` dizem o que uma "unidade" da opção entrega ("2 vCPU", "1
--    ambiente"), e a simulação multiplica por quantas o cliente pediu. Assim a
--    mesma linha serve para "mais 2 vCPU" e para "mais 10 vCPU" sem o catálogo
--    virar uma linha por tamanho.
--
-- Nada aqui guarda credencial, chave ou segredo, pela mesma razão de `024`.
-- ---------------------------------------------------------------------------

CREATE TABLE upgrade_opcoes (
  id              TEXT PRIMARY KEY,
  -- Código estável, para o seed, o teste e a URL da simulação falarem da mesma
  -- opção sem depender do id aleatório da linha.
  codigo          TEXT NOT NULL UNIQUE CHECK (codigo GLOB '[a-z][a-z0-9_]*'),
  nome            TEXT NOT NULL CHECK (length(trim(nome)) BETWEEN 3 AND 80),
  descricao       TEXT NOT NULL CHECK (length(trim(descricao)) BETWEEN 10 AND 400),
  -- As famílias da seção 5.6. `RECURSO` acrescenta quantidade a um
  -- recurso existente; `AMBIENTE` cria ambiente novo (homologação, redundância,
  -- máquina adicional).
  categoria       TEXT NOT NULL CHECK (categoria IN ('RECURSO', 'AMBIENTE')),
  -- Que recurso a opção aumenta, quando aumenta um. Mesma lista de
  -- `resources.tipo` (024). Nulo nas opções de categoria `AMBIENTE`.
  recurso_tipo    TEXT CHECK (recurso_tipo IS NULL
                    OR recurso_tipo IN ('VCPU', 'RAM', 'ARMAZENAMENTO', 'TRAFEGO', 'OUTRO')),
  unidade         TEXT NOT NULL CHECK (length(trim(unidade)) BETWEEN 1 AND 20),
  quantidade_incremento INTEGER NOT NULL CHECK (quantidade_incremento > 0),
  -- Quantas unidades da opção um pedido pode levar, para o formulário ter teto
  -- e a simulação não multiplicar por um número absurdo vindo da URL.
  quantidade_maxima INTEGER NOT NULL DEFAULT 20
                    CHECK (quantidade_maxima BETWEEN 1 AND 1000),
  -- Preço de tabela, em centavos por unidade de incremento. Nulo = sob
  -- consulta (ver escolha 2 acima). Zero é permitido (item de cortesia);
  -- negativo, não.
  preco_mensal_centavos INTEGER CHECK (preco_mensal_centavos IS NULL OR preco_mensal_centavos >= 0),
  -- Custo único de execução (setup, migração), quando houver.
  preco_unico_centavos  INTEGER CHECK (preco_unico_centavos IS NULL OR preco_unico_centavos >= 0),
  -- A execução desta opção derruba o serviço? Quando `1`, o pedido da tarefa
  -- 6.8 exige janela de manutenção e política de backup antes de executar, e a
  -- Central avisa disso já na simulação.
  risco_indisponibilidade INTEGER NOT NULL DEFAULT 0
                    CHECK (risco_indisponibilidade IN (0, 1)),
  -- O que a Flex precisa conferir antes de dizer sim. Texto curto, mostrado na
  -- simulação para o cliente não tomar a estimativa por aprovação.
  observacao_tecnica TEXT CHECK (observacao_tecnica IS NULL OR length(observacao_tecnica) <= 400),
  ativo           INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  -- Ordem de apresentação. Alfabética poria "Armazenamento" antes de "CPU" e
  -- enterraria o que a maioria pede.
  ordem           INTEGER NOT NULL DEFAULT 100,
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  -- Opção de recurso diz qual recurso; opção de ambiente, não.
  CHECK ((categoria = 'RECURSO') = (recurso_tipo IS NOT NULL))
);

CREATE INDEX idx_upgrade_opcoes_vitrine ON upgrade_opcoes (ativo, ordem, nome);

-- ---------------------------------------------------------------------------
-- As opções da seção 5.6, sem preço
-- ---------------------------------------------------------------------------
-- Os ids são fixos (prefixo `upo_`) porque são linhas de configuração do
-- produto, não dado de cliente — mesma escolha das políticas de SLA em `104`.
INSERT INTO upgrade_opcoes
  (id, codigo, nome, descricao, categoria, recurso_tipo, unidade,
   quantidade_incremento, quantidade_maxima, risco_indisponibilidade,
   observacao_tecnica, ordem, criado_em, atualizado_em)
VALUES
  ('upo_vcpu', 'mais_vcpu', 'Mais CPU',
   'Acrescenta capacidade de processamento ao ambiente escolhido. Indicado quando o uso de CPU encosta no limite contratado em horário de leilão.',
   'RECURSO', 'VCPU', 'vCPU', 2, 16, 1,
   'Redimensionar a instância exige reinício, então a execução é agendada em janela de manutenção.',
   10, '2026-11-29T00:00:00.000Z', '2026-11-29T00:00:00.000Z'),

  ('upo_ram', 'mais_memoria', 'Mais memória',
   'Acrescenta memória RAM ao ambiente escolhido. Indicado quando a aplicação começa a usar disco como memória e as páginas ficam lentas.',
   'RECURSO', 'RAM', 'GB', 4, 64, 1,
   'Redimensionar a instância exige reinício, então a execução é agendada em janela de manutenção.',
   20, '2026-11-29T00:00:00.000Z', '2026-11-29T00:00:00.000Z'),

  ('upo_disco', 'mais_armazenamento', 'Mais armazenamento',
   'Amplia o disco do ambiente escolhido, para fotos, documentos e laudos dos lotes. A ampliação é feita sem apagar nada do que já está lá.',
   'RECURSO', 'ARMAZENAMENTO', 'GB', 100, 200, 0,
   'Ampliação de volume ocorre com o ambiente de pé; a redução, não — reduzir disco é pedido separado.',
   30, '2026-11-29T00:00:00.000Z', '2026-11-29T00:00:00.000Z'),

  ('upo_trafego', 'mais_trafego', 'Mais tráfego',
   'Amplia a franquia mensal de transferência de dados, que é o que se consome quando muita gente assiste ao leilão ao mesmo tempo.',
   'RECURSO', 'TRAFEGO', 'GB/mês', 500, 100, 0,
   'Franquia de tráfego vale por mês de competência e não acumula saldo não usado.',
   40, '2026-11-29T00:00:00.000Z', '2026-11-29T00:00:00.000Z'),

  ('upo_maquina', 'maquina_adicional', 'Máquina adicional',
   'Acrescenta uma instância ao conjunto que atende o leilão, para dividir a carga entre mais de uma máquina em dia de pico.',
   'AMBIENTE', NULL, 'máquina', 1, 8, 0,
   'Exige revisão de balanceamento e de sessão compartilhada antes da entrada em operação.',
   50, '2026-11-29T00:00:00.000Z', '2026-11-29T00:00:00.000Z'),

  ('upo_homolog', 'ambiente_homologacao', 'Ambiente de homologação',
   'Cria um ambiente separado para testar alterações e treinar a equipe antes de publicar qualquer coisa em produção.',
   'AMBIENTE', NULL, 'ambiente', 1, 2, 0,
   'O ambiente nasce com cópia da estrutura de produção, sem os dados pessoais dos participantes.',
   60, '2026-11-29T00:00:00.000Z', '2026-11-29T00:00:00.000Z'),

  ('upo_redund', 'redundancia', 'Redundância',
   'Mantém uma réplica pronta para assumir se o ambiente principal cair, reduzindo o tempo de leilão fora do ar.',
   'AMBIENTE', NULL, 'ambiente', 1, 2, 0,
   'Exige definição de política de backup e de ponto de retomada antes do provisionamento.',
   70, '2026-11-29T00:00:00.000Z', '2026-11-29T00:00:00.000Z');
