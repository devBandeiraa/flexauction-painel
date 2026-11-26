/**
 * Fluxo do envio do cadastro (seção 4.6) do lado do servidor.
 *
 * É a borda entre o botão da tela de revisão e `enviarCadastro`: confere o
 * porteiro de mutação e devolve o estado que a tela desenha. Nenhuma regra de
 * envio mora aqui — protocolo, transição de status, pendências, auditoria e
 * aviso ao representante são do serviço.
 *
 * Duas decisões próprias desta borda:
 *
 * **sucesso não devolve estado, redireciona.** O envio é irreversível e muda a
 * natureza da página: a revisão deixa de ter função no instante em que o
 * cadastro sai. Devolver `{ enviado: true }` deixaria a tela mostrando um
 * formulário que não serve mais, e um recarregar reenviaria o `POST`. Então o
 * servidor manda para o acompanhamento, que é onde o protocolo e a situação
 * moram (D-079).
 *
 * **o clique repetido devolve o protocolo que já existe.** Dois envios não
 * geram dois protocolos — isso é garantido pelo serviço —, e a tela precisa do
 * número para mostrar no aviso em vez de dizer só "já enviado".
 */
import { banco } from '../db/driver.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { enviarCadastro, MENSAGEM_RECUSA_ENVIO, ROTA_ACOMPANHAMENTO } from './envio.ts';
import type { EstadoEnvio } from './estados.ts';

export type { EstadoEnvio } from './estados.ts';

/**
 * Processa o envio e devolve o estado da tela, ou o destino quando dá certo.
 *
 * O redirecionamento não acontece aqui, e sim na Server Action: `redirect()` é
 * de `next/navigation`, e este módulo é propositalmente sem `next/*` para o
 * teste poder chamá-lo sem simular o framework.
 */
export async function processarEnvio(
  dados: FormData,
  tentativa = Date.now(),
): Promise<{ destino: string } | EstadoEnvio> {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) {
    return {
      erro: 'Sua sessão expirou. Entre de novo e confirme o envio outra vez.',
      tentativa,
    };
  }

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'CENTRAL',
      acao: 'api.mutacao',
      identidade: leitura.ctx.userId,
      sessaoId: leitura.sessao.id,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) return { erro: mensagemRecusa(protecao), tentativa };

  const resultado = await enviarCadastro(db, leitura.ctx, {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
  });

  if (resultado.ok) return { destino: ROTA_ACOMPANHAMENTO };

  return {
    erro: MENSAGEM_RECUSA_ENVIO[resultado.motivo],
    ...(resultado.pendencias ? { pendencias: [...resultado.pendencias] } : {}),
    ...(resultado.protocolo ? { protocolo: resultado.protocolo } : {}),
    tentativa,
  };
}

export { ROTA_ACOMPANHAMENTO } from './envio.ts';
