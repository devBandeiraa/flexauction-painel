import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, UserRound } from 'lucide-react';
import { classesBotao } from '@/components/ui/Botao';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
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
import type { VisaoQuestionarioLead as VisaoQuestionario } from '@/lib/crm/questionario-lead';
import {
  KV_CHAVE,
  KV_LINHA,
  KV_LISTA,
  KV_VALOR,
  PAGINA_APOIO,
  SECAO,
  SECAO_CABECALHO,
  SECAO_TITULO,
  SELO,
  SELO_CLASSIFICACAO,
  SELO_NEUTRO,
  SELO_PONTO,
  TIPO,
  TRILHA_TITULO,
} from './estilo';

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
    // O "voltar" do canvas fica ao lado do título; aqui ele leva o rótulo
    // "Interessados" escrito, porque é o texto que a tela já tinha.
    <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
      <Link
        href={voltarPara}
        className={cn(classesBotao({ variante: 'neutro', tamanho: 'md' }), 'shrink-0')}
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Interessados
      </Link>

      <div className="min-w-0 flex-1 basis-[240px]">
        <h1 className={cn(TIPO.h1, '[overflow-wrap:anywhere]')}>{ficha.razaoSocial}</h1>
        <p className={PAGINA_APOIO}>
          <span className="tabular-nums">{formatarCnpj(ficha.cnpj) || ficha.cnpj}</span>
          {ficha.nomeFantasia ? <span> · {ficha.nomeFantasia}</span> : null}
        </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Etiqueta tom={tomDoStatus(ficha.status)} descricao={`Etapa do funil: ${etapaCrmRotulo(ficha.status)}`}>
          {rotuloInterno(ficha.status)}
        </Etiqueta>

        <span
          className={cn(
            SELO,
            ficha.classificacao ? SELO_CLASSIFICACAO[ficha.classificacao] : SELO_NEUTRO,
          )}
        >
          {ficha.classificacao ? <span className={SELO_PONTO} aria-hidden="true" /> : null}
          {classificacaoRotulo(ficha.classificacao)}
        </span>

        {ficha.pendenciasAbertas > 0 ? (
          <Etiqueta tom="alerta" descricao="Pedidos de complementação em aberto com a empresa">
            {ficha.pendenciasAbertas}{' '}
            {ficha.pendenciasAbertas === 1 ? 'pendência aberta' : 'pendências abertas'}
          </Etiqueta>
        ) : null}
      </div>

      <dl className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px] leading-4 text-fx-text-2">
        {ficha.protocolo ? (
          <div className="flex min-w-0 max-w-full items-baseline gap-1.5">
            <dt>Protocolo</dt>
            <dd className="truncate font-mono font-medium text-fx-text-1">{ficha.protocolo}</dd>
          </div>
        ) : null}
        <div className="flex items-baseline gap-1.5">
          <dt>Entrada</dt>
          <dd className="font-medium tabular-nums text-fx-text-1" title={dataHoraBR(ficha.criadoEm)}>
            {dataBR(ficha.criadoEm)}
          </dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt>Última mudança de etapa</dt>
          <dd className="font-medium tabular-nums text-fx-text-1" title={dataHoraBR(ficha.statusEm)}>
            {dataBR(ficha.statusEm)}
          </dd>
        </div>
        <div className="flex min-w-0 max-w-full items-baseline gap-1.5">
          <dt>Responsável</dt>
          <dd className="truncate font-medium text-fx-text-1">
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
                previsaoVencida(ficha, hoje)
                  ? 'font-semibold text-fx-warn-strong'
                  : 'font-medium text-fx-text-1',
              )}
            >
              {dataBR(ficha.previsaoFechamentoEm)}
              {previsaoVencida(ficha, hoje) ? ' · vencida' : null}
            </dd>
          </div>
        ) : null}
      </dl>
      </div>
    </div>
  );
}

/**
 * Painel de rótulo e valor. Base de toda a leitura da ficha.
 *
 * Seção do canvas (`.sec`), e não cartão: a página junta as seções de leitura
 * num cartão só e põe em cartão próprio a que fica sozinha na coluna lateral.
 */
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
    <section className={SECAO}>
      <div className={SECAO_CABECALHO}>
        <h2 className={SECAO_TITULO}>{titulo}</h2>
      </div>
      {children}
      {rodape ? <div className="border-t border-fx-border pt-3">{rodape}</div> : null}
    </section>
  );
}

/** Texto no lugar dos valores, quando a seção não tem o que mostrar. */
const SEM_DADOS = 'text-[13px] leading-[18px] text-fx-text-2';
/** Trecho de tom fraco dentro de um valor (que é 500 em text-1). */
const VALOR_FRACO = 'font-normal text-fx-text-2';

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
    return <p className={SEM_DADOS}>A empresa ainda não preencheu esta parte do cadastro.</p>;
  }
  return (
    <dl className={KV_LISTA}>
      {visiveis.map((linha) => (
        <div key={linha.rotulo} className={KV_LINHA}>
          <dt className={KV_CHAVE}>{linha.rotulo}</dt>
          <dd className={KV_VALOR}>{linha.valor}</dd>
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
                <span className={VALOR_FRACO}>Não consultada</span>
              ) : (
                <>
                  {situacaoCadastralRotulo(ficha.situacaoCadastral)}
                  {ficha.situacaoConsultadaEm ? (
                    <span className={VALOR_FRACO}> · em {dataBR(ficha.situacaoConsultadaEm)}</span>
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
          <p className="text-[12px] leading-[18px] text-fx-text-2">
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
        <p className={SEM_DADOS}>
          Nenhum contato por função informado. O cadastro pede o financeiro e o técnico no passo da
          empresa.
        </p>
      ) : (
        <ul className="divide-y divide-fx-border">
          {ficha.contatos.map((contato) => (
            <li key={contato.id} className="py-3 first:pt-0 last:pb-0">
              <p className={TIPO.overline}>
                {tipoContatoRotulo(contato.tipo)}
              </p>
              <p className="mt-1 text-[13px] font-semibold leading-[18px] text-fx-text-1 [overflow-wrap:anywhere]">
                {contato.nome}
                {contato.cargo ? <span className={VALOR_FRACO}> · {contato.cargo}</span> : null}
              </p>
              {contato.email || contato.telefone ? (
                <p className="mt-0.5 text-[12px] leading-4 text-fx-text-2 [overflow-wrap:anywhere]">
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
              <span className={VALOR_FRACO}>Ainda não registrado</span>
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
                    <li key={chave} className="min-w-0 text-[12px] leading-[18px]">
                      <span className={VALOR_FRACO}>{chave} = </span>
                      <span className="break-all font-mono text-fx-text-1">{valor}</span>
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
        <p className={SEM_DADOS}>
          Este cadastro nunca teve responsável. Enquanto estiver assim, ele aparece na fila em
          &ldquo;sem responsável&rdquo;.
        </p>
      </Painel>
    );
  }

  return (
    <Painel titulo="Histórico de responsáveis">
      <ul className="divide-y divide-fx-border">
        {ficha.historicoResponsaveis.map((linha) => {
          const aberta = linha.encerradaEm === null;
          return (
            <li key={linha.id} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <p className="flex min-w-0 items-center gap-2">
                  <UserRound className="h-3.5 w-3.5 shrink-0 text-fx-text-2" aria-hidden="true" />
                  {/* `title` porque o nome é truncado: sem ele, um nome de 90
                      caracteres fica para sempre cortado em reticências e não
                      há como saber de quem é. Medido no pior caso. */}
                  <span className={cn('truncate', TRILHA_TITULO)} title={linha.responsavelNome}>
                    {linha.responsavelNome}
                  </span>
                </p>
                {aberta ? (
                  <Etiqueta tom="informacao" className="shrink-0">
                    Atual
                  </Etiqueta>
                ) : null}
              </div>
              <p className={cn('mt-0.5 tabular-nums', TIPO.legenda)}>
                {dataBR(linha.atribuidaEm)}
                {aberta ? ' — hoje' : ` — ${dataBR(linha.encerradaEm!)}`}
              </p>
              {linha.motivo ? (
                <p className="mt-1 text-[13px] leading-[18px] text-fx-text-1 [overflow-wrap:anywhere]">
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
 * A contagem de respostas do questionário **saiu** daqui na tarefa 3.20: o
 * painel de questionário, logo abaixo, mostra as respostas em si. Repetir o
 * número acima de uma lista que o próprio leitor pode contar seria dizer menos
 * em dois lugares.
 */
export function PainelCadastro({ ficha }: { ficha: Ficha }) {
  const itens: Array<[string, string]> = [
    [
      'Documentos enviados',
      ficha.documentos === 0 ? 'Nenhum' : String(ficha.documentos),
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
      <dl className={KV_LISTA}>
        {itens.map(([rotulo, valor]) => (
          <div key={rotulo} className={KV_LINHA}>
            <dt className={KV_CHAVE}>{rotulo}</dt>
            <dd className={cn(KV_VALOR, 'tabular-nums')}>{valor}</dd>
          </div>
        ))}
      </dl>
    </Painel>
  );
}

/**
 * O questionário de dimensionamento, como a equipe comercial o lê (seção 6.2,
 * item 2; tarefa 3.20).
 *
 * Três decisões de leitura, todas vindas de para que esta seção serve — montar
 * proposta sobre o porte que a empresa declarou:
 *
 *  * **mesmo grid de rótulo e valor do resto da ficha.** O questionário é mais
 *    um bloco de leitura, e inventar cartão, acordeão ou coluna própria para
 *    ele faria o olho reaprender onde fica o valor a cada seção;
 *  * **"Não sei informar" em cinza.** É resposta legítima (seção 4.5) e fica,
 *    mas não é número em que a proposta se apoie. O tom mais fraco deixa o
 *    olho correr pelos valores reais sem reler os textos;
 *  * **o rodapé diz o que falta e o que vale.** Quantas obrigatórias estão em
 *    aberto, quais são, e a ressalva da seção 4.5 de que nada aqui é limite
 *    técnico. Comercial que dimensiona por este painel sem essa linha trataria
 *    estimativa como medição.
 */
export function PainelQuestionario({ visao }: { visao: VisaoQuestionario }) {
  const naoSei = visao.respostas.filter((r) => r.naoSei).length;
  const avulsas = visao.respostas.length - visao.respondidasDoCatalogo;

  if (visao.respostas.length === 0) {
    return (
      <Painel titulo="Questionário de dimensionamento">
        {/* Sem instrução de caminho: pedir complementação de **resposta** não
            tem tela no Painel (só a de documento, na análise documental), e
            mandar o operador a um caminho que não existe é pior que não dizer
            nada. Achado 2 da revisão da 3.20. */}
        <p className={SEM_DADOS}>
          A empresa ainda não respondeu nenhuma das {visao.totalDePerguntas} perguntas de
          dimensionamento. Sem elas não há porte declarado para apoiar uma proposta.
        </p>
      </Painel>
    );
  }

  return (
    <Painel
      titulo="Questionário de dimensionamento"
      rodape={
        <div className="space-y-1.5 text-[13px] leading-[18px]">
          {/* `respondidasDoCatalogo`, e não `respostas.length`: a lista também
              carrega resposta de pergunta aposentada, e somá-la ao
              denominador do catálogo dava "16 de 14". Essas saem contadas à
              parte, na frase seguinte. */}
          <p className="text-fx-text-1">
            <span className="tabular-nums">
              {visao.respondidasDoCatalogo} de {visao.totalDePerguntas}
            </span>{' '}
            perguntas respondidas
            {naoSei > 0 ? (
              <>
                , <span className="tabular-nums">{naoSei}</span> como &ldquo;não sei
                informar&rdquo;
              </>
            ) : null}
            {visao.ultimaAlteracaoEm
              ? ` · última alteração em ${dataHoraBR(visao.ultimaAlteracaoEm)}`
              : null}
          </p>
          {avulsas > 0 ? (
            <p className="text-fx-text-1">
              Mais <span className="tabular-nums">{avulsas}</span>{' '}
              {avulsas === 1 ? 'resposta' : 'respostas'} de pergunta que saiu do catálogo, acima.
            </p>
          ) : null}
          {visao.completo ? null : (
            <p className="text-fx-text-1">
              <span className="font-semibold text-fx-warn-strong">Em aberto:</span>{' '}
              {visao.faltandoObrigatorias.join(', ')}.
            </p>
          )}
          <p className="text-fx-text-2">
            Os números são estimativa da própria empresa, não medição validada, e nenhum deles é
            limite técnico do sistema de leilões.
          </p>
        </div>
      }
    >
      <dl className={KV_LISTA}>
        {visao.respostas.map((resposta) => (
          // Rótulo de 12rem aqui, e não os 160 px do resto da ficha: o rótulo
          // é a pergunta inteira, e em 160 px quase toda pergunta quebrava em
          // três linhas.
          <div key={resposta.chave} className={cn(KV_LINHA, 'sm:grid-cols-[12rem_minmax(0,1fr)]')}>
            <dt className={cn(KV_CHAVE, 'flex min-w-0 flex-wrap items-center gap-1.5')}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{resposta.rotulo}</span>
              {resposta.foraDoCatalogo ? (
                <Etiqueta tom="neutro">Pergunta fora do catálogo</Etiqueta>
              ) : null}
            </dt>
            {/* `whitespace-pre-line`: "necessidades especiais" aceita 1500
                caracteres com parágrafos, e sem isto as quebras que a empresa
                escreveu virariam um bloco corrido. */}
            {/* `tabular-nums` na coluna inteira: onze das catorze respostas
                são número ou faixa numérica, e com algarismos proporcionais
                "100.000.000" e "42.000" não alinham na vertical. Em texto a
                propriedade não muda nada. */}
            <dd
              className={cn(
                'min-w-0 whitespace-pre-line tabular-nums [overflow-wrap:anywhere]',
                resposta.naoSei ? VALOR_FRACO : 'font-medium text-fx-text-1',
              )}
            >
              {resposta.resumo}
              {/* Resposta corrigida é dito, e em tom fraco: para quem
                  dimensiona, número que a empresa voltou e mudou vale uma
                  pergunta na próxima conversa. A data cheia fica no `title`
                  para a linha não virar duas. */}
              {resposta.corrigida ? (
                <span
                  className="ml-2 whitespace-nowrap text-[12px] font-normal text-fx-text-2"
                  title={`Respondida em ${dataHoraBR(resposta.respondidoEm)}, corrigida em ${dataHoraBR(resposta.atualizadoEm)}`}
                >
                  corrigida em {dataBR(resposta.atualizadoEm)}
                </span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
    </Painel>
  );
}
