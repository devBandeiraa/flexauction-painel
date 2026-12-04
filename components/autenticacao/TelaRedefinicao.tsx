import Link from 'next/link';
import { FormularioRedefinicao } from '@/components/autenticacao/FormularioRedefinicao';
import { MolduraAutenticacao } from '@/components/autenticacao/MolduraAutenticacao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { MailCheck } from 'lucide-react';
import { classesBotao } from '@/components/ui/Botao';
import type { EstadoRedefinicao } from '@/lib/auth/estados';
import {
  lerLink,
  MENSAGEM_LINK,
  REGRAS_SENHA,
  SAIDA_LINK_INVALIDO,
} from '@/lib/auth/redefinicao';
import { ROTA_LOGIN, type Area } from '@/lib/auth/rotas';
import { tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';

export type TelaRedefinicaoProps = {
  area: Area;
  nomeArea: string;
  tom: 'central' | 'painel';
  /** `?token=` do link do e-mail. */
  token: string;
  rotaRecuperar: string;
  acao: (anterior: EstadoRedefinicao, dados: FormData) => Promise<EstadoRedefinicao>;
};

const ITENS = [
  'O link do e-mail vale uma única vez e tem prazo.',
  'Trocar a senha encerra as sessões abertas da conta, em todos os aparelhos.',
  'Ninguém da FlexAuction pede sua senha por telefone ou mensagem.',
] as const;

/**
 * Escolha da senha nova a partir do link do e-mail, compartilhada pelas duas
 * áreas — o que muda entre elas é a ação (cada uma com o cookie e o vínculo de
 * CSRF da própria área) e o tom do painel de contexto.
 *
 * O token é lido aqui e conferido **sem ser consumido**: quem chega com link
 * morto vê a mensagem e o caminho de volta, em vez de preencher duas senhas
 * para só então descobrir que não valia. Gastar o token é decisão do envio.
 */
export function TelaRedefinicao({
  area,
  nomeArea,
  tom,
  token,
  rotaRecuperar,
  acao,
}: TelaRedefinicaoProps) {
  const leitura = lerLink(banco(), area, token);
  const rotaLogin = ROTA_LOGIN[area];

  return (
    <MolduraAutenticacao
      area={nomeArea}
      contexto="Escolha a senha nova."
      itens={ITENS}
      tom={tom}
      nota="A senha é guardada como hash, nunca em texto. Nem a equipe da FlexAuction consegue lê-la."
    >
      {leitura.ok ? (
        <FormularioRedefinicao
          acao={acao}
          tokenCsrf={tokenCsrfDaPagina(area)}
          token={token}
          email={leitura.email}
          emailMascarado={leitura.emailMascarado}
          regras={REGRAS_SENHA}
          rotaLogin={rotaLogin}
          rotaRecuperar={rotaRecuperar}
          saidaLinkInvalido={SAIDA_LINK_INVALIDO}
        />
      ) : (
        <div className="space-y-7 painel:space-y-4">
          <CabecalhoTarefa
            titulo="Este link não vale mais"
            apoio={`${MENSAGEM_LINK[leitura.motivo]} ${SAIDA_LINK_INVALIDO}`}
          />
          <div className="space-y-5 painel:space-y-3">
            <Link
              href={rotaRecuperar}
              className={classesBotao({ tamanho: 'lg', largura: 'cheia' })}
            >
              <MailCheck className="h-4 w-4" aria-hidden="true" />
              Pedir um link novo
            </Link>
            <Link
              href={rotaLogin}
              className="inline-block text-sm text-muted underline-offset-4 transition-colors hover:text-ink hover:underline painel:inline-flex painel:min-h-9 painel:items-center painel:text-[13px] painel:font-medium painel:text-fx-text-2 painel:underline-offset-2 painel:hover:text-fx-text-1"
            >
              Voltar para a entrada
            </Link>
          </div>
        </div>
      )}
    </MolduraAutenticacao>
  );
}
