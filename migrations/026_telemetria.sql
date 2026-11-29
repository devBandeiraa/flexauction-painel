-- ---------------------------------------------------------------------------
-- Telemetria de consumo dos ambientes (seções 5.6 e 6.7; tarefas 6.5 e 6.6)
-- ---------------------------------------------------------------------------
-- A seção 5.6 é condicional, e a condição é o assunto desta migração:
--
--   "Exibir consumo atual e histórico somente quando houver telemetria
--    confiável."
--
-- Guardar número de consumo é fácil; provar que ele merece aparecer na tela do
-- cliente é o problema. Daí o desenho:
--
-- 1. **Amostra, não medidor.** Cada linha é uma medição de um instante, com a
--    hora em que foi coletada e de onde veio. Não há coluna "consumo atual"
--    em `resources`: um campo mutável não diz quando foi atualizado, e uma tela
--    que lê "87%" sem saber se é de agora ou de abril está afirmando o que não
--    sabe. O consumo atual é a amostra mais recente; o histórico é a série.
--
-- 2. **A confiabilidade é estrutural, não opinião da tela.** `adaptador_real`
--    guarda se a amostra veio de um monitoramento de verdade (`1`) ou do
--    adaptador de desenvolvimento, que simula (`0`). Enquanto nenhum
--    fornecedor de monitoramento estiver contratado, toda amostra entra com
--    `0`, e a leitura da Central descarta `0` — ou seja, a tela não tem como
--    mostrar consumo simulado nem por descuido de quem a escrever depois. A
--    segunda metade da condição é idade: amostra velha não é consumo atual, e
--    o corte está em `lib/infraestrutura/consumo-tipos.ts`.
--
-- 3. **Valor em milésimos da unidade, inteiro.** Mesma razão dos centavos em
--    dinheiro (001_base.sql): 3,5 GB vira 3500 e nenhuma soma depende de ponto
--    flutuante. A unidade é a do recurso ("vCPU", "GB", "GB/mês"), copiada na
--    amostra para que a série continue legível se o recurso for renomeado.
--
-- 4. **A amostra aponta para o recurso quando existe um.** `resource_id` é
--    anulável porque há métrica de ambiente que não corresponde a item
--    contratado nenhum (latência, requisições). Quando aponta, a comparação
--    "contratado x provisionado x consumido" da seção 5.6 fecha sozinha.
--
-- 5. **Nenhuma credencial.** Igual à `024`: endereço e número, nunca chave de
--    API do monitoramento. A chave do fornecedor fica no ambiente do processo
--    (`MONITORAMENTO_API_KEY` em `.env.example`), nunca no banco.
--
-- Comparar limite contratado com recurso provisionado (tarefa 6.6) **não** usa
-- esta tabela: as duas quantidades já estão em `resources` desde a `024`. A
-- comparação é leitura e tela, e entra na mesma tarefa porque é a mesma
-- pergunta do cliente: "o que eu contratei, o que está de pé, e quanto disso
-- eu estou usando".
-- ---------------------------------------------------------------------------

CREATE TABLE telemetria_amostras (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  environment_id  TEXT NOT NULL,
  -- Anulável: métrica de ambiente pode não ter item contratado correspondente.
  resource_id     TEXT,

  -- A mesma lista de `resources.tipo`, mais as métricas que só existem medidas.
  metrica         TEXT NOT NULL
                  CHECK (metrica IN ('VCPU', 'RAM', 'ARMAZENAMENTO', 'TRAFEGO', 'OUTRO')),
  unidade         TEXT NOT NULL CHECK (length(trim(unidade)) BETWEEN 1 AND 20),
  -- Valor medido, em milésimos da unidade. Nunca negativo.
  valor_milesimos INTEGER NOT NULL CHECK (valor_milesimos >= 0),

  -- Quando a medição aconteceu, segundo a fonte. É esta hora que decide se o
  -- número ainda é "consumo atual", não `criado_em`.
  coletado_em     TEXT NOT NULL,
  -- Nome do adaptador que entregou a amostra, ex.: `dev`. Para diagnóstico.
  fonte           TEXT NOT NULL CHECK (length(trim(fonte)) BETWEEN 1 AND 40),
  -- 1 = monitoramento de verdade; 0 = adaptador que simula. A Central só exibe 1.
  adaptador_real  INTEGER NOT NULL DEFAULT 0 CHECK (adaptador_real IN (0, 1)),

  criado_em       TEXT NOT NULL,

  FOREIGN KEY (environment_id, organization_id)
    REFERENCES environments (id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (resource_id, organization_id)
    REFERENCES resources (id, organization_id) ON DELETE CASCADE
);

-- A consulta da tela: a amostra mais recente de cada recurso de um ambiente.
CREATE INDEX idx_telemetria_ambiente
  ON telemetria_amostras (organization_id, environment_id, coletado_em DESC);

-- A série de um recurso, para o histórico.
CREATE INDEX idx_telemetria_recurso
  ON telemetria_amostras (organization_id, resource_id, coletado_em DESC);

-- Duas coletas da mesma métrica no mesmo instante são a mesma coleta: o
-- agendador que roda duas vezes não duplica a série.
CREATE UNIQUE INDEX idx_telemetria_sem_repeticao
  ON telemetria_amostras (organization_id, environment_id, metrica, coletado_em,
                          COALESCE(resource_id, ''));

CREATE TRIGGER trg_telemetria_organizacao_imutavel
BEFORE UPDATE OF organization_id ON telemetria_amostras
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa de uma amostra de telemetria nao muda');
END;

-- O recurso medido tem de ser do mesmo ambiente da amostra. Sem isto, uma
-- amostra poderia pendurar o consumo de produção num recurso de homologação
-- da mesma empresa, e a tela compararia limites que não se falam.
CREATE TRIGGER trg_telemetria_recurso_mesmo_ambiente_insert
BEFORE INSERT ON telemetria_amostras
FOR EACH ROW
WHEN NEW.resource_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM resources
     WHERE id = NEW.resource_id
       AND organization_id = NEW.organization_id
       AND environment_id = NEW.environment_id)
BEGIN
  SELECT RAISE(ABORT, 'a amostra aponta para recurso de outro ambiente');
END;

CREATE TRIGGER trg_telemetria_recurso_mesmo_ambiente_update
BEFORE UPDATE OF resource_id, environment_id ON telemetria_amostras
FOR EACH ROW
WHEN NEW.resource_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM resources
     WHERE id = NEW.resource_id
       AND organization_id = NEW.organization_id
       AND environment_id = NEW.environment_id)
BEGIN
  SELECT RAISE(ABORT, 'a amostra aponta para recurso de outro ambiente');
END;
