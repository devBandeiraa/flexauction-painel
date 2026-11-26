import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, Lock, ShieldOff } from 'lucide-react';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { Aviso } from '@/components/ui/Aviso';
import { dataBR, dataHoraBR } from '@/lib/dominio/formato';
import { formatarCep, formatarTelefone } from '@/lib/dominio/documentos-br';
import { rotuloInternoDocumento, type StatusDocumento } from '@/lib/dominio/documentos';
import type { StatusCliente } from '@/lib/dominio/cliente-status';
import type {
  AtividadeDaFicha,
  BlocoRestrito,
  FichaCliente as Ficha,
  UsuarioVinculado,
} from '@/lib/clientes/ficha-cliente';
import { CpfRepresentante, type AcaoCpf } from './CpfRepresentante';
import { ListaRevelavel } from './ListaRevelavel';

/**
 * Quantos itens cada lista longa mostra antes do primeiro clique.
 *
 * Oito e não vinte: medido no navegador, 12 usuários davam 1.657 px e 30
 * atividades, 2.267 px — cinco telas de celular entre o cabeçalho e o rodapé.
 * O número é menor que o das interações (D-113) porque aqui são duas listas na
 * mesma página, e elas somam.
 */
const POR_VEZ = 8;

/** Mesmo mapa de tom da carteira: uma linha não muda de cor ao ser aberta. */
function tomDoEstado(estado: StatusCliente): TomEtiqueta {
  if (estado === 'ATIVO') return 'sucesso';
  if (estado === 'SUSPENSO') return 'alerta';
  if (estado === 'ENCERRADO') return 'erro';
  if (estado === 'EM_IMPLANTACAO') return 'informacao';
  return 'neutro';
}

const TOM_DOCUMENTO: Record<StatusDocumento, TomEtiqueta> = {
  AUSENTE: 'neutro',
  PENDENTE: 'informacao',
  APROVADO: 'sucesso',
  RECUSADO: 'erro',
  REENVIAR: 'alerta',
};

// ---------------------------------------------------------------------------
// Moldura comum
// ---------------------------------------------------------------------------

/** Painel de rótulo e valor. Mesma moldura da ficha do interessado. */
function Painel({
  titulo,
  children,
  rodape,
}: {
  titulo: string;
  children: React.ReactNode;
  rodape?: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="border-b border-line bg-surface-sunken/60 px-4 py-2.5 text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">
        {titulo}
      </h2>
      {children}
      {rodape ? <div className="border-t border-line px-4 py-3">{rodape}</div> : null}
    </section>
  );
}

type Linha = { rotulo: string; valor: React.ReactNode };

/**
 * Lista de rótulo e valor.
 *
 * Rótulo empilhado no celular e em coluna fixa no desktop, igual à ficha do
 * interessado: em 320 px duas colunas deixam 9rem para "Inscrição municipal" e
 * 5rem para o número, e nenhum dos dois cabe.
 */
function Linhas({ linhas, vazio }: { linhas: readonly Linha[]; vazio: string }) {
  const visiveis = linhas.filter(
    (l) => l.valor !== null && l.valor !== undefined && l.valor !== '',
  );
  if (visiveis.length === 0) {
    return <p className="px-4 py-4 text-[0.8125rem] text-muted">{vazio}</p>;
  }
  return (
    <dl className="divide-y divide-line">
      {visiveis.map((linha) => (
        <div
          key={linha.rotulo}
          className="grid gap-0.5 px-4 py-2.5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-4"
        >
          <dt className="text-[0.8125rem] text-muted">{linha.rotulo}</dt>
          <dd className="min-w-0 break-words text-[0.9375rem] text-ink">{linha.valor}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Bloco que depende de permissão: o conteúdo, ou o motivo de não ter. */
function SeBloqueado({ bloco }: { bloco: BlocoRestrito<unknown> }) {
  if (bloco.disponivel) return null;
  return (
    <p className="flex items-start gap-2 px-4 py-4 text-[0.8125rem] leading-relaxed text-muted">
      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {/* Diz o motivo em vez de desaparecer: bloco ausente é lido como "esta
          empresa não tem" — e o que é restrição viraria fato falso. */}
      <span>{bloco.motivo}</span>
    </p>
  );
}

// ---------------------------------------------------------------------------
// Cabeçalho
// ---------------------------------------------------------------------------

/**
 * Cabeçalho da ficha: quem é, em que estado está, e a volta para a carteira.
 *
 * O link de volta carrega o recorte da carteira (ele vem na URL da ficha),
 * porque voltar para uma lista sem o recorte aplicado é perder o trabalho de
 * ter filtrado.
 */
export function CabecalhoFichaCliente({
  ficha,
  voltarPara,
}: {
  ficha: Ficha;
  voltarPara: string;
}) {
  return (
    <div className="space-y-3">
      <Link
        href={voltarPara}
        className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Clientes
      </Link>

      <div className="space-y-2">
        <h1 className="font-display text-xl font-semibold leading-tight tracking-[-0.02em] text-navy sm:text-2xl">
          {ficha.razaoSocial}
        </h1>
        <p className="text-sm text-muted">
          <span className="tabular-nums">{ficha.cnpjFormatado ?? ficha.cnpj ?? 'CNPJ não informado'}</span>
          {ficha.nomeFantasia ? <span> · {ficha.nomeFantasia}</span> : null}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Etiqueta
          tom={tomDoEstado(ficha.status)}
          descricao={`O cliente lê: ${ficha.rotuloStatusPublico}`}
        >
          {ficha.rotuloStatus}
        </Etiqueta>

        {/* Só aparece quando é verdade, e é o aviso mais importante da ficha:
            nestes estados o acesso ao sistema de leilões está barrado. */}
        {ficha.acessoAoProdutoBloqueado ? (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-danger/25 bg-danger-bg px-2 py-0.5 text-xs font-medium text-danger">
            <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
            Acesso ao sistema de leilões barrado
          </span>
        ) : null}
      </div>

      <dl className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted">
        <div className="flex items-baseline gap-1.5">
          <dt>Cliente desde</dt>
          <dd className="tabular-nums text-ink-soft">
            {ficha.clienteDesde ? dataBR(ficha.clienteDesde) : 'ainda não promovido'}
          </dd>
        </div>
        {ficha.statusEm ? (
          <div className="flex items-baseline gap-1.5">
            <dt>Neste estado desde</dt>
            <dd className="tabular-nums text-ink-soft" title={dataHoraBR(ficha.statusEm)}>
              {dataBR(ficha.statusEm)}
            </dd>
          </div>
        ) : null}
        <div className="flex items-baseline gap-1.5">
          <dt>Cadastro criado</dt>
          <dd className="tabular-nums text-ink-soft" title={dataHoraBR(ficha.criadoEm)}>
            {dataBR(ficha.criadoEm)}
          </dd>
        </div>
      </dl>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export function PainelEstado({ ficha }: { ficha: Ficha }) {
  return (
    <Painel titulo="Estado do cliente">
      <div className="space-y-3 px-4 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <Etiqueta tom={tomDoEstado(ficha.status)}>{ficha.rotuloStatus}</Etiqueta>
          {ficha.statusEm ? (
            <span className="text-xs tabular-nums text-muted" title={dataHoraBR(ficha.statusEm)}>
              desde {dataBR(ficha.statusEm)}
            </span>
          ) : null}
        </div>

        {/* A frase que o cliente lê na Central, ao lado do rótulo interno: as
            duas linguagens na mesma tela evitam que a equipe descreva o estado
            de um jeito e o sistema de outro para a empresa. */}
        <div className="rounded-md border border-line bg-surface-sunken/50 px-3 py-2.5">
          <p className="text-[0.8125rem] font-medium text-ink-soft">
            Na Central, o cliente lê “{ficha.rotuloStatusPublico}”
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            {ficha.descricaoStatusPublica}
          </p>
        </div>

        {ficha.acessoAoProdutoBloqueado ? (
          <Aviso tom="alerta" titulo="O acesso ao produto está barrado">
            Neste estado, os usuários desta empresa não entram no sistema de leilões. A Central
            continua aberta para eles acompanharem a conta.
          </Aviso>
        ) : null}
      </div>
    </Painel>
  );
}

export function PainelCadastro({ ficha }: { ficha: Ficha }) {
  return (
    <Painel titulo="Cadastro">
      <Linhas
        vazio="Esta empresa não tem dados cadastrais preenchidos."
        linhas={[
          { rotulo: 'Razão social', valor: ficha.razaoSocial },
          { rotulo: 'Nome fantasia', valor: ficha.nomeFantasia },
          {
            rotulo: 'CNPJ',
            valor: ficha.cnpj ? (
              <span className="tabular-nums">{ficha.cnpjFormatado ?? ficha.cnpj}</span>
            ) : null,
          },
          { rotulo: 'Inscrição estadual', valor: ficha.inscricaoEstadual },
          { rotulo: 'Inscrição municipal', valor: ficha.inscricaoMunicipal },
          {
            rotulo: 'Site',
            valor: ficha.site ? (
              // `rel` completo: link para fora, em tela interna, não leva
              // referência nem janela da sessão com ele.
              <a
                href={ficha.site}
                target="_blank"
                rel="noreferrer noopener nofollow"
                className="break-all text-coral-text underline-offset-4 hover:underline"
              >
                {ficha.site}
              </a>
            ) : null,
          },
          {
            rotulo: 'E-mail geral',
            valor: ficha.emailGeral ? (
              <a
                href={`mailto:${ficha.emailGeral}`}
                className="break-all text-coral-text underline-offset-4 hover:underline"
              >
                {ficha.emailGeral}
              </a>
            ) : null,
          },
          {
            rotulo: 'Telefone geral',
            valor: ficha.telefoneGeral ? (
              <span className="tabular-nums">{formatarTelefone(ficha.telefoneGeral)}</span>
            ) : null,
          },
          {
            rotulo: 'Última atualização',
            valor: (
              <span className="tabular-nums" title={dataHoraBR(ficha.atualizadoEm)}>
                {dataBR(ficha.atualizadoEm)}
              </span>
            ),
          },
        ]}
      />
    </Painel>
  );
}

export function PainelEndereco({ ficha }: { ficha: Ficha }) {
  const rua = [ficha.logradouro, ficha.numero].filter(Boolean).join(', ');
  return (
    <Painel titulo="Endereço">
      <Linhas
        vazio="Esta empresa ainda não informou endereço."
        linhas={[
          { rotulo: 'Logradouro', valor: rua || null },
          { rotulo: 'Complemento', valor: ficha.complemento },
          { rotulo: 'Bairro', valor: ficha.bairro },
          {
            rotulo: 'Cidade',
            valor: ficha.cidade ? (
              <>
                {ficha.cidade}
                {ficha.uf ? <span className="text-muted"> · {ficha.uf}</span> : null}
              </>
            ) : null,
          },
          {
            rotulo: 'CEP',
            valor: ficha.cep ? (
              <span className="tabular-nums">{formatarCep(ficha.cep)}</span>
            ) : null,
          },
        ]}
      />
    </Painel>
  );
}

/**
 * O representante legal, com o CPF sob pedido.
 *
 * Nome, cargo e poderes vêm da ficha, que é o que a equipe corrige; o CPF vem do
 * cadastro de origem, que é o que a empresa declarou — e por isso ele depende de
 * `lead.ler` **além** de `documento.sensivel.ler`. Quando o perfil não tem a
 * primeira, a máscara nem chega à tela, e o componente do CPF diz que o dado
 * existe e está restrito, em vez de afirmar que não existe.
 */
export function PainelRepresentante({
  ficha,
  tokenCsrf,
  acaoRevelarCpf,
}: {
  ficha: Ficha;
  tokenCsrf: string;
  acaoRevelarCpf: AcaoCpf;
}) {
  const { representante } = ficha;
  const temAlgo =
    representante.nome !== null ||
    representante.cargo !== null ||
    representante.poderes !== null ||
    representante.cpfMascarado !== null ||
    representante.conta !== null ||
    ficha.cadastroRestrito;

  return (
    <Painel titulo="Representante legal">
      {temAlgo ? (
        <Linhas
          vazio="Esta empresa ainda não tem representante registrado."
          linhas={[
            { rotulo: 'Nome', valor: representante.nome },
            { rotulo: 'Cargo', valor: representante.cargo },
            { rotulo: 'Poderes', valor: representante.poderes },
            {
              rotulo: 'CPF',
              valor: (
                <CpfRepresentante
                  organizacaoId={ficha.id}
                  cpfMascarado={representante.cpfMascarado}
                  revelavel={representante.cpfRevelavel}
                  cadastroRestrito={ficha.cadastroRestrito}
                  temCadastro={ficha.cadastroDeOrigem !== null || ficha.cadastroRestrito}
                  tokenCsrf={tokenCsrf}
                  acao={acaoRevelarCpf}
                />
              ),
            },
            {
              rotulo: 'Conta na Central',
              valor: representante.conta ? (
                <>
                  {representante.conta.nome}
                  <span className="block break-all text-[0.8125rem] text-muted">
                    {representante.conta.email}
                  </span>
                </>
              ) : null,
            },
          ]}
        />
      ) : (
        <p className="px-4 py-4 text-[0.8125rem] text-muted">
          Esta empresa ainda não tem representante registrado.
        </p>
      )}
    </Painel>
  );
}

export function PainelContatos({ ficha }: { ficha: Ficha }) {
  if (ficha.contatos.length === 0) {
    return (
      <Painel titulo="Contatos">
        <p className="px-4 py-4 text-[0.8125rem] leading-relaxed text-muted">
          Nenhum contato registrado. Os contatos administrativo, financeiro e técnico são mantidos
          pela própria empresa na Central do Cliente.
        </p>
      </Painel>
    );
  }

  return (
    <Painel titulo="Contatos">
      <ul className="divide-y divide-line">
        {ficha.contatos.map((contato) => (
          <li key={contato.id} className="space-y-1 px-4 py-3">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="min-w-0 break-words text-[0.9375rem] font-medium text-ink">
                {contato.nome}
              </span>
              <Etiqueta tom="neutro">{contato.rotuloTipo}</Etiqueta>
              {/* Diz de onde o contato veio: copiado do cadastro ou digitado
                  aqui. A diferença importa quando o dado está errado — um se
                  corrige com a empresa, o outro na ficha. */}
              {contato.doCadastro ? (
                <span className="text-xs text-muted">do cadastro</span>
              ) : null}
            </div>
            {contato.cargo ? <p className="text-[0.8125rem] text-muted">{contato.cargo}</p> : null}
            <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[0.8125rem]">
              {contato.email ? (
                <a
                  href={`mailto:${contato.email}`}
                  className="min-w-0 break-all text-coral-text underline-offset-4 hover:underline"
                >
                  {contato.email}
                </a>
              ) : null}
              {contato.telefone ? (
                <span className="tabular-nums text-ink-soft">
                  {formatarTelefone(contato.telefone)}
                </span>
              ) : null}
            </div>
            {contato.observacao ? (
              <p className="break-words text-xs leading-relaxed text-muted">
                {contato.observacao}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </Painel>
  );
}

/**
 * Usuário que entra de fato na Central: conta ligada **e** não bloqueada.
 *
 * É a mesma condição da coluna "Usuários ativos" da carteira
 * (`u.ativo = 1 AND u.bloqueado_em IS NULL`). Duas definições do mesmo número
 * em duas telas é o defeito que faz a equipe deixar de confiar nas duas.
 */
function entraNaCentral(usuario: UsuarioVinculado): boolean {
  return usuario.ativo && usuario.bloqueadoEm === null;
}

export function PainelUsuarios({ ficha }: { ficha: Ficha }) {
  const bloco = ficha.usuarios;

  if (!bloco.disponivel) {
    return (
      <Painel titulo="Usuários">
        <SeBloqueado bloco={bloco} />
      </Painel>
    );
  }

  if (bloco.itens.length === 0) {
    return (
      <Painel titulo="Usuários">
        <p className="px-4 py-4 text-[0.8125rem] leading-relaxed text-muted">
          Nenhum usuário vinculado a esta empresa. Enquanto não houver, ninguém dela entra na
          Central do Cliente.
        </p>
      </Painel>
    );
  }

  // **Duas condições, não uma.** A carteira conta `ativo = 1 AND bloqueado_em IS
  // NULL`, e contar aqui só `ativo` fazia a ficha dizer "12 de 12 usuários
  // ativos" para a mesma empresa que a linha da carteira mostrava com 11 — e
  // ainda deixava o usuário bloqueado sem etiqueta nenhuma, com o motivo do
  // bloqueio escrito logo abaixo. Visto comparando as duas telas no navegador.
  const ativos = bloco.itens.filter(entraNaCentral).length;

  return (
    <Painel
      titulo="Usuários"
      rodape={
        <p className="text-xs text-muted">
          <span className="tabular-nums">{ativos}</span> de{' '}
          <span className="tabular-nums">{bloco.itens.length}</span>{' '}
          {bloco.itens.length === 1 ? 'usuário ativo' : 'usuários ativos'}. Convite, bloqueio e
          revogação de sessão são da própria empresa, na Central.
        </p>
      }
    >
      <ListaRevelavel
        porVez={POR_VEZ}
        substantivo="usuários"
        itens={bloco.itens.map((usuario) => (
          <li key={usuario.id} className="space-y-1 px-4 py-3">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="min-w-0 break-words text-[0.9375rem] font-medium text-ink">
                {usuario.nome}
              </span>
              <Etiqueta tom="neutro">{usuario.papelNome}</Etiqueta>
              {usuario.principal ? (
                <span className="text-xs text-muted">conta principal</span>
              ) : null}
              {/* Bloqueado e desativado são dois fatos diferentes: um é a
                  empresa tirando o acesso de alguém, o outro é a conta
                  desligada. Uma etiqueta só para os dois esconde qual foi. */}
              {usuario.bloqueadoEm !== null ? (
                <Etiqueta tom="erro" descricao={usuario.motivoBloqueio ?? undefined}>
                  Bloqueado
                </Etiqueta>
              ) : null}
              {!usuario.ativo && usuario.bloqueadoEm === null ? (
                <Etiqueta tom="neutro" descricao="A conta está desligada e não entra na Central">
                  Desativado
                </Etiqueta>
              ) : null}
            </div>
            <p className="min-w-0 break-all text-[0.8125rem] text-muted">{usuario.email}</p>
            <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">
              <div className="flex items-baseline gap-1">
                <dt>Último acesso</dt>
                <dd className="tabular-nums text-ink-soft">
                  {usuario.ultimoAcessoEm ? dataBR(usuario.ultimoAcessoEm) : 'nunca entrou'}
                </dd>
              </div>
              <div className="flex items-baseline gap-1">
                <dt>E-mail confirmado</dt>
                <dd className="tabular-nums text-ink-soft">
                  {usuario.emailConfirmadoEm ? dataBR(usuario.emailConfirmadoEm) : 'não'}
                </dd>
              </div>
            </dl>
            {usuario.motivoBloqueio ? (
              <p className="break-words text-xs leading-relaxed text-muted">
                Motivo do bloqueio: {usuario.motivoBloqueio}
              </p>
            ) : null}
          </li>
        ))}
      />
    </Painel>
  );
}

/**
 * Documentos, em resumo.
 *
 * Resumo e não a análise inteira: decidir sobre documento é a tela do
 * interessado, que tem o histórico de versões, o link assinado e o controle de
 * aprovar e recusar. Aqui a pergunta é outra — "a documentação desta empresa
 * está em ordem?" — e o link leva a quem responde a primeira.
 *
 * **Nome de arquivo e título de dossiê sensível não chegam a esta tela** quando
 * falta `documento.sensivel.ler`: a leitura já os devolve nulos, e aqui isso
 * aparece como o tipo sem o nome do arquivo, nunca como "sem arquivo".
 */
export function PainelDocumentos({ ficha }: { ficha: Ficha }) {
  const bloco = ficha.documentos;

  if (!bloco.disponivel) {
    return (
      <Painel titulo="Documentos">
        <SeBloqueado bloco={bloco} />
      </Painel>
    );
  }

  if (bloco.itens.length === 0) {
    return (
      <Painel titulo="Documentos">
        <p className="px-4 py-4 text-[0.8125rem] leading-relaxed text-muted">
          Nenhum documento enviado por esta empresa.
        </p>
      </Painel>
    );
  }

  return (
    <Painel
      titulo="Documentos"
      rodape={
        ficha.cadastroDeOrigem ? (
          <Link
            href={`/admin/interessados/${ficha.cadastroDeOrigem.id}#documentos`}
            className="text-[0.8125rem] font-medium text-coral-text underline-offset-4 hover:underline"
          >
            Abrir a análise documental do cadastro
          </Link>
        ) : ficha.cadastroRestrito ? (
          // Nulo por permissão não é nulo por ausência. Sem este ramo, um
          // perfil com `documento.ler` e sem `lead.ler` lia que a empresa não
          // tem cadastro de origem — a frase exata que `cadastroRestrito`
          // existe para evitar. Achado na revisão independente.
          <p className="text-xs text-muted">
            A análise documental fica na ficha do cadastro de origem, que o seu perfil não abre.
          </p>
        ) : ficha.promovido ? (
          <p className="text-xs text-muted">
            A análise documental fica na ficha do cadastro de origem, e esta empresa não veio de um
            cadastro público.
          </p>
        ) : (
          <p className="text-xs text-muted">
            O vínculo com o cadastro de origem é registrado na promoção a cliente. Até lá, a análise
            documental fica na fila de interessados.
          </p>
        )
      }
    >
      <ul className="divide-y divide-line">
        {bloco.itens.map((documento) => (
          <li key={documento.id} className="space-y-1 px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="min-w-0 break-words text-[0.9375rem] text-ink">
                {documento.tipoNome}
                {documento.titulo ? (
                  <span className="text-muted"> · {documento.titulo}</span>
                ) : null}
              </span>
              <Etiqueta tom={TOM_DOCUMENTO[documento.status]} className="shrink-0">
                {rotuloInternoDocumento(documento.status)}
              </Etiqueta>
            </div>
            <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">
              {documento.sensivel ? (
                <div className="flex items-center gap-1">
                  <dt className="sr-only">Sensibilidade</dt>
                  <dd className="inline-flex items-center gap-1">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    sensível
                  </dd>
                </div>
              ) : null}
              <div className="flex items-baseline gap-1">
                <dt>Versões</dt>
                <dd className="tabular-nums text-ink-soft">{documento.versoes}</dd>
              </div>
              {documento.enviadoEm ? (
                <div className="flex items-baseline gap-1">
                  <dt>Enviado</dt>
                  <dd className="tabular-nums text-ink-soft" title={dataHoraBR(documento.enviadoEm)}>
                    {dataBR(documento.enviadoEm)}
                  </dd>
                </div>
              ) : null}
              {documento.decididoEm ? (
                <div className="flex items-baseline gap-1">
                  <dt>Decidido</dt>
                  <dd
                    className="tabular-nums text-ink-soft"
                    title={dataHoraBR(documento.decididoEm)}
                  >
                    {dataBR(documento.decididoEm)}
                  </dd>
                </div>
              ) : null}
            </dl>
          </li>
        ))}
      </ul>
    </Painel>
  );
}

/**
 * O cadastro de onde a empresa veio.
 *
 * Três situações, três frases: há cadastro e o perfil o abre (com link), há
 * cadastro e o perfil não o abre (sem link, com o motivo), e não há cadastro —
 * empresa lançada à mão no Painel. Tratar as duas últimas igual seria afirmar
 * que a empresa não veio da landing quando ela veio.
 */
export function PainelCadastroDeOrigem({ ficha }: { ficha: Ficha }) {
  const origem = ficha.cadastroDeOrigem;

  if (!origem) {
    return (
      <Painel titulo="Cadastro de origem">
        <p className="flex items-start gap-2 px-4 py-4 text-[0.8125rem] leading-relaxed text-muted">
          {ficha.cadastroRestrito ? (
            <>
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                Esta empresa veio de um cadastro público, e o seu perfil não abre cadastro. Quem
                acompanha o ciclo comercial vê o protocolo, a etapa e as respostas do questionário.
              </span>
            </>
          ) : ficha.promovido ? (
            <span>
              Esta empresa não veio de um cadastro público: ela foi lançada direto no Painel.
            </span>
          ) : (
            // `organizations.lead_origem_id` só é escrito na promoção
            // (`promoverLeadACliente`), então **toda** empresa ainda não
            // promovida chega aqui com a coluna nula — inclusive a que nasceu
            // do cadastro público. Dizer "foi lançada direto no Painel" aqui
            // contradiz, oito painéis acima, o aviso "ela tem cadastro, mas
            // não foi promovida". Achado na revisão independente.
            <span>
              O vínculo com o cadastro de origem é registrado quando a empresa é promovida a
              cliente. Enquanto isso não acontece, o acompanhamento dela é o do interessado, na
              fila.
            </span>
          )}
        </p>
      </Painel>
    );
  }

  return (
    <Painel titulo="Cadastro de origem">
      <Linhas
        vazio="O cadastro de origem não tem dados."
        linhas={[
          {
            rotulo: 'Protocolo',
            valor: origem.protocolo ? (
              <span className="font-mono text-[0.8125rem]">{origem.protocolo}</span>
            ) : null,
          },
          { rotulo: 'Etapa do cadastro', valor: origem.rotuloStatus },
          {
            rotulo: 'Enviado',
            valor: origem.enviadoEm ? (
              <span className="tabular-nums" title={dataHoraBR(origem.enviadoEm)}>
                {dataBR(origem.enviadoEm)}
              </span>
            ) : (
              <span className="text-muted">nunca enviado</span>
            ),
          },
        ]}
      />
      <div className="border-t border-line px-4 py-3">
        <Link
          href={`/admin/interessados/${origem.id}`}
          className="text-[0.8125rem] font-medium text-coral-text underline-offset-4 hover:underline"
        >
          Abrir a ficha do cadastro
        </Link>
      </div>
    </Painel>
  );
}

export function PainelObservacaoInterna({ ficha }: { ficha: Ficha }) {
  if (!ficha.observacaoInterna) return null;
  return (
    <Painel titulo="Observação interna">
      <p className="whitespace-pre-line break-words px-4 py-3.5 text-[0.9375rem] leading-relaxed text-ink">
        {ficha.observacaoInterna}
      </p>
    </Painel>
  );
}

export function PainelHistoricoEstado({ ficha }: { ficha: Ficha }) {
  if (ficha.historicoStatus.length === 0) {
    return (
      <Painel titulo="Histórico de estado">
        <p className="px-4 py-4 text-[0.8125rem] leading-relaxed text-muted">
          Esta empresa ainda não mudou de estado desde que foi cadastrada.
        </p>
      </Painel>
    );
  }

  return (
    <Painel titulo="Histórico de estado">
      <ol className="divide-y divide-line">
        {ficha.historicoStatus.map((transicao) => (
          <li key={transicao.id} className="space-y-1 px-4 py-3">
            <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-[0.8125rem] text-ink">
              <span className="text-muted">{transicao.rotuloDe}</span>
              <span className="text-muted" aria-hidden="true">
                →
              </span>
              <span className="sr-only">para</span>
              <span className="font-medium">{transicao.rotuloPara}</span>
            </p>
            {transicao.motivo ? (
              <p className="break-words text-[0.8125rem] leading-relaxed text-ink-soft">
                {transicao.motivo}
              </p>
            ) : null}
            {transicao.notaInterna ? (
              <p className="break-words text-xs leading-relaxed text-muted">
                Nota interna: {transicao.notaInterna}
              </p>
            ) : null}
            <p className="text-xs text-muted">
              <span className="tabular-nums" title={dataHoraBR(transicao.ocorridoEm)}>
                {dataBR(transicao.ocorridoEm)}
              </span>
              {' · '}
              <span className="break-words">{transicao.autor}</span>
            </p>
          </li>
        ))}
      </ol>
    </Painel>
  );
}

/**
 * A linha tem algum valor para mostrar de um lado ou do outro.
 *
 * Nem toda linha de trilha é uma alteração de valor. A leitura do CPF grava
 * `campo = 'representante_cpf'` com os **dois** valores nulos de propósito — o
 * número não entra na trilha, e o que ela registra é o fato da leitura. Sem
 * esta conferência, a ficha desenhava "representante_cpf: vazio → vazio" logo
 * abaixo de "CPF do representante consultado", que se lê como "alguém apagou o
 * CPF". Visto no navegador depois de revelar o número.
 */
function temValor(atividade: AtividadeDaFicha): boolean {
  return atividade.valorAnterior !== null || atividade.valorNovo !== null;
}

/** Uma alteração registrada na trilha, do jeito que a ficha consegue contá-la. */
function Atividade({ atividade }: { atividade: AtividadeDaFicha }) {
  return (
    <li className="space-y-1 px-4 py-3">
      <p className="break-words text-[0.9375rem] text-ink">{atividade.rotulo}</p>

      {atividade.valoresRestritos ? (
        // Nem valor, nem vazio: a frase que diz por que não há valor. Vazio
        // aqui parece defeito da tela, e é restrição de perfil.
        <p className="flex items-start gap-1.5 text-[0.8125rem] text-muted">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Alteração registrada, detalhe restrito ao seu perfil.</span>
        </p>
      ) : atividade.campo && temValor(atividade) ? (
        <p className="min-w-0 break-words text-[0.8125rem] text-ink-soft">
          <span className="text-muted">{atividade.campo}: </span>
          <span className="line-through decoration-muted/60">
            {atividade.valorAnterior ?? 'vazio'}
          </span>{' '}
          <span className="text-muted" aria-hidden="true">
            →
          </span>{' '}
          <span className="sr-only">passou a</span>
          <span className="font-medium">{atividade.valorNovo ?? 'vazio'}</span>
        </p>
      ) : null}

      <p className="text-xs text-muted">
        <span className="tabular-nums" title={dataHoraBR(atividade.ocorridoEm)}>
          {dataBR(atividade.ocorridoEm)}
        </span>
        {' · '}
        <span className="break-words">{atividade.autor}</span>
        {atividade.origemArea ? (
          <span className="text-muted"> · {atividade.origemArea}</span>
        ) : null}
      </p>
    </li>
  );
}

export function PainelAtividades({ ficha }: { ficha: Ficha }) {
  if (ficha.atividades.length === 0) {
    return (
      <Painel titulo="Histórico de atividades">
        <p className="px-4 py-4 text-[0.8125rem] leading-relaxed text-muted">
          Nada registrado ainda para esta empresa. Toda alteração relevante entra aqui com autor,
          data e o valor que mudou.
        </p>
      </Painel>
    );
  }

  return (
    <Painel titulo="Histórico de atividades">
      <ListaRevelavel
        ordenada
        porVez={POR_VEZ}
        substantivo="alterações"
        itens={ficha.atividades.map((atividade) => (
          <Atividade key={atividade.id} atividade={atividade} />
        ))}
        // O corte do servidor é outro, e aparece mesmo com a lista inteira
        // revelada: "mostrei as 30 mais recentes" não é "mostrei tudo".
        avisoDeCorte={
          ficha.atividadesCortadas ? (
            <>
              Esta é a janela das <span className="tabular-nums">{ficha.atividades.length}</span>{' '}
              alterações mais recentes. Há registros mais antigos na trilha de auditoria desta
              empresa.
            </>
          ) : undefined
        }
      />
    </Painel>
  );
}

/**
 * Os blocos da seção 6.3 que fase seguinte preenche.
 *
 * Declarados e **vazios de verdade**: nome do bloco, o que vai aparecer nele e
 * em que tarefa o trabalho está previsto. Nenhum número, nenhum gráfico de
 * exemplo e nenhuma linha de dado fabricado — a seção 14 proíbe dado inventado,
 * e um painel financeiro com valores de mentira é a pior forma de inventar.
 */
export function PainelSecoesFuturas({ ficha }: { ficha: Ficha }) {
  if (ficha.secoesFuturas.length === 0) return null;

  return (
    <section className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/40 p-4 sm:p-5">
      <h2 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">
        Ainda não nesta ficha
      </h2>
      <p className="mt-1 max-w-prose text-[0.8125rem] leading-relaxed text-muted">
        A seção 6.3 prevê estes blocos na ficha do cliente. Eles ainda não têm dado nenhum no
        sistema, então aparecem nomeados e vazios em vez de aparecerem preenchidos com exemplo.
      </p>
      <dl className="mt-3 grid gap-3 sm:grid-cols-2">
        {ficha.secoesFuturas.map((secao) => (
          <div key={secao.chave} className="rounded-md border border-line bg-surface px-3 py-2.5">
            <dt className="text-[0.8125rem] font-medium text-ink-soft">{secao.titulo}</dt>
            <dd className="mt-0.5 text-xs leading-relaxed text-muted">
              {secao.conteudo}
              <span className="mt-1 block text-muted/80">Previsto na {secao.tarefa}.</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
