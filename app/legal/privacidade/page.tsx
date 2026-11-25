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

const doc = documentoLegal('POLITICA_PRIVACIDADE');

export const metadata: Metadata = {
  title: doc.titulo,
  description: doc.resumo,
  robots: { index: true, follow: true },
};

const SECOES: SecaoLegal[] = [
  {
    id: 'quem-somos',
    titulo: 'Quem trata seus dados e o que este documento cobre',
    corpo: (
      <>
        <P>
          Esta política explica como a FlexAuction trata dados pessoais na Plataforma de Gestão:
          o site institucional, o cadastro público de solicitação de avaliação, a Central do
          Cliente e o Painel Administrativo interno.
        </P>
        <P>
          Controladora dos dados: <Pendente>razão social, CNPJ e endereço a confirmar</Pendente>.
          Quando a FlexAuction trata dados de participantes dos leilões do cliente, ela atua como{' '}
          <strong className="font-semibold text-ink">operadora</strong>, seguindo instruções do
          cliente — que é o controlador desses dados. Esta política cobre o primeiro caso; o
          segundo é regido pelo contrato de prestação de serviços.
        </P>
      </>
    ),
  },
  {
    id: 'dados-coletados',
    titulo: 'Dados que coletamos',
    corpo: (
      <>
        <P>Coletamos apenas o necessário para avaliar, contratar e operar o serviço:</P>
        <Lista>
          <Item>
            <strong className="font-semibold text-ink">Do representante da empresa:</strong> nome
            completo, e-mail corporativo, telefone ou WhatsApp, cargo e senha (guardada apenas
            como resumo criptográfico, nunca em texto aberto).
          </Item>
          <Item>
            <strong className="font-semibold text-ink">Da empresa:</strong> razão social, nome
            fantasia, CNPJ, inscrições, endereço, site, e-mail e telefone institucionais, e os
            contatos financeiro e técnico que você indicar.
          </Item>
          <Item>
            <strong className="font-semibold text-ink">Do representante legal:</strong> nome e, se
            necessário para o contrato, CPF e documento de identificação. O CPF é coletado apenas
            quando exigido pela formalização e tem acesso restrito dentro da plataforma.
          </Item>
          <Item>
            <strong className="font-semibold text-ink">Documentos enviados:</strong> cartão CNPJ,
            contrato social, comprovante de endereço, procuração e outros que a equipe solicitar.
          </Item>
          <Item>
            <strong className="font-semibold text-ink">Respostas do questionário de
            dimensionamento:</strong> volumes de operação, integrações desejadas e necessidades
            especiais. São estimativas, usadas para recomendar a configuração adequada.
          </Item>
          <Item>
            <strong className="font-semibold text-ink">Dados de uso e segurança:</strong> data e
            hora de acesso, endereço IP, identificação do navegador, páginas acessadas e registro
            das alterações que você faz na plataforma.
          </Item>
          <Item>
            <strong className="font-semibold text-ink">Dados de cobrança:</strong> faturas, status
            de pagamento e dados fiscais. <strong className="font-semibold text-ink">Número de
            cartão e código de segurança não são armazenados pela FlexAuction</strong> — esses
            dados ficam com o provedor de pagamento.
          </Item>
        </Lista>
      </>
    ),
  },
  {
    id: 'finalidades',
    titulo: 'Para que usamos e com qual base legal',
    corpo: (
      <>
        <Lista>
          <Item>
            <strong className="font-semibold text-ink">Avaliar a solicitação e negociar</strong> —
            procedimentos preliminares relacionados a contrato, a pedido do titular.
          </Item>
          <Item>
            <strong className="font-semibold text-ink">Executar o contrato</strong> — provisionar
            o ambiente, dar suporte, cobrar e manter o serviço no ar.
          </Item>
          <Item>
            <strong className="font-semibold text-ink">Cumprir obrigações legais e
            regulatórias</strong> — emissão fiscal, guarda de registros de acesso e atendimento a
            autoridades.
          </Item>
          <Item>
            <strong className="font-semibold text-ink">Segurança da plataforma</strong> — prevenir
            fraude e abuso, investigar incidentes e manter a trilha de auditoria. Legítimo
            interesse.
          </Item>
          <Item>
            <strong className="font-semibold text-ink">Comunicação comercial por WhatsApp ou
            e-mail promocional</strong> — somente com seu consentimento, que pode ser retirado a
            qualquer momento sem prejuízo do serviço contratado.
          </Item>
        </Lista>
        <P>
          Não usamos seus dados para decisões automatizadas que produzam efeitos jurídicos: a
          aprovação comercial é feita por pessoas da equipe FlexAuction.
        </P>
      </>
    ),
  },
  {
    id: 'compartilhamento',
    titulo: 'Com quem compartilhamos',
    corpo: (
      <>
        <P>Compartilhamos dados apenas com quem precisa deles para o serviço funcionar:</P>
        <Lista>
          <Item>provedor de infraestrutura em nuvem, que hospeda o ambiente contratado;</Item>
          <Item>provedor de pagamento, para cobrança e conciliação;</Item>
          <Item>provedor de assinatura eletrônica, quando o contrato é formalizado;</Item>
          <Item>provedor de e-mail transacional e, se você consentir, de WhatsApp;</Item>
          <Item>contabilidade e emissão fiscal, para as obrigações tributárias;</Item>
          <Item>autoridades públicas, quando houver obrigação legal ou ordem judicial.</Item>
        </Lista>
        <P>
          A lista nominal de fornecedores está <Pendente>a definir pela empresa</Pendente> e será
          publicada aqui. Não vendemos dados pessoais e não os cedemos para publicidade de
          terceiros.
        </P>
      </>
    ),
  },
  {
    id: 'cookies',
    titulo: 'Cookies e tecnologias semelhantes',
    corpo: (
      <>
        <P>
          A plataforma usa apenas cookies <strong className="font-semibold text-ink">
          necessários</strong>: o que mantém sua sessão aberta depois do login e o que protege os
          formulários contra requisições forjadas por outro site. Eles são indispensáveis para
          entrar na conta, não rastreiam você fora da plataforma e não exigem consentimento
          prévio.
        </P>
        <P>
          Não usamos cookies de publicidade. Se a FlexAuction passar a usar medição de audiência,
          esta seção será atualizada e um pedido de consentimento aparecerá antes da instalação
          dos cookies correspondentes. <Pendente>Uso de medição de audiência no site
          institucional: a definir pela empresa</Pendente>.
        </P>
      </>
    ),
  },
  {
    id: 'retencao',
    titulo: 'Por quanto tempo guardamos',
    corpo: (
      <>
        <Lista>
          <Item>
            Cadastro não aprovado ou arquivado: <Pendente>prazo a definir</Pendente> contado do
            arquivamento, depois eliminado ou anonimizado.
          </Item>
          <Item>
            Dados de cliente ativo: durante a vigência do contrato e pelo prazo de guarda legal
            depois do encerramento.
          </Item>
          <Item>
            Documentos societários e contratuais: pelo prazo exigido pela legislação civil e
            tributária.
          </Item>
          <Item>
            Registros de acesso e trilha de auditoria: <Pendente>prazo a definir, observado o
            mínimo do Marco Civil da Internet</Pendente>.
          </Item>
        </Lista>
        <P>
          Encerrado o prazo, os dados são eliminados ou anonimizados, salvo quando a guarda for
          exigida por lei ou necessária para exercício de direito em processo.
        </P>
      </>
    ),
  },
  {
    id: 'seguranca',
    titulo: 'Como protegemos',
    corpo: (
      <>
        <Lista>
          <Item>tráfego cifrado e senhas guardadas apenas como resumo criptográfico;</Item>
          <Item>
            segundo fator de autenticação obrigatório para a equipe administrativa da FlexAuction;
          </Item>
          <Item>
            acesso por perfil, com separação entre empresas: nenhum usuário de uma empresa alcança
            dados de outra;
          </Item>
          <Item>
            documentos em armazenamento privado, acessíveis apenas por link temporário autorizado
            — nunca por endereço público;
          </Item>
          <Item>
            registro de quem acessou, alterou ou baixou o quê, com data, hora e origem.
          </Item>
        </Lista>
        <P>
          Em caso de incidente de segurança com risco relevante, comunicamos os titulares e a
          Autoridade Nacional de Proteção de Dados nos prazos aplicáveis.
        </P>
      </>
    ),
  },
  {
    id: 'seus-direitos',
    titulo: 'Seus direitos (LGPD)',
    corpo: (
      <>
        <P>
          A Lei Geral de Proteção de Dados (Lei 13.709/2018) garante a você, a qualquer momento e
          gratuitamente:
        </P>
        <Lista>
          <Item>confirmação de que tratamos seus dados e acesso a eles;</Item>
          <Item>correção de dados incompletos, inexatos ou desatualizados;</Item>
          <Item>
            anonimização, bloqueio ou eliminação de dados desnecessários, excessivos ou tratados
            em desconformidade com a lei;
          </Item>
          <Item>portabilidade a outro fornecedor, mediante requisição expressa;</Item>
          <Item>
            eliminação dos dados tratados com base em consentimento, salvo as hipóteses de guarda
            previstas em lei;
          </Item>
          <Item>informação sobre com quem compartilhamos seus dados;</Item>
          <Item>revogação do consentimento, quando essa for a base do tratamento;</Item>
          <Item>oposição a tratamento feito com base em legítimo interesse.</Item>
        </Lista>
        <P>
          Boa parte disso você faz sozinho na Central do Cliente, em{' '}
          <em>Meu cadastro</em>. Para o restante, use o canal da seção{' '}
          <a
            href="#encarregado"
            className="font-medium text-coral-text underline underline-offset-2"
          >
            Encarregado e contato
          </a>
          . Respondemos em até <Pendente>prazo a definir</Pendente>, observado o limite legal.
        </P>
      </>
    ),
  },
  {
    id: 'transferencia-internacional',
    titulo: 'Transferência internacional',
    corpo: (
      <P>
        A infraestrutura pode ser contratada em regiões fora do Brasil, conforme o provedor de
        nuvem escolhido para o seu ambiente. Quando isso acontece, exigimos do provedor garantias
        compatíveis com a LGPD. A região do seu ambiente fica registrada na Central do Cliente, em{' '}
        <em>Infraestrutura</em>. <Pendente>Provedor e região padrão: a definir pela empresa</Pendente>.
      </P>
    ),
  },
  {
    id: 'encarregado',
    titulo: 'Encarregado e contato',
    corpo: (
      <>
        <P>
          Pedidos sobre dados pessoais devem ser enviados ao encarregado (DPO):{' '}
          <Pendente>nome e e-mail do encarregado a definir pela empresa</Pendente>.
        </P>
        <P>
          Se a resposta não resolver, você pode peticionar à Autoridade Nacional de Proteção de
          Dados (ANPD).
        </P>
      </>
    ),
  },
  {
    id: 'mudancas',
    titulo: 'Mudanças nesta política',
    corpo: (
      <P>
        Toda alteração relevante gera uma versão nova, identificada no topo desta página. Quem
        tem conta na plataforma é avisado por e-mail e vê o aviso ao entrar na Central do Cliente;
        as versões anteriores ficam disponíveis mediante pedido. Leia também os{' '}
        <Link href="/legal/termos" className="font-medium text-coral-text underline underline-offset-2">
          Termos de Uso
        </Link>
        .
      </P>
    ),
  },
];

export default function PoliticaPrivacidadePage() {
  return <DocumentoLegalPagina documento={doc} secoes={SECOES} />;
}
