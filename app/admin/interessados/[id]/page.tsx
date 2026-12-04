import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { ControlesInteressado } from '@/components/painel/ControlesInteressado';
import {
  CabecalhoFicha,
  PainelCadastro,
  PainelContatos,
  PainelEmpresa,
  PainelHistoricoResponsaveis,
  PainelOrigemRegistrada,
  PainelQuestionario,
  PainelRepresentante,
} from '@/components/painel/FichaInteressado';
import { Aviso } from '@/components/ui/Aviso';
import { CARTAO } from '@/components/painel/estilo';
import { cn } from '@/lib/utils';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { fichaDoInteressado } from '@/lib/crm/ficha-interessado';
import { visaoDoQuestionario } from '@/lib/crm/questionario-lead';
import { filtroDaUrl, responsaveisPossiveis, urlDoFiltro } from '@/lib/crm/interessados';
import { propostasDoLead } from '@/lib/propostas/visao-proposta';
import { historicoDoLead, resumoDeInteracoes } from '@/lib/crm/interacoes';
import { HistoricoInteressado } from '@/components/painel/HistoricoInteressado';
import { DocumentosInteressado } from '@/components/painel/DocumentosInteressado';
import { visaoDaAnalise } from '@/lib/documentos/visao-analise';
import { avisoDeAberturaDoPainel } from '@/lib/documentos/acesso';
import { motivosDePerdaAtivos } from '@/lib/crm/funil';
import { dataDoDia } from '@/lib/dominio/formato';
import { sairDoPainel } from '../../acoes';
import {
  atribuirInteressado,
  classificarInteressado,
  decidirDocumentoDoInteressado,
  definirPrevisaoDoInteressado,
  excluirInteracaoDoInteressado,
  moverEtapaDoInteressado,
  mudarStatusDaTarefa,
  criarPropostaDoInteressado,
  promoverInteressadoACliente,
  registrarInteracaoDoInteressado,
  registrarOrigemDoInteressado,
} from '../acoes';

export const metadata: Metadata = {
  title: 'Interessado · Painel',
  // Ficha de dado pessoal de empresa: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const FILA = '/admin/interessados';

/**
 * Ficha do interessado (tarefa 3.3b, seção 6.2).
 *
 * Duas colunas no desktop: leitura à esquerda, os três controles comerciais à
 * direita. No celular os controles vêm **antes** da leitura, porque quem abre a
 * ficha vindo da fila já viu empresa, etapa e responsável no cartão — o que
 * falta é agir.
 *
 * O filtro da fila viaja na URL da ficha e volta no link "Interessados": abrir
 * um cadastro e perder o recorte que estava aplicado é perder trabalho.
 */
export default function FichaInteressadoPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const caminho = `${FILA}/${params.id}`;
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', caminho);
  const db = banco();

  const usuario = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);
  const tokenCsrf = tokenCsrfDaPagina('PAINEL', sessao.id);
  const moldura = {
    usuario: { nome: usuario?.nome ?? '—', papel: papel?.nome ?? ctx.papel },
    navegacao: navegacaoDoPainel(ctx, caminho),
    acaoSair: sairDoPainel,
    tokenCsrf,
  };

  // Mesmo tratamento da fila: sem `lead.ler` a tela diz o que falta, porque a
  // pessoa está autenticada — só não tem esta permissão.
  if (!pode(ctx, 'lead.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso aos interessados">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver o CRM. Quem cuida
          disso é o Comercial. Para pedir acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  const ficha = fichaDoInteressado(db, ctx, params.id);
  // 404 e não mensagem própria: id inexistente, excluído ou inventado recebem a
  // mesma resposta, que é o que impede descobrir quais ids existem.
  if (!ficha) notFound();

  const voltarPara = urlDoFiltro(filtroDaUrl(searchParams ?? {}), FILA);
  const permissoes = {
    editar: pode(ctx, 'lead.editar'),
    atribuir: pode(ctx, 'lead.atribuir'),
    // Promover escreve a ficha de **cliente**, então a permissão é a de cliente
    // e não a de lead (tarefa 3.9c). `verClientes` só decide se há link para a
    // ficha de cliente depois da promoção.
    promover: pode(ctx, 'cliente.editar'),
    verClientes: pode(ctx, 'cliente.ler'),
    // Propor cria uma **proposta**, então a permissão é a de proposta e não a
    // de lead (tarefa 3.11b). `verPrecos` exige as duas chaves porque toda
    // linha da lista de propostas carrega valor (D-209).
    //
    // As três chaves aqui, e não só `proposta.editar`: criar a proposta abre o
    // construtor, que exige as três. Oferecer o botão com menos ensinaria o
    // caminho para uma tela que recusa (tarefa 3.15).
    propor:
      pode(ctx, 'proposta.editar') && pode(ctx, 'proposta.ler') && pode(ctx, 'preco.ler'),
    verPrecos: pode(ctx, 'proposta.ler') && pode(ctx, 'preco.ler'),
  };
  // A lista de quem pode receber interessado só é consultada e enviada quando
  // o seletor vai existir. Sem a permissão, o controle fecha e a lista de
  // nomes e ids da equipe iria no payload sem ninguém usar.
  const responsaveis = permissoes.atribuir ? responsaveisPossiveis(db, ctx) : [];
  // Mesmo critério: a lista de propostas só é consultada quando o cartão vai
  // mostrá-la. Sem `verPrecos`, valores iriam no payload sem leitor.
  const propostas = permissoes.verPrecos
    ? propostasDoLead(db, ctx, ficha.id, ficha.organizationId)
    : [];
  // Duas listas, porque são duas perguntas: quem pode responder pelo cadastro
  // (`lead.atribuir`) e quem pode receber uma tarefa dele (`lead.editar`). Com
  // uma só, o seletor da tarefa ofereceria nome que o servidor recusa.
  const candidatosDeTarefa = permissoes.editar
    ? responsaveisPossiveis(db, ctx, 'lead.editar')
    : [];

  // Só o catálogo em uso, e só quando o seletor vai existir: oferecer motivo
  // desativado faria o servidor recusar uma opção que a tela mostrou. Cada
  // linha é copiada para objeto novo — `node:sqlite` devolve protótipo `null`,
  // que o React recusa na fronteira servidor/cliente.
  const motivos = permissoes.editar
    ? motivosDePerdaAtivos(db, ctx).map((m) => ({
        id: m.id,
        nome: m.nome,
        exigeDetalhe: m.exigeDetalhe,
      }))
    : [];

  const hoje = dataDoDia(new Date());
  // Sem recorte por permissão: a página inteira já exige `lead.ler`, e é a
  // mesma chave que `visaoDoQuestionario` confere por dentro.
  const questionario = visaoDoQuestionario(db, ctx, ficha.id, ficha.organizationId);
  const historico = historicoDoLead(db, ctx, ficha.id, ficha.organizationId);
  const resumo = resumoDeInteracoes(db, ctx, ficha.id, ficha.organizationId);
  // A análise documental só é montada para quem pode ver documento: sem
  // `documento.ler` a seção não existe, em vez de existir vazia — e os nomes
  // dos arquivos não saem do banco para o payload de quem não pode lê-los.
  const podeVerDocumentos = pode(ctx, 'documento.ler');
  const analise = podeVerDocumentos
    ? visaoDaAnalise(db, ctx, ficha.id, ficha.organizationId)
    : null;
  // Motivo da recusa devolvido pela rota do arquivo. Vem da URL, então é
  // traduzido na biblioteca, contra a lista de motivos (D-405): a tela recebe
  // texto pronto, e motivo desconhecido não vira aviso nenhum.
  const avisoDeAbertura = avisoDeAberturaDoPainel(searchParams?.aviso);

  return (
    <MolduraPainel {...moldura} trilha={ficha.razaoSocial}>
      <div className="flex flex-col gap-5">
        <CabecalhoFicha ficha={ficha} voltarPara={voltarPara} hoje={hoje} />

        {/* `min-w-0` nas duas colunas não é enfeite: item de grid nasce com
            `min-width: auto`, e `break-words` **não** reduz a largura de
            conteúdo mínimo de uma palavra longa — só a quebra depois que o
            container já está estreito. Sem isto, um e-mail de 70 caracteres
            empurra a coluna e a página inteira rola na horizontal. Medido em
            390 px: `scrollWidth` 759 contra `clientWidth` 378.

            Duas colunas só a partir de 1280 px, como no canvas (leitura com
            600 px de piso e controles com 340): em 1024 a coluna de leitura
            ficava com 328 px, e o formulário do histórico não cabe nisso. */}
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="order-2 flex min-w-0 flex-col gap-5 xl:order-1">
            {/* As seções de leitura num cartão só, cada uma com a barra de
                seção do canvas. */}
            <div className={cn(CARTAO, 'flex flex-col gap-6 p-5 sm:p-6')}>
              <PainelEmpresa ficha={ficha} />
              <PainelRepresentante ficha={ficha} />
              <PainelContatos ficha={ficha} />
              <PainelCadastro ficha={ficha} />
              <PainelOrigemRegistrada ficha={ficha} />
              <PainelQuestionario visao={questionario} />
            </div>

            {/* O histórico vem logo abaixo da leitura, na coluna larga, como no
                canvas: a descrição de uma reunião tem até 4000 caracteres, e
                na coluna de 340 px dos controles isso viraria uma tira de
                texto. No celular a ordem é a mesma de antes — controles,
                leitura, histórico. */}
            <HistoricoInteressado
              leadId={ficha.id}
              historico={historico}
              resumo={resumo}
              responsaveis={candidatosDeTarefa}
              tokenCsrf={tokenCsrf}
              acoes={{
                registrar: registrarInteracaoDoInteressado,
                mudarStatus: mudarStatusDaTarefa,
                excluir: excluirInteracaoDoInteressado,
              }}
              podeEditar={permissoes.editar}
            />
          </div>

          <div className="order-1 flex min-w-0 flex-col gap-4 xl:order-2">
            <ControlesInteressado
              ficha={ficha}
              responsaveis={responsaveis}
              motivosDePerda={motivos}
              hoje={hoje}
              tokenCsrf={tokenCsrf}
              acoes={{
                moverEtapa: moverEtapaDoInteressado,
                definirPrevisao: definirPrevisaoDoInteressado,
                classificar: classificarInteressado,
                atribuir: atribuirInteressado,
                registrarOrigem: registrarOrigemDoInteressado,
                promover: promoverInteressadoACliente,
                criarProposta: criarPropostaDoInteressado,
              }}
              propostas={propostas}
              permissoes={permissoes}
            />
            <div className={cn(CARTAO, 'p-[18px]')}>
              <PainelHistoricoResponsaveis ficha={ficha} />
            </div>
          </div>
        </div>

        {/* Documentos depois do histórico: quem abre a ficha vem olhar etapa,
            responsável e o que foi conversado; conferir arquivo é tarefa
            própria, e a âncora `#documentos` leva direto a ela — é para onde
            a rota do arquivo devolve quando a abertura é recusada. */}
        {analise ? (
          <DocumentosInteressado
            leadId={ficha.id}
            visao={analise}
            tokenCsrf={tokenCsrf}
            acao={decidirDocumentoDoInteressado}
            avisoDeAbertura={avisoDeAbertura}
          />
        ) : null}
      </div>
    </MolduraPainel>
  );
}
