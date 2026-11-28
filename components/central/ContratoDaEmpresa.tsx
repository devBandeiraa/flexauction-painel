'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormState, useFormStatus } from 'react-dom';
import { ArrowLeft, Download, ExternalLink, ShieldCheck } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao, classesBotao } from '@/components/ui/Botao';
import { Caixa } from '@/components/ui/Caixa';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import {
  CAMPO_ACEITE_CONTRATO,
  ESTADO_ACEITE_CONTRATO_INICIAL,
  VALOR_CONFIRMACAO,
  type EstadoAceiteContrato,
} from '@/lib/central/contratos-tipos';
import type { EvidenciaAceite, FichaContratoCentral } from '@/lib/central/contratos';
import type { StatusContrato } from '@/lib/dominio/contrato';
// Periodicidade e índice de reajuste são o mesmo vocabulário da proposta — o
// contrato herda as condições dela, e um segundo mapa de rótulos divergiria do
// primeiro no próximo ajuste.
import {
  ROTULO_INDICE_REAJUSTE,
  ROTULO_PERIODICIDADE,
  eIndiceReajuste,
  ePeriodicidadePagamento,
} from '@/lib/dominio/proposta';

export type ContratoDaEmpresaProps = {
  ficha: FichaContratoCentral;
  /** A frase que a pessoa confirma. Vem do servidor: é a que fica gravada. */
  declaracao: string;
  /**
   * O que a formalização em uso é, nas palavras do nível configurado (tarefa
   * 4.12). Vem do servidor porque é configuração, e não constante de tela: se
   * algum dia a formalização passar por provedor de assinatura, a frase muda
   * sozinha e a tela para de afirmar o que não acontece mais.
   */
  avisoFormalizacao: string;
  /** Rota que entrega o instrumento e o comprovante. */
  rotaArquivo: string;
  acaoAceitar: (
    anterior: EstadoAceiteContrato,
    dados: FormData,
  ) => Promise<EstadoAceiteContrato>;
  tokenCsrf: string;
};

const TOM_STATUS: Record<StatusContrato, TomEtiqueta> = {
  RASCUNHO: 'neutro',
  ENVIADO: 'informacao',
  AGUARDANDO_ACEITE: 'alerta',
  ATIVO: 'sucesso',
  EXPIRADO: 'neutro',
  RESCINDIDO: 'erro',
};

/** Bloco da tela: título, apoio e conteúdo — o mesmo de "Minha empresa". */
function Secao({
  titulo,
  apoio,
  children,
}: {
  titulo: string;
  apoio?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-t border-line pt-7">
      <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-navy">
        {titulo}
      </h2>
      {apoio ? (
        <p className="mt-1.5 max-w-[56ch] text-sm leading-relaxed text-muted">{apoio}</p>
      ) : null}
      <div className="mt-5">{children}</div>
    </section>
  );
}

/** Par rótulo/valor das condições. Valor ausente não vira linha vazia. */
function Linha({ rotulo, valor }: { rotulo: string; valor: string | null }) {
  if (valor === null) return null;
  return (
    <div className="py-2.5 first:pt-0">
      <dt className="text-xs font-medium uppercase tracking-[0.04em] text-muted">{rotulo}</dt>
      <dd className="mt-1 text-[0.9375rem] leading-relaxed text-ink">{valor}</dd>
    </div>
  );
}

/**
 * Rótulo da periodicidade e do índice, tolerantes a valor fora do catálogo.
 *
 * As duas colunas têm restrição de valor no banco, então um valor desconhecido
 * só apareceria com migração futura ampliando a lista — e aí a tela mostra o
 * que leu em vez de um espaço em branco.
 */
function rotuloPeriodicidade(valor: string): string {
  return ePeriodicidadePagamento(valor) ? ROTULO_PERIODICIDADE[valor] : valor;
}

function rotuloReajuste(valor: string): string {
  return eIndiceReajuste(valor) ? ROTULO_INDICE_REAJUSTE[valor] : valor;
}

function meses(valor: number | null): string | null {
  if (valor === null) return null;
  return valor === 1 ? '1 mês' : `${valor} meses`;
}

function BotaoAceitar() {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" tamanho="lg" carregando={pending}>
      Aceitar este contrato
    </Botao>
  );
}

/** A evidência gravada, em texto. É o que a empresa pode conferir depois. */
function Evidencia({ aceite }: { aceite: EvidenciaAceite }) {
  return (
    <dl className="divide-y divide-line">
      <Linha rotulo="Aceito por" valor={`${aceite.usuarioNome} (${aceite.usuarioEmail})`} />
      <Linha rotulo="Data e hora" valor={aceite.aceitoEm} />
      <Linha rotulo="Origem" valor={aceite.origemRotulo} />
      <Linha rotulo="Registrado por" valor={aceite.registradoPorNome} />
      <Linha rotulo="Endereço IP" valor={aceite.ip} />
      <Linha rotulo="O que foi confirmado" valor={aceite.declaracao} />
      <Linha rotulo="Impressão digital do documento aceito" valor={aceite.documentoSha256} />
    </dl>
  );
}

/**
 * Um contrato da empresa: ler, baixar e aceitar (seção 5.4; tarefa 4.10).
 *
 * A ordem da tela é a ordem do que a pessoa precisa: em que pé está o
 * instrumento, como lê-lo por inteiro, o que ele diz em resumo, e só então o
 * ato. O aceite vem depois da leitura de propósito — pôr a caixa de confirmação
 * acima do documento convidaria a confirmar sem abrir.
 *
 * O resumo das condições não substitui o instrumento, e a tela diz isso: os
 * valores e os itens estão no documento, que é a cópia imutável do que foi
 * apresentado (ver `lib/central/contratos.ts`).
 */
export function ContratoDaEmpresa({
  ficha,
  declaracao,
  avisoFormalizacao,
  rotaArquivo,
  acaoAceitar,
  tokenCsrf,
}: ContratoDaEmpresaProps) {
  const [estado, aceitar] = useFormState(acaoAceitar, ESTADO_ACEITE_CONTRATO_INICIAL);
  const router = useRouter();
  const { contrato, condicoes } = ficha;

  // Aceite gravado: a página inteira muda de estado (o contrato fica ativo, a
  // evidência aparece, o formulário sai), e só o servidor sabe disso. Sem o
  // refresh, a pessoa veria o aviso de êxito acima de um formulário que ainda
  // pede o aceite que ela acabou de dar.
  React.useEffect(() => {
    if (estado.aceito) router.refresh();
  }, [estado.aceito, estado.tentativa, router]);

  const arquivo = (acao: 'abrir' | 'baixar', tipo?: 'comprovante') => {
    const parametros = new URLSearchParams({ contrato: contrato.id, acao });
    if (tipo) parametros.set('tipo', tipo);
    return `${rotaArquivo}?${parametros.toString()}`;
  };

  const aguardaAceite = contrato.aguardaAceite;
  /** O aditivo apresentado que espera aceite. Muda o que a tela afirma. */
  const aditivo = ficha.aditivoPendente;
  /** Há caixa de confirmação nesta tela? Decide o aceite e o aviso ao pé. */
  const mostraFormulario = !ficha.aceite && aguardaAceite && ficha.podeAceitar;
  const campoConfirmacao = estado.campos?.[CAMPO_ACEITE_CONTRATO.confirmacao] ?? null;

  return (
    <div className="space-y-7">
      <div>
        <Link
          href="/central/contratos"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-soft transition-colors hover:text-coral-text"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Todos os contratos
        </Link>

        <div className="mt-4 flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
          <div className="min-w-0">
            <h1 className="font-display text-xl font-semibold tracking-[-0.015em] text-navy">
              <span className="font-mono text-base tabular-nums text-ink-soft">
                {contrato.codigo}
              </span>
              <span className="mt-1 block break-words">{contrato.titulo}</span>
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              {contrato.versaoNumero === null
                ? 'Sem versão apresentada.'
                : `Versão ${contrato.versaoNumero}${
                    contrato.versaoTipoRotulo ? ` · ${contrato.versaoTipoRotulo}` : ''
                  } · ${contrato.statusRotulo} desde ${contrato.statusEm}`}
            </p>
          </div>
          <Etiqueta tom={TOM_STATUS[contrato.status]}>{contrato.statusRotulo}</Etiqueta>
        </div>
      </div>

      {estado.aceito ? (
        <Aviso tom="sucesso" urgente titulo="Aceite registrado">
          <p>{estado.observacao}</p>
        </Aviso>
      ) : null}

      {estado.erro ? (
        <Aviso tom="erro" urgente titulo="Não foi possível registrar o aceite">
          <p>{estado.erro}</p>
        </Aviso>
      ) : null}

      {aditivo && !estado.aceito ? (
        <Aviso
          tom="alerta"
          titulo={`${aditivo.tipoRotulo} apresentado, aguardando o aceite da sua empresa`}
        >
          <p>
            A versão {aditivo.numero} do contrato foi apresentada
            {aditivo.enviadaEm ? ` em ${aditivo.enviadaEm}` : ''} e espera o aceite do
            representante legal. O contrato continua em vigor pelas condições da versão{' '}
            {ficha.versaoVigenteNumero ?? 'anterior'}: as novas só passam a valer com o aceite.
          </p>
          {aditivo.alteracaoResumo ? (
            <p className="mt-2 break-words">
              <span className="font-semibold">O que muda:</span> {aditivo.alteracaoResumo}
            </p>
          ) : null}
        </Aviso>
      ) : null}

      <Secao
        titulo="O instrumento"
        apoio="O documento abaixo é a cópia guardada do contrato apresentado à sua empresa — o texto integral, com os itens e os valores acordados."
      >
        {contrato.documentoDisponivel ? (
          <div className="flex flex-wrap gap-3">
            <a
              href={arquivo('abrir')}
              target="_blank"
              rel="noreferrer"
              className={classesBotao({ variante: 'primario', tamanho: 'lg' })}
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Ler o contrato
            </a>
            <a
              href={arquivo('baixar')}
              className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Baixar cópia
            </a>
            {ficha.aceite ? (
              <a
                href={arquivo('baixar', 'comprovante')}
                className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                Baixar comprovante do aceite
              </a>
            ) : null}
          </div>
        ) : (
          <p className="max-w-[58ch] text-sm leading-relaxed text-ink-soft">
            O documento desta versão ainda não está guardado: ele é gerado quando a Flex apresenta
            o contrato à sua empresa. Até lá, não há o que ler nem o que aceitar.
          </p>
        )}
      </Secao>

      {condicoes ? (
        <Secao
          // Com aditivo pendente, estas condições são as **propostas**: dizer
          // "condições desta versão" sem mais nada deixaria a empresa ler como
          // vigente o que ela ainda não aceitou (tarefa 4.11).
          titulo={aditivo ? `Condições propostas no ${aditivo.tipoRotulo.toLowerCase()}` : 'Condições desta versão'}
          apoio={
            aditivo
              ? 'Elas passam a valer quando a sua empresa aceitar. Até o aceite, o que vale é o quadro seguinte.'
              : 'Resumo do que o instrumento define. Os itens e os valores estão no documento.'
          }
        >
          <dl className="divide-y divide-line">
            <Linha rotulo="Prazo" valor={meses(condicoes.prazoMeses)} />
            <Linha rotulo="Fidelidade" valor={meses(condicoes.fidelidadeMeses)} />
            <Linha
              rotulo="Periodicidade do pagamento"
              valor={rotuloPeriodicidade(condicoes.pagamentoPeriodicidade)}
            />
            <Linha
              rotulo="Dia de vencimento"
              valor={
                condicoes.pagamentoDiaVencimento === null
                  ? null
                  : `Dia ${condicoes.pagamentoDiaVencimento}`
              }
            />
            <Linha rotulo="Condições de pagamento" valor={condicoes.pagamentoCondicoes} />
            <Linha
              rotulo="Reajuste"
              valor={
                condicoes.reajusteIndice === 'NENHUM'
                  ? 'Sem reajuste previsto'
                  : `${rotuloReajuste(condicoes.reajusteIndice)}${
                      condicoes.reajustePeriodicidadeMeses === null
                        ? ''
                        : `, a cada ${meses(condicoes.reajustePeriodicidadeMeses)}`
                    }`
              }
            />
            <Linha rotulo="Observação sobre o reajuste" valor={condicoes.reajusteObservacao} />
            <Linha rotulo="Vigência" valor={
              contrato.vigenciaInicio === null
                ? null
                : `De ${contrato.vigenciaInicio}${
                    contrato.vigenciaFim === null ? ' por prazo indeterminado' : ` a ${contrato.vigenciaFim}`
                  }`
            } />
            <Linha rotulo="Escopo" valor={condicoes.escopo} />
            <Linha rotulo="Observações" valor={condicoes.observacoes} />
          </dl>
        </Secao>
      ) : null}

      {aditivo && ficha.condicoesVigentes ? (
        <Secao
          titulo={`Condições em vigor (versão ${ficha.versaoVigenteNumero})`}
          apoio="É o que vale hoje, e continua valendo enquanto a versão nova não for aceita."
        >
          <dl className="divide-y divide-line">
            <Linha rotulo="Prazo" valor={meses(ficha.condicoesVigentes.prazoMeses)} />
            <Linha rotulo="Fidelidade" valor={meses(ficha.condicoesVigentes.fidelidadeMeses)} />
            <Linha
              rotulo="Periodicidade do pagamento"
              valor={rotuloPeriodicidade(ficha.condicoesVigentes.pagamentoPeriodicidade)}
            />
            <Linha
              rotulo="Dia de vencimento"
              valor={
                ficha.condicoesVigentes.pagamentoDiaVencimento === null
                  ? null
                  : `Dia ${ficha.condicoesVigentes.pagamentoDiaVencimento}`
              }
            />
            <Linha
              rotulo="Condições de pagamento"
              valor={ficha.condicoesVigentes.pagamentoCondicoes}
            />
            <Linha
              rotulo="Reajuste"
              valor={
                ficha.condicoesVigentes.reajusteIndice === 'NENHUM'
                  ? 'Sem reajuste previsto'
                  : rotuloReajuste(ficha.condicoesVigentes.reajusteIndice)
              }
            />
            <Linha rotulo="Escopo" valor={ficha.condicoesVigentes.escopo} />
          </dl>
        </Secao>
      ) : null}

      <Secao
        titulo={ficha.aceite ? 'Evidência do aceite' : 'Aceite'}
        apoio={
          ficha.aceite
            ? 'O que ficou registrado no momento da confirmação. Este registro não se altera.'
            : undefined
        }
      >
        {ficha.aceite ? (
          <Evidencia aceite={ficha.aceite} />
        ) : mostraFormulario ? (
          <form action={aceitar} className="max-w-[62ch] space-y-5">
            <input type="hidden" name="_csrf" value={tokenCsrf} />
            <input
              type="hidden"
              name={CAMPO_ACEITE_CONTRATO.contrato}
              value={contrato.id}
            />
            {/* A versão que esta página mostrou. O servidor recusa o aceite se
                ela não for mais a atual: o aceite vale para o documento que a
                pessoa leu, não para o que estiver no lugar dele na hora do
                clique. */}
            {ficha.versaoAtualId ? (
              <input
                type="hidden"
                name={CAMPO_ACEITE_CONTRATO.versao}
                value={ficha.versaoAtualId}
              />
            ) : null}

            <p className="text-sm leading-relaxed text-ink-soft">
              Leia o contrato por inteiro antes de confirmar. O aceite é registrado com o seu nome,
              o seu e-mail, a data e a hora, o seu endereço IP e a impressão digital do documento —
              e não pode ser desfeito nesta tela.
            </p>

            <Caixa
              id="confirmacao-aceite"
              name={CAMPO_ACEITE_CONTRATO.confirmacao}
              value={VALOR_CONFIRMACAO}
              erro={campoConfirmacao}
            >
              {declaracao}
            </Caixa>

            <BotaoAceitar />
          </form>
        ) : aguardaAceite ? (
          <Aviso tom="informacao" titulo="Quem aceita é o representante legal">
            <p>
              Este contrato aguarda o aceite da empresa, e esse ato é do representante legal. Você
              pode ler o instrumento e baixar a cópia. Quem administra a conta da sua empresa na
              Central pode indicar quem assina.
            </p>
          </Aviso>
        ) : (
          <p className="max-w-[58ch] text-sm leading-relaxed text-ink-soft">
            Não há aceite a registrar nesta versão.{' '}
            {contrato.status === 'ENVIADO'
              ? 'Ela foi apresentada como instrumento que já vale.'
              : `O contrato está ${contrato.statusRotulo.toLowerCase()}.`}
          </p>
        )}

        {/* O aviso aparece **uma vez**: quando há formulário, ele já está
            dentro da declaração que a pessoa confirma — e é ali que ele importa,
            porque é o texto que fica gravado na evidência. Repeti-lo abaixo do
            botão dizia a mesma frase duas vezes na mesma tela. */}
        {mostraFormulario ? null : (
          <p className="mt-5 max-w-[58ch] text-xs leading-relaxed text-muted">
            {avisoFormalizacao}
          </p>
        )}
      </Secao>

      {ficha.versoes.length > 1 ? (
        <Secao
          titulo="Versões deste contrato"
          apoio="O instrumento original e os aditivos, do mais recente ao primeiro."
        >
          <ol className="divide-y divide-line">
            {ficha.versoes.map((versao) => (
              <li key={versao.id} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
                  <p className="text-[0.9375rem] font-medium text-ink">
                    Versão {versao.numero} · {versao.tipoRotulo}
                    {versao.atual ? ' · atual' : ''}
                  </p>
                  {/* Apresentada **e** com documento: versão congelada que a
                      Flex ainda não apresentou não se abre, e a rota recusa de
                      todo modo — oferecer o link seria prometer o que não
                      acontece (achado da revisão da 4.10). */}
                  {versao.documentoDisponivel && versao.enviadaEm ? (
                    <a
                      href={`${rotaArquivo}?${new URLSearchParams({
                        contrato: contrato.id,
                        versao: versao.id,
                        acao: 'abrir',
                      }).toString()}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm font-medium text-coral-text underline decoration-coral/40 underline-offset-2 hover:decoration-coral"
                    >
                      Abrir esta versão
                    </a>
                  ) : null}
                </div>
                {versao.alteracaoResumo ? (
                  <p className="mt-1.5 max-w-[62ch] text-sm leading-relaxed text-ink-soft">
                    {versao.alteracaoResumo}
                  </p>
                ) : null}
                <p className="mt-1 text-xs text-muted">
                  {versao.enviadaEm
                    ? `Apresentada em ${versao.enviadaEm}.`
                    : 'Ainda não apresentada.'}{' '}
                  {versao.aceite
                    ? `Aceita em ${versao.aceite.aceitoEm} por ${versao.aceite.usuarioNome}.`
                    : versao.exigeAceite
                      ? 'Sem aceite registrado.'
                      : 'Não exigiu aceite.'}
                </p>
              </li>
            ))}
          </ol>
          {ficha.versoesTotal > ficha.versoes.length ? (
            <p className="mt-4 text-xs text-muted">
              Mostrando as {ficha.versoes.length} versões mais recentes de {ficha.versoesTotal}.
            </p>
          ) : null}
        </Secao>
      ) : null}
    </div>
  );
}
