import { pode } from '@/lib/auth/rbac';
import { PAPEIS_QUE_GERENCIAM_O_PROPRIO_FATOR } from '@/lib/central/seguranca-tipos';
import { podeVerPagamentos, ROTA_PAGAMENTOS_CENTRAL } from '@/lib/central/pagamentos';
import { podeVerDadosDeCobranca, ROTA_COBRANCA_CENTRAL } from '@/lib/central/dados-cobranca';
import { ROTA_SUPORTE_CENTRAL } from '@/lib/suporte/chamados';
import { ROTA_AJUDA_CENTRAL } from '@/lib/suporte/conteudo';
import { podeVerInfraestrutura, ROTA_INFRA_CENTRAL } from '@/lib/central/infraestrutura';
import type { Contexto } from '@/lib/tenant/contexto';
import type { ItemCentral } from './MolduraCentral';

/**
 * Navegação da Central: só o que existe e só o que o perfil abre.
 *
 * As duas regras são as mesmas de `navegacaoDoPainel`, e as duas vêm da seção
 * 14: nada de item para área de fase futura, que seria caminho inventado; nada
 * de item que leva a uma tela de "sem permissão", porque menu que mostra o que
 * a pessoa não pode usar ensina errado o que o sistema faz.
 *
 * Hoje são sete itens. "Início" é o resumo da conta (seção 5.1) e não tem
 * permissão própria: é a raiz da área, e quem entrou na Central entrou nela.
 * "Cadastro" cobre o preenchimento, o acompanhamento e os pedidos de
 * complementação da seção 4.6, e exige `cadastro.ler` — a mesma chave que a
 * biblioteca do cadastro confere (D-278), para que o item não leve a uma recusa.
 * "Minha empresa" são os dados que valem hoje sobre a empresa (seção 5.2), que
 * é coisa diferente do cadastro de admissão: um é o processo de entrada, o
 * outro é a ficha que a empresa mantém em dia depois dele. Mesma permissão,
 * porque é o mesmo dado visto de outro ângulo.
 *
 * "Documentos" é a pasta de arquivos da empresa, com permissão própria (ver
 * abaixo).
 *
 * Faturas, infraestrutura e chamados entram aqui nas tarefas que os
 * construírem, uma por uma.
 */
export function navegacaoDaCentral(
  ctx: Contexto,
  caminhoAtual: string,
  extras: { temSegundoFator?: boolean } = {},
): ItemCentral[] {
  const itens: ItemCentral[] = [{ rotulo: 'Início', href: '/central' }];

  if (pode(ctx, 'cadastro.ler')) {
    itens.push({ rotulo: 'Cadastro', href: '/central/cadastro' });
    itens.push({ rotulo: 'Minha empresa', href: '/central/minha-empresa' });
    // "Contatos" é item próprio, e não um bloco de "Minha empresa": são três
    // formulários independentes, com gravação e remoção por papel, e a pergunta
    // que leva até eles ("quem a Flex procura no financeiro?") é outra.
    itens.push({ rotulo: 'Contatos', href: '/central/contatos' });
  }

  // "Documentos" é a pasta da empresa (seção 5.2, tarefa 4.7), e tem permissão
  // própria: `documento.ler`, a mesma chave que a biblioteca exige. Ela não
  // acompanha `cadastro.ler` — há perfil que vê o cadastro e não vê arquivo, e
  // vice-versa —, então o item está fora do bloco acima de propósito.
  if (pode(ctx, 'documento.ler')) {
    itens.push({ rotulo: 'Documentos', href: '/central/documentos' });
  }

  // "Usuários" é quem tem acesso à Central pela empresa (seção 5.3, tarefa
  // 4.8), com permissão própria: `usuario.ler`, a mesma chave que o serviço
  // exige. Fora do bloco do cadastro de propósito — consulta e técnico vêem o
  // cadastro e **não** vêem a lista de usuários, e o item seguiria o perfil
  // errado se acompanhasse `cadastro.ler`.
  if (pode(ctx, 'usuario.ler')) {
    itens.push({ rotulo: 'Usuários', href: '/central/usuarios' });
  }

  // "Contratos" são os instrumentos apresentados à empresa (seção 5.4, tarefa
  // 4.10), com permissão própria: `contrato.ler`, a mesma chave que a leitura
  // exige. Fica fora do bloco do cadastro porque o financeiro vê contrato e o
  // técnico não — o item seguiria o perfil errado se acompanhasse `cadastro.ler`.
  // Quem aceita é outro recorte ainda (`contrato.aceitar`, do representante
  // legal), e ele não decide o item: ler e aceitar são coisas diferentes.
  if (pode(ctx, 'contrato.ler')) {
    itens.push({ rotulo: 'Contratos', href: '/central/contratos' });
  }

  // "Acesso" é a página dos endereços do ambiente (seção 5.7, tarefa
  // 4.13), com a permissão individual que a própria especificação cita:
  // `acesso_produto.usar`. Quem não a tem não vê o item — a tela existiria para
  // lhe dizer que o perfil não abre o produto, e menu que leva a isso ensina
  // errado o que o sistema faz.
  //
  // Quem **tem** a permissão vê o item mesmo com o ambiente ainda bloqueado, e
  // isso é proposital: a página é onde a empresa descobre o que falta, e
  // esconder o item deixaria a pergunta "e o meu acesso?" sem lugar nenhum
  // para ser respondida.
  if (pode(ctx, 'acesso_produto.usar')) {
    itens.push({ rotulo: 'Acesso', href: '/central/acesso' });
  }

  // "Pagamentos" são as condições da cobrança e, nas tarefas seguintes, as
  // faturas e o cartão (seção 5.5, tarefa 5.3), com permissão própria:
  // `financeiro.ler`, a mesma chave que a leitura exige. Fora do bloco do
  // cadastro de propósito — o técnico da empresa vê o cadastro e não vê valor,
  // e o item seguiria o perfil errado se acompanhasse `cadastro.ler`.
  //
  // O item aparece mesmo sem cobrança vigente: a página é onde a empresa
  // descobre que não há cobrança e por que isso é normal, e esconder o item
  // deixaria a pergunta "o que eu pago?" sem lugar para ser respondida.
  if (podeVerPagamentos(ctx)) {
    itens.push({ rotulo: 'Pagamentos', href: ROTA_PAGAMENTOS_CENTRAL });
  }

  // "Dados de cobrança" são para onde a fatura, a nota e os avisos vão, e quem
  // responde por eles (seção 5.5, tarefa 5.9). Item próprio e não um bloco de
  // "Pagamentos": lá a pergunta é "o que eu pago e quando", aqui é "para onde
  // isso é enviado e emitido" — e esta é a única tela da Central que a empresa
  // **mantém** no assunto financeiro, as outras ela só acompanha.
  //
  // Mesma permissão de leitura de "Pagamentos" (`financeiro.ler`), que é a que
  // a leitura exige: quem vê a fatura vê para onde ela é enviada. Gravar é
  // outro recorte (`pagamento.gerenciar`), e ele não decide o item — a tela
  // existe em leitura para quem não grava, e dizer onde o dado é mantido é
  // justamente o que ela faz por essa pessoa.
  if (podeVerDadosDeCobranca(ctx)) {
    itens.push({ rotulo: 'Dados de cobrança', href: ROTA_COBRANCA_CENTRAL });
  }

  // "Infraestrutura" é a configuração dos ambientes da empresa (seção 5.6,
  // tarefa 6.4), com permissão própria: `infra.ler`, a mesma chave que a
  // leitura exige. Fora do bloco do cadastro de propósito — o técnico da
  // empresa olha ambiente e não edita cadastro, e o item seguiria o perfil
  // errado se acompanhasse `cadastro.ler`.
  //
  // O item aparece mesmo sem configuração registrada: a página é onde a empresa
  // descobre que a infraestrutura ainda não foi provisionada e o que isso quer
  // dizer, e esconder o item deixaria a pergunta "onde o meu sistema roda?" sem
  // lugar para ser respondida.
  if (podeVerInfraestrutura(ctx)) {
    itens.push({ rotulo: 'Infraestrutura', href: ROTA_INFRA_CENTRAL });
  }

  // "Chamados" é o atendimento da empresa no suporte da Flex (seção 5.8, tarefa
  // 6.11), com permissão própria: `suporte.ler`, a mesma chave que a leitura
  // exige. Fora do bloco do cadastro de propósito — o técnico da empresa abre
  // chamado e não edita cadastro, e o item seguiria o perfil errado se
  // acompanhasse `cadastro.ler`.
  //
  // O item aparece mesmo sem chamado nenhum: a página é onde a empresa abre o
  // primeiro, e esconder o item deixaria a pergunta "como falo com o suporte?"
  // sem lugar para ser respondida.
  if (pode(ctx, 'suporte.ler')) {
    itens.push({ rotulo: 'Chamados', href: ROTA_SUPORTE_CENTRAL });
  }

  // "Ajuda" é a base de conhecimento, as perguntas frequentes e os comunicados
  // de manutenção (seção 5.8, dois últimos itens; tarefa 6.14). Mesma permissão
  // de "Chamados" — é o mesmo recorte de suporte, e quem abre chamado é quem
  // procura a resposta antes de abrir um.
  //
  // Item próprio, ao lado de "Chamados" e não dentro dele: a pessoa que chega
  // num dia de indisponibilidade quer ler o comunicado, não abrir atendimento,
  // e essa leitura não pode estar escondida atrás de uma tela de fila.
  if (pode(ctx, 'suporte.ler')) {
    itens.push({ rotulo: 'Ajuda', href: ROTA_AJUDA_CENTRAL });
  }

  // "Segurança" é o segundo fator da **própria** conta (seção 8, tarefa 4.14).
  // Não tem permissão no catálogo, e não deveria ter: permissão é o que um
  // papel pode fazer sobre os dados da empresa, e aqui a pessoa age só sobre a
  // conta dela.
  //
  // Duas razões para o item, e a segunda não é detalhe: o papel pode **ativar**
  // o fator, ou a conta já **tem** um fator ativo. Quem ativou como
  // administrador e depois passou o bastão continua entrando com o segundo
  // fator, e esta é a única tela que o desliga — sem a segunda razão, o item
  // sumia justamente para quem mais precisa dele.
  if (PAPEIS_QUE_GERENCIAM_O_PROPRIO_FATOR.includes(ctx.papel) || extras.temSegundoFator) {
    itens.push({ rotulo: 'Segurança', href: '/central/seguranca' });
  }

  return itens.map((item) => ({
    ...item,
    // A raiz é exata: `startsWith('/central')` marcaria "Início" como página
    // atual em toda tela da área.
    atual:
      item.href === '/central'
        ? caminhoAtual === '/central'
        : caminhoAtual === item.href || caminhoAtual.startsWith(`${item.href}/`),
  }));
}
