| Central do Cliente | `/central/login`, `/central/recuperar-senha`, `/central/redefinir-senha`, `/central/mfa`, `/central` | entrada pronta, com segundo fator opcional; o painel da área chega nas fases 4 a 6 |
| Painel Administrativo | `/admin/login`, `/admin/recuperar-senha`, `/admin/redefinir-senha`, `/admin/mfa`, `/admin` | entrada pronta, com segundo fator obrigatório; o painel chega nas fases 3 a 7 |# Plataforma de Gestão — FlexAuction

Painel Administrativo interno, Central do Cliente e a API que serve as duas.
Construída a partir de `docs/especificacao-gestao.md` (na pasta de trabalho, um
nível acima deste projeto).

Esta aplicação **não** é a landing institucional. A landing vive em
`../landing-page` e tem repositório próprio.

## O que já existe

| Área | Rota | Estado |
| --- | --- | --- |
| Escolha da porta de entrada | `/` | pronta |
| Central do Cliente | `/central/login`, `/central/recuperar-senha`, `/central/redefinir-senha`, `/central/mfa`, `/central` | entrada pronta, com segundo fator quando o papel pedir; o painel da área chega nas fases 4 a 6 |
| Painel Administrativo | `/admin/login`, `/admin/recuperar-senha`, `/admin/redefinir-senha`, `/admin/mfa`, `/admin` | entrada pronta, com segundo fator obrigatório; o painel chega nas fases 3 a 7 |

O andamento por fase e tarefa fica em `../docs/flex-progresso.md`; as decisões
técnicas e o porquê de cada uma, em `../docs/flex-decisoes.md`.

## Requisitos

* **Node 24** (`>=24.0.0 <25`). O projeto usa `node:sqlite` e execução direta de
  TypeScript, dois recursos que só existem a partir dessa versão.
* **npm 11** ou mais novo.

Nada além disso: não há banco servidor, Docker nem serviço externo para subir.

## Instalação

```bash
npm install
cp .env.example .env          # no Windows: copy .env.example .env
npm run db:migrate            # cria ./var/flex-dev.sqlite e aplica as migrações
npm run db:seed               # massa mínima de desenvolvimento
npm run dev                   # http://localhost:3001
```

O `db:seed` imprime as três contas que cria e a senha delas. Defina `SEED_SENHA`
no `.env` para escolher a senha; sem a variável, o seed sorteia uma e a mostra
**uma única vez**. Nenhuma senha de exemplo fica escrita no repositório.

As contas do seed:

| Conta | Área | Papel |
| --- | --- | --- |
| `admin@flexauction.test` | Painel | Administrador master (exige segundo fator) |
| `admin@alfa-leiloes.test` | Central | Administrador da empresa Alfa |
| `admin@beta-leiloes.test` | Central | Administrador da empresa Beta |

As duas empresas existem para que o teste de isolamento tenha o que provar: a
Alfa não pode enxergar nada da Beta.

### Primeiro acesso ao Painel

O administrador master entra com e-mail e senha e cai na tela de segundo fator.
Ali ele começa a inscrição, cadastra a chave num aplicativo autenticador
(Authy, Google Authenticator, 1Password, Bitwarden — qualquer um que faça TOTP)
e confirma com o código. Os códigos de recuperação aparecem uma única vez.

## Comandos

| Comando | O que faz |
| --- | --- |
| `npm run dev` | servidor de desenvolvimento na porta 3001 |
| `npm run build` | compilação de produção |
| `npm start` | serve a compilação, na 3001 |
| `npm run lint` | ESLint (`next/core-web-vitals`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | suíte inteira (`node:test`) |
| `npm run db:migrate` | aplica as migrações pendentes no banco de desenvolvimento |
| `npm run db:migrate:test` | o mesmo, no banco de teste |
| `npm run db:seed` | massa de desenvolvimento (recusa rodar em produção) |

A porta é 3001 porque a landing ocupa a 3000 e a verificação de origem do CSRF
compara com `APP_URL`.

Os testes abrem banco em memória e aplicam todas as migrações — não tocam no
banco de desenvolvimento e não precisam de `db:migrate` antes.

## Variáveis de ambiente

Todas estão documentadas, uma a uma, em `.env.example`. O `.env` nunca entra no
git. Resumo do que importa:

* `APP_SECRET` — assina o token de CSRF. **Obrigatória em produção**: sem ela, a
  aplicação se recusa a iniciar. Fora de produção, um valor derivado permite
  rodar sem configurar nada.
* `DATABASE_FILE` / `DATABASE_FILE_TEST` — arquivos SQLite locais.
* `SESSAO_*`, `LOGIN_*`, `RESET_SENHA_*` — validade de sessão, bloqueio por
  tentativas e janela do token de redefinição.
* `CONFIAR_PROXY` — ligue **apenas** se houver proxy reverso confiável na
  frente. Sem proxy, `x-forwarded-for` é forjável e o limite por IP viraria
  teatro.
* `*_ADAPTADOR` — cada integração externa (e-mail, pagamento, assinatura,
  WhatsApp, cloud, fiscal, monitoramento) tem interface neutra e um adaptador
  `dev` que registra a operação e **se recusa a iniciar em produção**. Nenhum
  fornecedor foi escolhido: a escolha é humana e está listada em "Pendências
  humanas" no progresso.

Leitura de `process.env` acontece num lugar só, `lib/config/ambiente.ts`.
Variável nova entra lá e no `.env.example` no mesmo commit.

## Banco e migrações

O banco é SQLite via `node:sqlite`, isolado em `lib/db/driver.ts` — nenhum
módulo de domínio importa o driver direto. Trocar de banco é reescrever esse
arquivo e traduzir os `.sql`.

Migrações são arquivos numerados em `migrations/`, aplicados em ordem por
`lib/db/migrador.ts`, que guarda o checksum de cada uma: **editar uma migração
já aplicada é erro**, não um `UPDATE` silencioso. Mudança de schema = arquivo
novo.

```
migrations/
  001_base.sql        organizações, usuários, vínculos, papéis e permissões
  002_auth.sql        sessão, redefinição de senha, MFA e tentativas de login
  003_auditoria.sql   trilha de auditoria, uma linha por campo alterado
  004_seguranca.sql   janela deslizante do rate limiting
```

## Estrutura

```
app/
  central/            Central do Cliente: páginas e Server Actions da área
  admin/              Painel Administrativo: páginas, Server Actions e MFA
  layout.tsx          fontes da marca, metadados e ícones
  not-found.tsx       404 da plataforma
components/
  ui/                 primitivos: Campo, Botao, Aviso
  autenticacao/       moldura e formulários das telas de entrada
  marca/              símbolo e assinatura da FlexAuction
lib/
  auth/               senha, sessão, MFA, RBAC, login, rotas e ponte com o Next
  db/                 driver, migrador e repositório com guarda multiempresa
  seguranca/          CSRF, cabeçalhos e rate limiting
  tenant/             contexto de organização da requisição
  integracoes/        portas neutras das integrações externas
  cadastro/           cadastro público: conta, dados da empresa e rascunho
  documentos/         validação de arquivo, envio versionado, link assinado
                      e acesso registrado
  dominio/            regras de domínio (ids, status do lead e do documento)
migrations/           schema versionado
scripts/              migrar e semear
tests/                suíte, espelhando a estrutura de lib/
middleware.ts         cabeçalhos de segurança, cookie de CSRF e porta das áreas
```

## Onde os documentos ficam em desenvolvimento

Documento enviado pela Central vai para `var/documentos/`, que está no
`.gitignore` e **fora de `public/`** — qualquer coisa dentro de `public/` é
servida por URL pelo Next, e documento de cliente não se serve por URL (seção 8
da especificação). O adaptador local recusa iniciar se a raiz configurada em
`ARMAZENAMENTO_LOCAL_RAIZ` estiver dentro de `public` ou `static`.

O arquivo só sai pela aplicação, contra um link assinado de curta validade
(`DOCUMENTO_LINK_VALIDADE_SEGUNDOS`, padrão 120s) amarrado a organização,
documento, versão e ação. Cada visualização, download, emissão de link e recusa
fica em `documento_acessos`, e os três primeiros, menos a emissão, também em
`audit_log`.

A varredura antivírus é uma porta sem fornecedor: o adaptador `dev` devolve
`NAO_VERIFICADO` para todo arquivo (e `INFECTADO` para a assinatura de teste
EICAR). Ele não finge `LIMPO`.

## Como a segurança está montada

Vale a pena ler antes de mexer em qualquer rota:

* **Duas autenticações separadas.** Usuário da Flex entra pelo Painel, usuário
  de cliente entra pela Central. Cookies com nomes e caminhos diferentes;
  sessão de uma área é recusada na outra. Nenhuma mensagem de erro revela que a
  conta existe do outro lado.
* **A organização vem da sessão.** Nunca de URL, corpo ou parâmetro.
  `lib/tenant/contexto.ts` é o único lugar autorizado a responder "de quem são
  os dados desta requisição", e `lib/db/repositorio.ts` recusa consulta a tabela
  multiempresa sem filtro de organização.
* **Toda mutação passa por `protegerMutacao`** (`lib/seguranca/requisicao.ts`):
  método, origem, token de CSRF amarrado à sessão e dois limites de taxa — por
  IP e por identidade.
* **Senha com scrypt**, parâmetros no próprio hash e rehash automático no login
  quando o custo sobe. Token de sessão, token de redefinição e código de
  recuperação ficam no banco apenas como hash.
* **Auditoria append-only**, uma linha por campo alterado, com autor, data,
  origem (IP e user agent), valor anterior e valor novo. Campo sensível entra
  como `[redigido]`.
* **Log estruturado em JSON** com redação de segredo, token e senha em qualquer
  profundidade.

Rota nova dentro de `/admin` ou `/central` **nasce protegida**: a lista de
exceções públicas está em `lib/auth/rotas.ts` e é fechada por padrão.

## Testes

```bash
npm test                              # tudo
npm test -- tests/auth/login.test.ts  # um arquivo
```

`tests/isolamento.test.ts` é o teste de isolamento entre empresas e roda em toda
fase, crescendo junto com a superfície: ele existe para provar que um usuário da
empresa A não alcança dado da empresa B por URL, corpo, parâmetro ou troca de
id.
