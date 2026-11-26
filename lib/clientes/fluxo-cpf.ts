/**
 * Borda de servidor da revelação do CPF do representante (tarefa 3.9b).
 *
 * A regra já existe em `cpf-representante.ts`, testada: duas permissões
 * (`cliente.ler` para ver a tela e `documento.sensivel.ler` para ver o número),
 * escopo `FLEX`, isolamento pelo repositório e a trilha gravada **antes** de o
 * número ser devolvido. Daqui saem só a costura e a tradução: sessão do Painel e
 * par cookie/campo de CSRF vêm de `lib/painel/porteiro.ts`, o campo do
 * formulário vira a entrada da regra, e o resultado vira o que a tela mostra.
 *
 * ---------------------------------------------------------------------------
 * Por que esta borda é diferente de todas as outras do Painel
 * ---------------------------------------------------------------------------
 * Ela é a única cuja **resposta de sucesso é um dado pessoal**. As outras
 * devolvem "gravado" e a tela relê a página; aqui a tela não relê nada, porque
 * reler a página não traria o número — ele nunca entra no payload dela (D-169).
 * Então o número volta na resposta da ação, para o componente que a pediu, e
 * desaparece quando a página é recarregada.
 *
 * Duas consequências práticas:
 *
 *  - **não há `router.refresh()`** depois do sucesso. Releitura aqui apagaria a
 *    resposta e a trilha teria registrado uma leitura que a pessoa não viu;
 *  - **a recusa não distingue "não existe" de "não é seu"**. `cliente_inexistente`
 *    cobre empresa excluída e id de outra ponta do banco com a mesma frase,
 *    porque separar os casos conta quais ids existem (mesmo critério da 404 da
 *    rota).
 *
 * Esta borda **não** usa `borda-painel.ts`: aquela confere permissão de lead e
 * confirma um lead no caminho, e aqui o alvo é a organização. Usa o porteiro cru
 * de `lib/painel/porteiro.ts`, como `fluxo-catalogo.ts`.
 */
import { pode } from '../auth/rbac.ts';
import { abrirPorteiroDoPainel } from '../painel/porteiro.ts';
import {
  PERMISSAO_CPF,
  mensagemSemCpf,
  revelarCpfDoRepresentante,
} from './cpf-representante.ts';
import { CAMPO_CPF, type EstadoCpf } from './estados-cpf.ts';

export type { EstadoCpf } from './estados-cpf.ts';

/**
 * Duas frases, e não uma: quem não abre a ficha e quem abre a ficha sem ver o
 * número precisam pedir coisas diferentes ao administrador. Mensagem genérica
 * de "sem permissão" manda a pessoa pedir a permissão errada — defeito real já
 * corrigido uma vez em `borda-painel.ts`.
 */
export const MENSAGEM_SEM_ACESSO_A_CLIENTES =
  'Seu perfil não inclui a permissão de ver clientes. Fale com um administrador master.';

export const MENSAGEM_SEM_PERMISSAO_CPF =
  'Seu perfil não inclui a permissão de ver documento sensível, que é a que abre o CPF do ' +
  'representante. Fale com um administrador master.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor.trim() : '';
}

/**
 * Revela o CPF do representante da empresa e registra a leitura.
 *
 * `tentativa` tem valor padrão para a tela não precisar passá-lo, e é o que faz
 * o leitor de tela reanunciar a resposta quando ela repete — duas revelações
 * seguidas devolvem o mesmo número, e sem isso a segunda não é anunciada.
 */
export async function processarRevelacaoDeCpf(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoCpf> {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, tentativa };

  const { db, ctx, contexto } = porteiro;

  // As duas permissões conferidas aqui para a tela dizer **qual** falta, e de
  // novo dentro de `revelarCpfDoRepresentante`, que é onde a garantia mora.
  if (!pode(ctx, 'cliente.ler')) {
    return { erro: MENSAGEM_SEM_ACESSO_A_CLIENTES, tentativa };
  }
  if (!pode(ctx, PERMISSAO_CPF)) {
    return { erro: MENSAGEM_SEM_PERMISSAO_CPF, tentativa };
  }

  const organizacao = texto(dados, CAMPO_CPF.organizacao);
  if (organizacao === '') {
    return { erro: 'Não entendemos de que empresa era o pedido. Recarregue a ficha.', tentativa };
  }

  const resultado = revelarCpfDoRepresentante(
    db,
    ctx,
    { organizacao },
    { ator: contexto.ator, origem: contexto.origem, de: 'FICHA_CLIENTE' },
  );

  if (!resultado.ok) return { erro: mensagemSemCpf(resultado.motivo), tentativa };

  return { cpf: resultado.formatado, tentativa };
}
