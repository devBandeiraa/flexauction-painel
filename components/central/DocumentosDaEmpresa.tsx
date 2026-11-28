import type * as React from 'react';
import { Aviso } from '@/components/ui/Aviso';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { ListaDocumentos, type AcaoDocumento } from '@/components/cadastro/ListaDocumentos';
import type { MeusDocumentos } from '@/lib/central/documentos';
import type { StatusPendencia } from '@/lib/dominio/pendencias';

export type DocumentosDaEmpresaProps = {
  dados: MeusDocumentos;
  acaoEnviar: AcaoDocumento;
  tokenCsrf: string;
  /** Endereço da rota que emite o link assinado e entrega o arquivo. */
  rotaArquivo: string;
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
    <section className="border-t border-line pt-7 first:border-t-0 first:pt-0">
      <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-navy">
        {titulo}
      </h2>
      {apoio ? (
        <p className="mt-1.5 max-w-[52ch] text-sm leading-relaxed text-muted">{apoio}</p>
      ) : null}
      <div className="mt-5">{children}</div>
    </section>
  );
}

const TOM_PEDIDO: Record<StatusPendencia, TomEtiqueta> = {
  ABERTA: 'alerta',
  RESPONDIDA: 'informacao',
  RESOLVIDA: 'sucesso',
  CANCELADA: 'neutro',
};

/**
 * O que a decisão da Flex passou a dizer, em palavra de gente.
 *
 * `Map`, e não objeto literal: o texto vem de `valor_novo` da trilha, e num
 * objeto literal uma chave como `constructor` devolveria uma função em vez de
 * `undefined` e derrubaria o render.
 */
const ROTULO_DECISAO = new Map<string, string>([
  ['APROVADO', 'aprovou o arquivo'],
  ['RECUSADO', 'recusou o arquivo'],
  ['REENVIAR', 'pediu uma cópia nova'],
  ['PENDENTE', 'devolveu o arquivo para análise'],
]);

/**
 * A pasta de documentos da empresa (seção 5.2, tarefa 4.7).
 *
 * Três blocos, nesta ordem, porque é a ordem das perguntas de quem abre a tela:
 * o que a Flex está pedindo, o que eu tenho em cada tipo, e o que já aconteceu.
 *
 * A lista de arquivos é o **mesmo** componente do passo do cadastro: o envio, o
 * histórico de versões e os links assinados são os mesmos, e dois componentes
 * seriam duas telas de documento divergindo com o tempo. O que muda é a
 * moldura em volta e o recorte dos dados, que vem do servidor.
 *
 * O pedido da equipe não tem botão de resposta aqui: responder a um pedido de
 * documento é anexar o arquivo no tipo dele, logo abaixo. Um botão "responder"
 * que abre uma caixa de texto prometeria o que esta tela não faz.
 */
export function DocumentosDaEmpresa({
  dados,
  acaoEnviar,
  tokenCsrf,
  rotaArquivo,
}: DocumentosDaEmpresaProps) {
  const aguardando = dados.solicitacoes.filter((pedido) => pedido.aguardaVoce);

  return (
    <div className="space-y-7">
      {dados.exigindoAcao > 0 ? (
        <Aviso tom="alerta" titulo="Documento aguardando você">
          {dados.exigindoAcao === 1
            ? 'Um documento foi recusado ou precisa de cópia nova. O motivo está na linha dele, e o arquivo novo entra no mesmo tipo.'
            : `${dados.exigindoAcao} documentos foram recusados ou precisam de cópia nova. O motivo está na linha de cada um, e o arquivo novo entra no mesmo tipo.`}
        </Aviso>
      ) : null}

      {dados.podeEnviar ? null : (
        <Aviso tom="informacao" titulo="Você não pode anexar documento">
          O seu perfil vê os documentos da empresa, mas não pode enviar arquivo. Quem anexa é o
          administrador ou o financeiro da sua empresa.
        </Aviso>
      )}

      {dados.solicitacoes.length > 0 ? (
        <Secao
          titulo="Pedidos da equipe Flex"
          apoio={
            aguardando.length > 0
              ? 'Para atender um pedido, anexe o arquivo no tipo correspondente na lista abaixo.'
              : 'Nenhum pedido espera você agora. Os encerrados ficam aqui para consulta.'
          }
        >
          <ol className="divide-y divide-line">
            {dados.solicitacoes.map((pedido) => (
              <li key={pedido.id} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
                  <p className="min-w-0 text-[0.9375rem] font-medium text-ink">
                    {pedido.documentoPedido ?? 'Documento'}
                  </p>
                  <Etiqueta tom={TOM_PEDIDO[pedido.status]}>{pedido.rotuloStatus}</Etiqueta>
                </div>
                <p className="mt-1.5 max-w-[60ch] text-sm leading-relaxed text-ink-soft">
                  {pedido.descricao}
                </p>
                <p className="mt-1 text-xs text-muted">
                  Pedido em {pedido.pedidoEm}
                  {pedido.prazoEm ? ` · prazo ${pedido.prazoEm}` : ''}
                  {pedido.respondidoEm ? ` · respondido em ${pedido.respondidoEm}` : ''}
                  {pedido.resolvidoEm ? ` · encerrado em ${pedido.resolvidoEm}` : ''}
                </p>
                {pedido.prazoVencido ? (
                  <p className="mt-1.5 text-xs font-medium text-coral-text">
                    O prazo deste pedido já passou.
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        </Secao>
      ) : null}

      <Secao
        titulo="Documentos da empresa"
        apoio="Cada tipo guarda o histórico de versões. O arquivo abre por link temporário, que expira depois de alguns minutos."
      >
        {/* Uma frase, não um painel de números: em seis tipos, o que a pessoa
            precisa saber é se ainda falta algo obrigatório. */}
        <p className="mb-5 max-w-[60ch] text-[0.8125rem] leading-relaxed text-ink-soft">
          {dados.obrigatoriosFaltando === 0
            ? 'Os documentos obrigatórios estão anexados. Os demais podem ser enviados se a equipe pedir.'
            : dados.obrigatoriosFaltando === 1
              ? 'Falta um documento obrigatório na pasta da sua empresa.'
              : `Faltam ${dados.obrigatoriosFaltando} documentos obrigatórios na pasta da sua empresa.`}
          {dados.enviados > 0
            ? ` ${dados.enviados === 1 ? 'Um arquivo já foi' : `${dados.enviados} arquivos já foram`} recebido${dados.enviados === 1 ? '' : 's'}.`
            : ''}
        </p>

        <ListaDocumentos
          acao={acaoEnviar}
          tokenCsrf={tokenCsrf}
          grupos={dados.grupos}
          rotaArquivo={rotaArquivo}
          podeEnviar={dados.podeEnviar}
        />
      </Secao>

      <Secao
        titulo="Histórico de alterações"
        apoio="Os envios da sua empresa e as decisões da equipe Flex sobre cada arquivo."
      >
        {dados.historico.length === 0 ? (
          <p className="text-sm text-muted">
            Nenhuma alteração por aqui ainda.{' '}
            {dados.podeEnviar
              ? 'O histórico começa no primeiro arquivo que você enviar.'
              : 'Quando alguém da sua empresa enviar um arquivo, a mudança aparece aqui.'}
          </p>
        ) : (
          <ol className="divide-y divide-line">
            {dados.historico.map((item) => (
              <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                <p className="text-[0.9375rem] text-ink">
                  <span className="font-medium break-words">
                    {item.tipo ?? 'Documento'}
                    {item.titulo ? ` · ${item.titulo}` : ''}
                  </span>
                  {item.versao === null ? '' : ` · v${item.versao}`}
                  {' · '}
                  {item.envio
                    ? 'arquivo enviado'
                    : (ROTULO_DECISAO.get(item.decisao ?? '') ?? 'decisão registrada')}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {item.quando}
                  {item.autor ? ` · ${item.autor}` : ''}
                </p>
              </li>
            ))}
          </ol>
        )}

        {/* O corte é dito, não escondido: a lista vem limitada do servidor. */}
        {dados.historicoTotal > dados.historico.length ? (
          <p className="mt-4 text-xs text-muted">
            Mostrando as {dados.historico.length} alterações mais recentes, de{' '}
            {dados.historicoTotal} no total.
          </p>
        ) : null}
      </Secao>
    </div>
  );
}
