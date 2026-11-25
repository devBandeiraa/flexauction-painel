/**
 * Adaptador de desenvolvimento da porta de WhatsApp.
 *
 * Não envia nada. Guarda o que teria saído numa caixa em memória, que o teste
 * inspeciona, e recusa iniciar com `NODE_ENV=production`: deploy que esquecer
 * de trocar `WHATSAPP_ADAPTADOR` falha ao subir, em vez de prometer aviso que
 * nunca chega.
 *
 * O log leva telefone, modelo e etiqueta, e não leva os parâmetros: eles
 * carregam protocolo e nome, e log não é lugar de dado de cliente que não
 * precisa estar lá.
 */
import { log } from '../../log.ts';
import { novoId } from '../../dominio/id.ts';
import { recusarEmProducao } from '../porta.ts';
import {
  CanalWhatsAppDesligadoError,
  normalizarTelefoneWhatsApp,
  validarMensagemWhatsApp,
  type MensagemWhatsApp,
  type PortaWhatsApp,
  type ResultadoWhatsApp,
} from './porta.ts';

export const VARIAVEL_ADAPTADOR = 'WHATSAPP_ADAPTADOR';
export const INTEGRACAO = 'WhatsApp';

export type EnvioWhatsAppRegistrado = {
  resultado: ResultadoWhatsApp;
  mensagem: MensagemWhatsApp;
};

export type PortaWhatsAppDev = PortaWhatsApp & {
  caixaDeSaida(): readonly EnvioWhatsAppRegistrado[];
  porEtiqueta(etiqueta: string): readonly EnvioWhatsAppRegistrado[];
  limpar(): void;
};

export function criarPortaWhatsAppDev(opcoes?: { ativo?: boolean }): PortaWhatsAppDev {
  recusarEmProducao(INTEGRACAO, VARIAVEL_ADAPTADOR);

  const caixa: EnvioWhatsAppRegistrado[] = [];
  const porChave = new Map<string, ResultadoWhatsApp>();
  const ativo = opcoes?.ativo ?? false;

  return {
    adaptador: 'dev',
    realizaOperacaoReal: false,
    ativo,

    async enviar(mensagem: MensagemWhatsApp): Promise<ResultadoWhatsApp> {
      // A trava vem antes da validação: canal desligado não deve nem olhar a
      // mensagem, e quem chama erraria em silêncio se isso passasse.
      if (!ativo) throw new CanalWhatsAppDesligadoError();
      validarMensagemWhatsApp(mensagem);

      const chave = mensagem.chaveIdempotencia;
      if (chave) {
        const anterior = porChave.get(chave);
        if (anterior) return { ...anterior, repetido: true };
      }

      const resultado: ResultadoWhatsApp = {
        id: novoId('wpp'),
        adaptador: 'dev',
        enviadoEm: new Date().toISOString(),
        repetido: false,
      };
      if (chave) porChave.set(chave, resultado);
      caixa.push({ resultado, mensagem });

      log.info('whatsapp.simulado', {
        envioId: resultado.id,
        etiqueta: mensagem.etiqueta,
        modelo: mensagem.modelo,
        telefone: normalizarTelefoneWhatsApp(mensagem.telefone),
        aviso: 'adaptador de desenvolvimento: nenhuma mensagem foi enviada de verdade',
      });

      return resultado;
    },

    caixaDeSaida: () => caixa,
    porEtiqueta: (etiqueta) => caixa.filter((e) => e.mensagem.etiqueta === etiqueta),
    limpar: () => {
      caixa.length = 0;
      porChave.clear();
    },
  };
}
