import type { Metadata } from 'next';
import Link from 'next/link';
import { FormularioDeAceite } from '@/components/central/FormularioDeAceite';
import { MolduraAutenticacao } from '@/components/autenticacao/MolduraAutenticacao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { classesBotao } from '@/components/ui/Botao';
import { SENHA_TAMANHO_MINIMO } from '@/lib/auth/password';
import { tokenCsrfDaPagina } from '@/lib/auth/servidor';
import {
  MENSAGEM_CONVITE_INVALIDO,
  ROTULO_PERFIL,
  lerConvitePorToken,
  type PerfilDaEmpresa,
} from '@/lib/central/usuarios';
import { banco } from '@/lib/db/driver';
import { aceitarConviteDaCentral } from './acoes';

export const metadata: Metadata = {
  title: 'Criar o seu acesso — Central',
  // O token vai na URL desta página; mecanismo de busca não tem o que fazer aqui.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const ROTA_LOGIN = '/central/login';

const ITENS = [
  'Quem administra a conta da sua empresa escolheu o seu perfil.',
  'A senha é sua: nem a sua empresa nem a FlexAuction a definem.',
  'O link do convite vale uma única vez e tem prazo.',
] as const;

/**
 * Regras de senha desta tela.
 *
 * Não são as de `REGRAS_SENHA`: aquela lista inclui "não pode ser igual à senha
 * anterior", e aqui não existe senha anterior — a conta está nascendo. Prometer
 * uma regra que o servidor não cobra é dizer à pessoa algo falso sobre o que vai
 * acontecer com o que ela digitar.
 */
const REGRAS = [
  `Pelo menos ${SENHA_TAMANHO_MINIMO} caracteres.`,
  'Não pode ser só números nem um caractere repetido.',
] as const;

const SAIDA =
  'Peça um convite novo a quem administra a conta da sua empresa na Central. Se você já tem conta, entre com a senha que usa.';

/**
 * Aceite do convite de colaborador (seção 5.3, tarefa 4.8).
 *
 * Página aberta, sem sessão: a autorização é o token do link, de que o banco
 * guarda só o sha256. Ela é lida aqui e conferida **sem ser consumida** — quem
 * chega com link morto vê a mensagem e o caminho de saída, em vez de escolher
 * duas senhas para só então descobrir que não valia.
 */
export default function ConvitePage({
  searchParams,
}: {
  searchParams: { token?: string | string[] };
}) {
  const bruto = searchParams.token;
  const token = Array.isArray(bruto) ? (bruto[0] ?? '') : (bruto ?? '');
  const leitura = lerConvitePorToken(banco(), token);

  return (
    <MolduraAutenticacao
      area="Central do Cliente"
      contexto="Você foi convidado para a conta da sua empresa."
      itens={ITENS}
      tom="central"
      nota="A senha é guardada como hash, nunca em texto. Nem a equipe da FlexAuction consegue lê-la."
    >
      {leitura.ok ? (
        <FormularioDeAceite
          acao={aceitarConviteDaCentral}
          tokenCsrf={tokenCsrfDaPagina('CENTRAL')}
          token={token}
          email={leitura.email}
          nomeSugerido={leitura.nome}
          empresa={leitura.empresa}
          rotuloPerfil={leitura.rotuloPerfil}
          apoioDoPerfil={ROTULO_PERFIL[leitura.perfil as PerfilDaEmpresa]?.apoio ?? ''}
          regras={REGRAS}
          rotaLogin={ROTA_LOGIN}
          saidaLinkInvalido={SAIDA}
        />
      ) : (
        <div className="space-y-7">
          <CabecalhoTarefa
            titulo="Este convite não vale mais"
            apoio={`${MENSAGEM_CONVITE_INVALIDO[leitura.motivo]} ${SAIDA}`}
          />
          <Link
            href={ROTA_LOGIN}
            className={classesBotao({ variante: 'neutro', tamanho: 'lg', largura: 'cheia' })}
          >
            Ir para a entrada da Central
          </Link>
        </div>
      )}
    </MolduraAutenticacao>
  );
}
