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

const doc = documentoLegal('TERMOS_USO');

export const metadata: Metadata = {
  title: doc.titulo,
  description: doc.resumo,
  robots: { index: true, follow: true },
};

const SECOES: SecaoLegal[] = [
  {
    id: 'objeto',
    titulo: 'O que estes termos regem',
    corpo: (
      <>
        <P>
          Estes termos regem o uso da Plataforma de Gestão da FlexAuction —{' '}
          <Pendente>razão social e CNPJ a confirmar</Pendente> — por empresas interessadas e por
          clientes contratantes, incluindo o cadastro público, a Central do Cliente e os canais de
          suporte.
        </P>
        <P>
          As condições comerciais de cada cliente (preço, prazo, escopo, infraestrutura e níveis
          de serviço) estão no contrato específico. Havendo conflito, o contrato prevalece sobre
          estes termos.
        </P>
      </>
    ),
  },
  {
    id: 'cadastro-nao-e-contratacao',
    titulo: 'Cadastro não é contratação',
    corpo: (
      <>
        <P>
          Preencher o cadastro e enviar documentos é uma{' '}
          <strong className="font-semibold text-ink">solicitação de avaliação</strong>. Não cria
          contrato, não gera obrigação de pagamento para você e não dá acesso ao sistema de
          leilões.
        </P>
        <P>O acesso ao produto só é liberado depois de, nesta ordem:</P>
        <Lista>
          <Item>análise e aprovação comercial pela equipe FlexAuction;</Item>
          <Item>contrato formalizado entre as partes;</Item>
          <Item>provisionamento do ambiente contratado.</Item>
        </Lista>
        <P>
          A FlexAuction pode recusar uma solicitação sem obrigação de justificar, respeitada a
          legislação aplicável, e pode pedir informações ou documentos complementares antes de
          decidir.
        </P>
      </>
    ),
  },
  {
    id: 'conta',
    titulo: 'Conta, credenciais e responsabilidade',
    corpo: (
      <>
        <Lista>
          <Item>
            As informações do cadastro devem ser verdadeiras, completas e atualizadas. Quem
            cadastra declara ter poderes para representar a empresa informada.
          </Item>
          <Item>
            A senha é pessoal e intransferível. Toda ação feita com suas credenciais é atribuída a
            você no registro de auditoria.
          </Item>
          <Item>
            Suspeita de acesso indevido deve ser comunicada imediatamente pelo canal de suporte;
            até lá, a responsabilidade pelo uso é do titular da conta.
          </Item>
          <Item>
            O cliente administra os próprios usuários e perfis de acesso na Central do Cliente, e
            responde pelas permissões que concede.
          </Item>
        </Lista>
      </>
    ),
  },
  {
    id: 'uso-aceitavel',
    titulo: 'Uso aceitável',
    corpo: (
      <>
        <P>Ao usar a plataforma, você concorda em não:</P>
        <Lista>
          <Item>tentar obter acesso a dados de outra empresa ou a áreas sem autorização;</Item>
          <Item>
            sondar, varrer ou testar a segurança da plataforma sem autorização escrita prévia;
          </Item>
          <Item>enviar arquivo com código malicioso ou conteúdo ilícito;</Item>
          <Item>
            usar a plataforma para fim diverso do contratado, ou revendê-la sem autorização;
          </Item>
          <Item>
            automatizar acessos de forma que prejudique a estabilidade do serviço para os demais.
          </Item>
        </Lista>
        <P>
          Violação pode levar à suspensão imediata do acesso, sem prejuízo das medidas legais
          cabíveis.
        </P>
      </>
    ),
  },
  {
    id: 'documentos',
    titulo: 'Documentos e informações enviados',
    corpo: (
      <>
        <P>
          Você declara que os documentos enviados são autênticos e que tem direito de
          compartilhá-los. A FlexAuction confere a documentação para fins de análise comercial e
          formalização, e pode recusar arquivo ilegível, vencido ou fora do solicitado, indicando
          o motivo.
        </P>
        <P>
          Os arquivos ficam em armazenamento privado, acessíveis apenas por link temporário a quem
          tem permissão, e todo acesso é registrado. O tratamento dos dados pessoais contidos
          neles segue a{' '}
          <Link
            href="/legal/privacidade"
            className="font-medium text-coral-text underline underline-offset-2"
          >
            Política de Privacidade
          </Link>
          .
        </P>
      </>
    ),
  },
  {
    id: 'disponibilidade',
    titulo: 'Disponibilidade, manutenção e suporte',
    corpo: (
      <>
        <P>
          A plataforma é oferecida como serviço pela internet. Pode haver indisponibilidade por
          manutenção programada, incidente do provedor de infraestrutura ou força maior.
        </P>
        <Lista>
          <Item>
            Nível de serviço, horário de atendimento e janela de manutenção:{' '}
            <Pendente>a definir pela empresa</Pendente>, com o que valer para cada cliente
            registrado no contrato.
          </Item>
          <Item>
            Manutenção programada é anunciada com antecedência pelos comunicados da Central do
            Cliente.
          </Item>
          <Item>
            Atualizações de versão podem alterar funcionalidades; mudanças relevantes são
            comunicadas nas notas de versão.
          </Item>
        </Lista>
      </>
    ),
  },
  {
    id: 'valores',
    titulo: 'Valores, cobrança e suspensão',
    corpo: (
      <>
        <Lista>
          <Item>
            Os valores, a periodicidade e o reajuste estão no contrato e aparecem nas faturas da
            Central do Cliente.
          </Item>
          <Item>
            O pagamento é processado por provedor especializado. A FlexAuction{' '}
            <strong className="font-semibold text-ink">não armazena número de cartão nem código
            de segurança</strong>.
          </Item>
          <Item>
            O custo da infraestrutura em nuvem pode ser contratado pelo cliente ou faturado pela
            FlexAuction, conforme o contrato — <Pendente>modelo padrão a definir pela
            empresa</Pendente>.
          </Item>
          <Item>
            Em atraso, a política de tolerância, suspensão, reativação e cancelamento é{' '}
            <Pendente>a definir pela empresa</Pendente>. A suspensão é precedida de aviso e não
            apaga seus dados durante o período de retenção.
          </Item>
        </Lista>
      </>
    ),
  },
  {
    id: 'propriedade-intelectual',
    titulo: 'Propriedade intelectual e dados do cliente',
    corpo: (
      <>
        <P>
          O software, a marca, a documentação e os materiais da plataforma são da FlexAuction. A
          contratação concede licença de uso durante a vigência, não transfere propriedade e não
          autoriza cópia, engenharia reversa ou criação de obra derivada.
        </P>
        <P>
          Os dados que o cliente insere — cadastros, leilões, lotes, documentos e registros
          operacionais — continuam sendo do cliente. No encerramento, o cliente pode solicitar a
          exportação desses dados dentro do prazo de retenção previsto no contrato.
        </P>
      </>
    ),
  },
  {
    id: 'responsabilidade',
    titulo: 'Limitação de responsabilidade',
    corpo: (
      <>
        <P>
          A FlexAuction responde por danos diretos comprovados que decorram de falha sua na
          prestação do serviço, no limite <Pendente>a definir pela empresa</Pendente>. Não responde
          por uso indevido da plataforma pelo cliente ou por seus usuários, por decisões do cliente
          na condução dos próprios leilões, nem por indisponibilidade causada por terceiros fora do
          seu controle.
        </P>
        <P>
          Nada nestes termos afasta direitos do consumidor quando a legislação consumerista for
          aplicável.
        </P>
      </>
    ),
  },
  {
    id: 'encerramento',
    titulo: 'Encerramento',
    corpo: (
      <P>
        O contrato pode ser encerrado nas hipóteses e prazos que ele mesmo previr. Encerrado o
        acesso, os dados ficam disponíveis para exportação durante o prazo de retenção e depois
        são eliminados ou anonimizados, salvo guarda exigida por lei.{' '}
        <Pendente>Prazo de retenção pós-encerramento: a definir pela empresa</Pendente>.
      </P>
    ),
  },
  {
    id: 'foro',
    titulo: 'Lei aplicável e foro',
    corpo: (
      <P>
        Estes termos são regidos pela lei brasileira. Fica eleito o foro de{' '}
        <Pendente>comarca a definir pela empresa</Pendente> para dirimir controvérsias, com
        renúncia a qualquer outro, por mais privilegiado que seja.
      </P>
    ),
  },
  {
    id: 'mudancas',
    titulo: 'Mudanças nestes termos',
    corpo: (
      <P>
        Alterações relevantes geram versão nova, identificada no topo desta página, comunicada por
        e-mail e exibida ao entrar na Central do Cliente. O uso da plataforma após a entrada em
        vigor significa concordância com a versão nova; quem não concordar pode encerrar o
        contrato nas condições pactuadas.
      </P>
    ),
  },
];

export default function TermosDeUsoPage() {
  return <DocumentoLegalPagina documento={doc} secoes={SECOES} />;
}
