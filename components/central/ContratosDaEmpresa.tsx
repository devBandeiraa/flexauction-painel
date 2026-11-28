import Link from 'next/link';
import { FileText } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { classesBotao } from '@/components/ui/Botao';
import type { ContratoResumido, MeusContratos } from '@/lib/central/contratos';
import type { StatusContrato } from '@/lib/dominio/contrato';

export type ContratosDaEmpresaProps = {
  dados: MeusContratos;
};

/**
 * Tom de cada estado contratual.
 *
 * `AGUARDANDO_ACEITE` é alerta porque é a vez da empresa: é o único estado
 * nesta tela em que alguém precisa fazer algo. `ATIVO` é o estado em que nada
 * falta. Expirado e rescindido são fim de linha, e a diferença entre os dois —
 * um acabou pelo prazo, o outro por decisão — está no rótulo, não na cor.
 */
const TOM_STATUS: Record<StatusContrato, TomEtiqueta> = {
  RASCUNHO: 'neutro',
  ENVIADO: 'informacao',
  AGUARDANDO_ACEITE: 'alerta',
  ATIVO: 'sucesso',
  EXPIRADO: 'neutro',
  RESCINDIDO: 'erro',
};

/** A linha que diz, em uma frase, em que pé o contrato está. */
function situacao(contrato: ContratoResumido): string {
  if (contrato.aguardaAceite) {
    // Aditivo pendente é outra frase: o contrato está em vigor, e `statusEm`
    // diz quando ele passou a vigorar — não quando a versão nova foi
    // apresentada. Dizer "apresentado em" com aquela data seria datar o aditivo
    // com a data do contrato (tarefa 4.11).
    return contrato.versaoTipo !== null && contrato.versaoTipo !== 'ORIGINAL'
      ? `Em vigor. A versão ${contrato.versaoNumero} (${contrato.versaoTipoRotulo?.toLowerCase() ?? 'versão nova'}) aguarda o seu aceite.`
      : `Apresentado em ${contrato.statusEm}. Aguarda o seu aceite.`;
  }
  if (contrato.aceitoEm) {
    const vigencia =
      contrato.vigenciaInicio === null
        ? ''
        : ` Vigência a partir de ${contrato.vigenciaInicio}${
            contrato.vigenciaFim === null ? '' : ` até ${contrato.vigenciaFim}`
          }.`;
    return `Aceito em ${contrato.aceitoEm}.${vigencia}`;
  }
  return `${contrato.statusRotulo} desde ${contrato.statusEm}.`;
}

/**
 * Os contratos da empresa (seção 5.4, primeiro item; tarefa 4.10).
 *
 * Uma lista, não um painel de cartões: a pergunta que traz alguém aqui é "qual
 * contrato, e preciso fazer algo com ele?", e as duas respostas cabem numa
 * linha por instrumento. O que exige ação sobe para o aviso do topo, porque a
 * lista cresce com o tempo e o aceite pendente não pode depender de a pessoa
 * percorrê-la até achar a etiqueta amarela.
 */
export function ContratosDaEmpresa({ dados }: ContratosDaEmpresaProps) {
  const pendentes = dados.contratos.filter((contrato) => contrato.aguardaAceite);

  return (
    <div className="space-y-7">
      <div>
        <h1 className="font-display text-xl font-semibold tracking-[-0.015em] text-navy">
          Contratos
        </h1>
        <p className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">
          Os instrumentos que a Flex Auction apresentou à sua empresa, com a versão, a data e o
          estado de cada um. Você lê o contrato na íntegra, baixa uma cópia e, quando é a vez da
          empresa, registra o aceite.
        </p>
      </div>

      {pendentes.length > 0 ? (
        <Aviso
          tom="alerta"
          titulo={
            pendentes.length === 1
              ? 'Um contrato aguarda o aceite da empresa'
              : `${pendentes.length} contratos aguardam o aceite da empresa`
          }
        >
          <p>
            {dados.podeAceitar
              ? 'Leia o instrumento na íntegra antes de confirmar: o aceite fica registrado com o seu nome, a data e a hora.'
              : 'Quem aceita contrato pela empresa é o representante legal. Você pode ler e baixar o documento.'}
          </p>
          <ul className="mt-2 space-y-1">
            {pendentes.map((contrato) => (
              <li key={contrato.id}>
                <Link
                  href={`/central/contratos/${contrato.id}`}
                  className="font-medium underline decoration-warning/40 underline-offset-2 hover:decoration-warning"
                >
                  {contrato.codigo} — {contrato.titulo}
                </Link>
              </li>
            ))}
          </ul>
        </Aviso>
      ) : null}

      {dados.contratos.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/60 px-6 py-10 text-center">
          <FileText className="mx-auto h-6 w-6 text-muted" aria-hidden="true" strokeWidth={1.5} />
          <p className="mt-3 text-[0.9375rem] font-medium text-ink">Nenhum contrato por aqui</p>
          <p className="mx-auto mt-1.5 max-w-[46ch] text-sm leading-relaxed text-muted">
            Cadastro não é contratação. Quando a proposta da sua empresa for aceita e a Flex
            apresentar o contrato, ele aparece nesta lista para leitura e aceite.
          </p>
        </div>
      ) : (
        <ol className="divide-y divide-line">
          {dados.contratos.map((contrato) => (
            <li key={contrato.id} className="py-4 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2">
                <div className="min-w-0">
                  <h2 className="text-[0.9375rem] font-medium text-ink">
                    <Link
                      href={`/central/contratos/${contrato.id}`}
                      className="rounded-sm underline decoration-line-strong underline-offset-[3px] transition-colors hover:text-coral-text hover:decoration-coral/50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20"
                    >
                      <span className="font-mono text-sm tabular-nums">{contrato.codigo}</span>{' '}
                      <span className="break-words">— {contrato.titulo}</span>
                    </Link>
                  </h2>
                  <p className="mt-1 max-w-[62ch] text-sm leading-relaxed text-ink-soft">
                    {situacao(contrato)}
                  </p>
                  {contrato.versaoNumero === null ? null : (
                    <p className="mt-1 text-xs text-muted">
                      Versão {contrato.versaoNumero}
                      {contrato.versaoTipoRotulo ? ` · ${contrato.versaoTipoRotulo}` : ''}
                      {contrato.documentoDisponivel ? '' : ' · documento ainda não disponível'}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  <Etiqueta tom={TOM_STATUS[contrato.status]}>{contrato.statusRotulo}</Etiqueta>
                  <Link
                    href={`/central/contratos/${contrato.id}`}
                    className={classesBotao({ variante: 'neutro', tamanho: 'md' })}
                  >
                    {contrato.aguardaAceite && dados.podeAceitar ? 'Ler e aceitar' : 'Abrir'}
                  </Link>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
