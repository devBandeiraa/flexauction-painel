/**
 * Adaptador de desenvolvimento da porta de e-mail.
 *
 * Não envia nada. Guarda a mensagem numa caixa de saída em memória, que o teste
 * inspeciona e a tela de desenvolvimento pode exibir, e grava um arquivo em
 * `var/emails/` fora de teste, para que a pessoa que desenvolve clique no link
 * de confirmação sem precisar de servidor de e-mail.
 *
 * Duas regras importam aqui:
 *
 *  * recusa iniciar com `NODE_ENV=production`. Um deploy que esquecer de trocar
 *    `EMAIL_ADAPTADOR` falha ao subir, em vez de engolir e-mail de cobrança;
 *  * **não registra o corpo no log.** O corpo carrega link com token de
 *    confirmação e de redefinição de senha, e a seção 8 proíbe token em log. O
 *    log leva destinatário, assunto e etiqueta; o corpo fica no arquivo local.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ambiente } from '../../config/ambiente.ts';
import { log } from '../../log.ts';
import { novoId } from '../../dominio/id.ts';
import { recusarEmProducao } from '../porta.ts';
import {
  destinatarios,
  validarMensagem,
  type Mensagem,
  type PortaEmail,
  type ResultadoEnvio,
} from './porta.ts';

export const VARIAVEL_ADAPTADOR = 'EMAIL_ADAPTADOR';
export const INTEGRACAO = 'e-mail transacional';

export type EnvioRegistrado = { resultado: ResultadoEnvio; mensagem: Mensagem };

export type PortaEmailDev = PortaEmail & {
  /** Tudo o que teria sido enviado, na ordem. */
  caixaDeSaida(): readonly EnvioRegistrado[];
  /** Envios de uma etiqueta, ex.: `senha.reset`. */
  porEtiqueta(etiqueta: string): readonly EnvioRegistrado[];
  /** Último envio para um endereço. */
  ultimoPara(email: string): EnvioRegistrado | undefined;
  limpar(): void;
};

export function criarPortaEmailDev(opcoes?: { pasta?: string }): PortaEmailDev {
  recusarEmProducao(INTEGRACAO, VARIAVEL_ADAPTADOR);

  const caixa: EnvioRegistrado[] = [];
  const porChave = new Map<string, ResultadoEnvio>();
  const pasta = opcoes?.pasta ?? join('var', 'emails');

  function gravarArquivo(id: string, mensagem: Mensagem): string | null {
    // Em teste, nada de tocar o disco: a caixa em memória basta.
    if (ambiente() === 'test') return null;
    try {
      mkdirSync(pasta, { recursive: true });
      const caminho = join(pasta, `${id}.txt`);
      const lista = destinatarios(mensagem)
        .map((d) => (d.nome ? `${d.nome} <${d.email}>` : d.email))
        .join(', ');
      writeFileSync(
        caminho,
        [
          `Para: ${lista}`,
          `Assunto: ${mensagem.assunto}`,
          `Etiqueta: ${mensagem.etiqueta}`,
          mensagem.responderPara ? `Responder-para: ${mensagem.responderPara}` : '',
          '',
          mensagem.texto,
        ]
          .filter((l) => l !== '')
          .join('\n'),
        'utf8',
      );
      return caminho;
    } catch {
      // Falha de disco não derruba o fluxo de cadastro em desenvolvimento.
      return null;
    }
  }

  return {
    adaptador: 'dev',
    realizaOperacaoReal: false,

    async enviar(mensagem: Mensagem): Promise<ResultadoEnvio> {
      validarMensagem(mensagem);

      const chave = mensagem.chaveIdempotencia;
      if (chave) {
        const anterior = porChave.get(chave);
        if (anterior) return { ...anterior, repetido: true };
      }

      const resultado: ResultadoEnvio = {
        id: novoId('eml'),
        adaptador: 'dev',
        enviadoEm: new Date().toISOString(),
        repetido: false,
      };
      if (chave) porChave.set(chave, resultado);
      caixa.push({ resultado, mensagem });

      const arquivo = gravarArquivo(resultado.id, mensagem);
      log.info('email.simulado', {
        envioId: resultado.id,
        etiqueta: mensagem.etiqueta,
        assunto: mensagem.assunto,
        destinatarios: destinatarios(mensagem).map((d) => d.email),
        arquivo,
        aviso: 'adaptador de desenvolvimento: nenhum e-mail foi enviado de verdade',
      });

      return resultado;
    },

    caixaDeSaida: () => caixa,
    porEtiqueta: (etiqueta) => caixa.filter((e) => e.mensagem.etiqueta === etiqueta),
    ultimoPara: (email) =>
      [...caixa]
        .reverse()
        .find((e) => destinatarios(e.mensagem).some((d) => d.email === email)),
    limpar: () => {
      caixa.length = 0;
      porChave.clear();
    },
  };
}
