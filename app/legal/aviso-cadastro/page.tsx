import type { Metadata } from 'next';
import Link from 'next/link';
import {
  DocumentoLegalPagina,
  Item,
  Lista,
  P,
  Pendente,
  type SecaoLegal,
} from '@/components/legal/DocumentoLegal';
import { documentoLegal } from '@/lib/dominio/legal.ts';

const doc = documentoLegal('AVISO_PRIVACIDADE_CADASTRO');

export const metadata: Metadata = {
  title: doc.titulo,
  description: doc.resumo,
  robots: { index: true, follow: true },
};

/**
 * Aviso curto, exibido ao lado do formulário de cadastro. A versão desta página
 * é a que fica registrada como evidência de consentimento (seção 4.2), por isso
 * ele é um documento próprio, e não um trecho da política: o texto aceito
 * precisa caber na cabeça de quem aceita.
 */
const SECOES: SecaoLegal[] = [
  {
    id: 'o-que-acontece',
    titulo: 'O que acontece com o que você envia',
    corpo: (
      <>
        <P>
          Ao enviar o cadastro, você pede que a FlexAuction avalie a sua empresa para uma eventual
          proposta. Usamos os dados para:
        </P>
        <Lista>
          <Item>conferir a identidade da empresa e os poderes de quem a representa;</Item>
          <Item>dimensionar a configuração adequada a partir do questionário;</Item>
          <Item>entrar em contato sobre esta solicitação, por e-mail ou telefone;</Item>
          <Item>montar a proposta comercial e, se houver acordo, o contrato.</Item>
        </Lista>
        <P>
          <strong className="font-semibold text-ink">Enviar o cadastro não contrata nada</strong> e
          não dá acesso ao sistema de leilões. O acesso só existe depois de aprovação comercial,
          contrato formalizado e provisionamento do ambiente.
        </P>
      </>
    ),
  },
  {
    id: 'base-legal',
    titulo: 'Com que fundamento tratamos',
    corpo: (
      <P>
        O tratamento se apoia nos procedimentos preliminares de contrato, feitos a seu pedido
        (art. 7º, V, da LGPD), e no cumprimento de obrigação legal quanto à guarda de registros.
        Mensagem promocional por WhatsApp ou e-mail de marketing, se você marcar essa opção,
        depende do seu consentimento e pode ser cancelada a qualquer momento.
      </P>
    ),
  },
  {
    id: 'quanto-tempo',
    titulo: 'Por quanto tempo guardamos',
    corpo: (
      <P>
        Se a solicitação não virar contrato, os dados e documentos do cadastro ficam guardados por{' '}
        <Pendente>prazo a definir pela empresa</Pendente> a partir do arquivamento, e depois são
        eliminados ou anonimizados. Virando contrato, passam a seguir os prazos da{' '}
        <Link
          href="/legal/privacidade#retencao"
          className="font-medium text-coral-text underline underline-offset-2"
        >
          Política de Privacidade
        </Link>
        .
      </P>
    ),
  },
  {
    id: 'seus-direitos-cadastro',
    titulo: 'Seus direitos e o registro deste aviso',
    corpo: (
      <>
        <P>
          Você pode pedir acesso, correção ou eliminação dos dados do cadastro pelo canal indicado
          na política. Enquanto o cadastro não for enviado, ele fica como rascunho e você mesmo
          edita ou descarta na própria plataforma.
        </P>
        <P>
          Guardamos, junto do seu cadastro, a <strong className="font-semibold text-ink">versão
          deste aviso</strong> que estava no ar quando você concordou, com data, hora e origem do
          aceite. É assim que conseguimos mostrar depois exatamente qual texto você leu.
        </P>
      </>
    ),
  },
];

export default function AvisoPrivacidadeCadastroPage() {
  return <DocumentoLegalPagina documento={doc} secoes={SECOES} />;
}
