import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, UserRound } from 'lucide-react';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { Aviso } from '@/components/ui/Aviso';
import { cn } from '@/lib/utils';
import { dataBR, dataHoraBR } from '@/lib/dominio/formato';
import { formatarCep, formatarCnpj, formatarTelefone } from '@/lib/dominio/documentos-br';
import { canalOrigemRotulo, classificacaoRotulo } from '@/lib/dominio/crm';
import {
  eFechado,
  etapaCrmRotulo,
  rotuloInterno,
  rotuloPublico,
  type StatusLead,
} from '@/lib/dominio/lead-status';
import {
  enderecoEmLinha,
  portaDeEntradaRotulo,
  situacaoCadastralRotulo,
  tipoContatoRotulo,
  type FichaInteressado as Ficha,
} from '@/lib/crm/ficha-interessado';

/** Mesmo mapa de tom da fila: uma linha não pode mudar de cor ao ser aberta. */
function tomDoStatus(status: StatusLead): TomEtiqueta {
  if (status === 'GANHO') return 'sucesso';
  if (status === 'PERDIDO') return 'erro';
  if (status === 'AGUARDANDO_DOCUMENTOS') return 'alerta';
  if (status === 'RASCUNHO' || status === 'ARQUIVADO') return 'neutro';
  return 'informacao';
}

/** Previsão que já passou, e ainda importa: etapa fechada não é cobrada. */
function previsaoVencida(ficha: Ficha, hoje: string): boolean {
  return (
    ficha.previsaoFechamentoEm !== null &&
    ficha.previsaoFechamentoEm < hoje &&
    !eFechado(ficha.status)
  );
}

const PONTO_CLASSIFICACAO: Record<string, string> = {
  QUENTE: 'bg-danger',
  MORNO: 'bg-warning',
  FRIO: 'bg-info',
};

/**
 * Cabeçalho da ficha: quem é, em que pé está, e a volta para a fila.
 *
 * O link de volta carrega o filtro da fila (ele vem na URL da ficha), porque
 * voltar para uma lista sem o recorte que estava aplicado é perder o trabalho
 * de ter filtrado.
 */
export function CabecalhoFicha({
  ficha,
  voltarPara,
  hoje,
}: {
  ficha: Ficha;
  voltarPara: string;
  /** Hoje no fuso da operação, do servidor: é o que decide se a previsão venceu. */
  hoje: string;
}) {
  return (
    <div className="space-y-3">
      <Link
        href={voltarPara}
        className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Interessados
      </Link>

      <div className="space-y-2">
        <h1 className="font-display text-xl font-semibold leading-tight tracking-[-0.02em] text-navy sm:text-2xl">
          {ficha.razaoSocial}
        </h1>
        <p className="text-sm text-muted">
          <span className="tabular-nums">{formatarCnpj(ficha.cnpj) || ficha.cnpj}</span>
          {ficha.nomeFantasia ? <span> · {ficha.nomeFantasia}</span> : null}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Etiqueta tom={tomDoStatus(ficha.status)} descricao={`Etapa do funil: ${etapaCrmRotulo(ficha.status)}`}>
          {rotuloInterno(ficha.status)}
        </Etiqueta>

        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[0.8125rem] text-ink-soft">
          {ficha.classificacao ? (
            <span
              className={cn('h-2 w-2 shrink-0 rounded-full', PONTO_CLASSIFICACAO[ficha.classificacao])}
              aria-hidden="true"
            />
          ) : null}
          {classificacaoRotulo(ficha.classificacao)}
        </span>

        {ficha.pendenciasAbertas > 0 ? (
          <Etiqueta tom="alerta" descricao="Pedidos de complementação em aberto com a empresa">
            {ficha.pendenciasAbertas}{' '}
            {ficha.pendenciasAbertas === 1 ? 'pendência aberta' : 'pendências abertas'}
          </Etiqueta>
        ) : null}
      </div>

      <dl className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted">
        {ficha.protocolo ? (
          <div className="flex min-w-0 max-w-full items-baseline gap-1.5">
            <dt>Protocolo</dt>
            <dd className="truncate font-mono text-ink-soft">{ficha.protocolo}</dd>
          </div>
        ) : null}
        <div className="flex items-baseline gap-1.5">
          <dt>Entrada</dt>
          <dd className="tabular-nums text-ink-soft" title={dataHoraBR(ficha.criadoEm)}>
            {dataBR(ficha.criadoEm)}
          </dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt>Última mudança de etapa</dt>
          <dd className="tabular-nums text-ink-soft" title={dataHoraBR(ficha.statusEm)}>
            {dataBR(ficha.statusEm)}
          </dd>
        </div>
        <div className="flex min-w-0 max-w-full items-baseline gap-1.5">
          <dt>Responsável</dt>
          <dd className="truncate text-ink-soft">
            {ficha.responsavel?.responsavelNome ?? 'Sem responsável'}
          </dd>
        </div>
        {/* Só aparece quando existe: "Previsão —" em todo cadastro sem data
            seria uma coluna de travessões na faixa que deveria dar o relance. */}
        {ficha.previsaoFechamentoEm ? (
          <div className="flex items-baseline gap-1.5">
            <dt>Previsão</dt>
            <dd
              className={cn(
                'tabular-nums',
                // Vencida só conta em etapa aberta: em ganho, perdido ou
                // arquivado a data ficou para trás porque o negócio acabou, e
                // marcá-la mandaria cobrar o que já foi decidido.
                previsaoVencida(ficha, hoje) ? 'font-medium text-warning' : 'text-ink-soft',
              )}
            >
              {dataBR(ficha.previsaoFechamentoEm)}
              {previsaoVencida(ficha, hoje) ? ' · vencida' : null}
            </dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

/** Painel de rótulo e valor. Base de toda a leitura da ficha. */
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
 * Rótulo à esquerda em coluna fixa no desktop e empilhado no celular: em 320 px
 * duas colunas deixam 9rem para "Inscrição municipal" e 5rem para o número, e
 * nenhum dos dois cabe. `break-words` no valor porque e-mail e site longos não
 * têm espaço onde quebrar.
 */
function Linhas({ linhas }: { linhas: readonly Linha[] }) {
  const visiveis = linhas.filter((l) => l.valor !== null && l.valor !== undefined && l.valor !== '');
  if (visiveis.length === 0) {
    return (
      <p className="px-4 py-4 text-[0.8125rem] text-muted">
        A empresa ainda não preencheu esta parte do cadastro.
      </p>
    );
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

export function PainelEmpresa({ ficha }: { ficha: Ficha }) {
  const endereco = enderecoEmLinha(ficha);
  return (
    <Painel titulo="Empresa">
      <Linhas
        linhas={[
          { rotulo: 'Razão social', valor: ficha.razaoSocial },
          { rotulo: 'Nome fantasia', valor: ficha.nomeFantasia },
          {
            rotulo: 'CNPJ',
            valor: <span className="tabular-nums">{formatarCnpj(ficha.cnpj) || ficha.cnpj}</span>,
          },
          {
            rotulo: 'Situação cadastral',
            valor:
              ficha.situacaoCadastral === 'NAO_CONSULTADA' ? (
                // Diz a verdade do estado em vez de inventar "Ativa": a consulta
                // externa depende de fornecedor que ainda não foi contratado.
                <span className="text-muted">Não consultada</span>
              ) : (
                <>
                  {situacaoCadastralRotulo(ficha.situacaoCadastral)}
                  {ficha.situacaoConsultadaEm ? (
                    <span className="text-muted"> · em {dataBR(ficha.situacaoConsultadaEm)}</span>
                  ) : null}
                </>
              ),
          },
          { rotulo: 'Inscrição estadual', valor: ficha.inscricaoEstadual },
          { rotulo: 'Inscrição municipal', valor: ficha.inscricaoMunicipal },
          { rotulo: 'Endereço', valor: endereco },
          { rotulo: 'CEP', valor: ficha.cep ? formatarCep(ficha.cep) : null },
          { rotulo: 'Site', valor: ficha.site },
          { rotulo: 'E-mail geral', valor: ficha.emailGeral },
          { rotulo: 'Telefone geral', valor: formatarTelefone(ficha.telefoneGeral) || null },
        ]}
      />
    </Painel>
  );
}

export function PainelRepresentante({ ficha }: { ficha: Ficha }) {
  return (
    <Painel
      titulo="Representante legal"
      rodape={
        ficha.representanteCpfMascarado ? (
          <p className="text-xs leading-relaxed text-muted">
            O CPF aparece mascarado para todos os perfis. A leitura do número inteiro depende da
            permissão de dado sensível, que entra na ficha do cliente.
          </p>
        ) : undefined
      }
    >
      <Linhas
        linhas={[
          { rotulo: 'Nome', valor: ficha.representanteNome },
          {
            rotulo: 'CPF',
            valor: ficha.representanteCpfMascarado ? (
              <span className="tabular-nums">{ficha.representanteCpfMascarado}</span>
            ) : null,
          },
          { rotulo: 'Cargo', valor: ficha.representanteCargo },
          { rotulo: 'Poderes', valor: ficha.representantePoderes },
          {
            rotulo: 'Conta na Central',
            valor: ficha.representanteConta
              ? `${ficha.representanteConta.nome} · ${ficha.representanteConta.email}`
              : null,
          },
        ]}
      />
    </Painel>
  );
}

export function PainelContatos({ ficha }: { ficha: Ficha }) {
  return (
    <Painel titulo="Contatos por função">
      {ficha.contatos.length === 0 ? (
        <p className="px-4 py-4 text-[0.8125rem] text-muted">
          Nenhum contato por função informado. O cadastro pede o financeiro e o técnico no passo da
          empresa.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {ficha.contatos.map((contato) => (
            <li key={contato.id} className="px-4 py-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">
                {tipoContatoRotulo(contato.tipo)}
              </p>
              <p className="mt-0.5 break-words text-[0.9375rem] text-ink">
                {contato.nome}
                {contato.cargo ? <span className="text-muted"> · {contato.cargo}</span> : null}
              </p>
              {contato.email || contato.telefone ? (
                <p className="mt-0.5 break-words text-[0.8125rem] text-ink-soft">
                  {[contato.email, formatarTelefone(contato.telefone) || null]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Painel>
  );
}

export function PainelOrigemRegistrada({ ficha }: { ficha: Ficha }) {
  const origem = ficha.origem;
  const utms = origem
    ? [
        ['utm_source', origem.utmSource],
        ['utm_medium', origem.utmMedium],
        ['utm_campaign', origem.utmCampaign],
        ['utm_term', origem.utmTerm],
        ['utm_content', origem.utmContent],
      ].filter(([, valor]) => Boolean(valor))
    : [];

  return (
    <Painel titulo="Origem registrada">
      <Linhas
        linhas={[
          { rotulo: 'Porta de entrada', valor: portaDeEntradaRotulo(ficha.portaDeEntrada) },
          {
            rotulo: 'Canal de aquisição',
            valor: origem ? (
              canalOrigemRotulo(origem.canal)
            ) : (
              <span className="text-muted">Ainda não registrado</span>
            ),
          },
          { rotulo: 'Campanha', valor: origem?.campanha },
          { rotulo: 'Indicado por', valor: origem?.indicadoPor },
          { rotulo: 'Observação', valor: origem?.observacao },
          {
            rotulo: 'Parâmetros UTM',
            // Um par por linha, e não os cinco numa frase separada por `·`.
            // Medido no pior caso: com cinco UTM de 200 caracteres, a frase
            // única vira uma parede de letras sem onde a vista descansar, e o
            // separador fica órfão no fim da linha. `break-all` porque valor de
            // UTM não tem espaço onde quebrar.
            valor:
              utms.length > 0 ? (
                <ul className="space-y-1">
                  {utms.map(([chave, valor]) => (
                    <li key={chave} className="min-w-0 text-[0.8125rem] leading-relaxed">
                      <span className="text-muted">{chave} = </span>
                      <span className="break-all font-mono text-ink-soft">{valor}</span>
                    </li>
                  ))}
                </ul>
              ) : null,
          },
        ]}
      />
    </Painel>
  );
}

/**
 * Períodos de responsabilidade, do mais recente para o mais antigo.
 *
 * Lista e não linha do tempo desenhada: o que a equipe pergunta é "quem
 * respondia quando isto parou", e a resposta é uma data e um nome. Barra
 * vertical com bolinhas custaria 24px de cada linha para dizer a mesma coisa.
 */
export function PainelHistoricoResponsaveis({ ficha }: { ficha: Ficha }) {
  if (ficha.historicoResponsaveis.length === 0) {
    return (
      <Painel titulo="Histórico de responsáveis">
        <p className="px-4 py-4 text-[0.8125rem] text-muted">
          Este cadastro nunca teve responsável. Enquanto estiver assim, ele aparece na fila em
          &ldquo;sem responsável&rdquo;.
        </p>
      </Painel>
    );
  }

  return (
    <Painel titulo="Histórico de responsáveis">
      <ul className="divide-y divide-line">
        {ficha.historicoResponsaveis.map((linha) => {
          const aberta = linha.encerradaEm === null;
          return (
            <li key={linha.id} className="px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <p className="flex min-w-0 items-center gap-2">
                  <UserRound className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                  {/* `title` porque o nome é truncado: sem ele, um nome de 90
                      caracteres fica para sempre cortado em reticências e não
                      há como saber de quem é. Medido no pior caso. */}
                  <span className="truncate text-[0.9375rem] text-ink" title={linha.responsavelNome}>
                    {linha.responsavelNome}
                  </span>
                </p>
                {aberta ? (
                  <Etiqueta tom="informacao" className="shrink-0">
                    Atual
                  </Etiqueta>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs tabular-nums text-muted">
                {dataBR(linha.atribuidaEm)}
                {aberta ? ' — hoje' : ` — ${dataBR(linha.encerradaEm!)}`}
              </p>
              {linha.motivo ? (
                <p className="mt-1 break-words text-[0.8125rem] leading-relaxed text-ink-soft">
                  {linha.motivo}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Painel>
  );
}

/**
 * O que a empresa já mandou, em número.
 *
 * Número e não lista, de propósito: abrir documento e ler o questionário são as
 * tarefas 3.6 e 3.20. Mostrar "4 documentos" sem link é honesto; desenhar uma
 * lista que não abre nada seria caminho inventado.
 */
export function PainelCadastro({ ficha }: { ficha: Ficha }) {
  const itens: Array<[string, string]> = [
    [
      'Documentos enviados',
      ficha.documentos === 0 ? 'Nenhum' : String(ficha.documentos),
    ],
    [
      'Respostas do questionário',
      ficha.respostasQuestionario === 0 ? 'Nenhuma' : String(ficha.respostasQuestionario),
    ],
    [
      'Pedidos de complementação',
      ficha.pendenciasTotal === 0
        ? 'Nenhum'
        : `${ficha.pendenciasTotal} no total, ${ficha.pendenciasAbertas} em aberto`,
    ],
    ['O que o interessado vê hoje', rotuloPublico(ficha.status)],
  ];

  return (
    <Painel titulo="Cadastro">
      <dl className="divide-y divide-line">
        {itens.map(([rotulo, valor]) => (
          <div
            key={rotulo}
            className="grid gap-0.5 px-4 py-2.5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-4"
          >
            <dt className="text-[0.8125rem] text-muted">{rotulo}</dt>
            <dd className="min-w-0 break-words text-[0.9375rem] tabular-nums text-ink">{valor}</dd>
          </div>
        ))}
      </dl>
    </Painel>
  );
}

/** O que esta tela ainda não faz. Mesmo padrão da entrada do Painel. */
export function AvisoDoQueFalta() {
  return (
    <Aviso tom="informacao" titulo="O que ainda não existe nesta ficha">
      Ler as respostas do questionário e montar proposta são as tarefas seguintes da fase. Os
      documentos já podem ser conferidos, na seção <a href="#documentos">Documentos</a>. Nada aqui
      mostra dado de exemplo.
    </Aviso>
  );
}
