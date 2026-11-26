'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Send } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { ESTADO_ENVIO_INICIAL, type EstadoEnvio } from '@/lib/cadastro/estados';

export type AcaoEnvio = (anterior: EstadoEnvio, dados: FormData) => Promise<EstadoEnvio>;

export type FormularioEnvioProps = {
  acao: AcaoEnvio;
  tokenCsrf: string;
  /** `false` quando ainda falta alguma coisa: o botão fica inerte, não escondido. */
  podeEnviar: boolean;
};

/**
 * O botão que envia o cadastro para análise (seção 4.6).
 *
 * Três decisões de comportamento:
 *
 *  * **o botão não desaparece quando falta algo.** Ele fica inerte por
 *    `aria-disabled`, e não por `disabled`: continua alcançável pelo teclado e,
 *    apertado, diz o que falta em vez de não responder. Botão escondido deixa a
 *    pessoa procurando o que nunca estava lá;
 *  * **nenhuma confirmação em janela.** O envio é irreversível, mas a tela
 *    inteira **é** a confirmação: ela mostra tudo o que vai ser enviado. Uma
 *    segunda caixa perguntando "tem certeza?" em cima de uma página de revisão
 *    só ensina a clicar sem ler;
 *  * **o sucesso não volta para cá.** O servidor redireciona para o
 *    acompanhamento, então o estado de sucesso não existe neste componente — o
 *    que existe é o botão em carregamento até a página trocar.
 */
export function FormularioEnvio({ acao, tokenCsrf, podeEnviar }: FormularioEnvioProps) {
  const [estado, setEstado] = React.useState<EstadoEnvio>(ESTADO_ENVIO_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const roteador = useRouter();

  async function enviar() {
    if (enviando) return;
    if (!podeEnviar) {
      setEstado({
        erro: 'Ainda falta alguma coisa antes de enviar. Veja a lista acima do botão.',
        tentativa: Date.now(),
      });
      return;
    }

    setEnviando(true);
    const dados = new FormData();
    dados.set('_csrf', tokenCsrf);
    try {
      const resposta = await acao(estado, dados);

      // Quando o envio passa, a ação **redireciona**, e o cliente não recebe
      // estado nenhum: a promessa resolve `undefined` enquanto a navegação já
      // está a caminho. Guardar esse `undefined` quebrava a tela no render
      // seguinte — foi assim que o primeiro envio pelo navegador terminou em
      // tela branca, com o cadastro enviado do lado do servidor.
      if (!resposta) return;

      setEstado(resposta);
      // Chegou resposta: o envio **não** aconteceu. Recarregar o estado da
      // página, porque a lista de pendências pode ter mudado no servidor.
      setEnviando(false);
      roteador.refresh();
    } catch {
      setEstado({
        erro:
          'Não foi possível enviar o cadastro: a conexão falhou antes de chegar ao servidor. ' +
          'Confira a internet e tente de novo — nada foi enviado.',
        tentativa: Date.now(),
      });
      setEnviando(false);
    }
  }

  return (
    <form
      onSubmit={(evento) => {
        evento.preventDefault();
        void enviar();
      }}
      className="space-y-4"
      noValidate
    >
      <input type="hidden" name="_csrf" value={tokenCsrf} />

      {estado.erro ? (
        <Aviso key={`erro-${estado.tentativa}`} tom="alerta" urgente>
          {estado.erro}
          {estado.protocolo ? (
            <>
              {' '}
              Protocolo <span className="font-semibold tabular-nums">{estado.protocolo}</span>.
            </>
          ) : null}
          {estado.pendencias && estado.pendencias.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {estado.pendencias.map((pendencia) => (
                <li key={pendencia.chave}>
                  {pendencia.descricao}{' '}
                  <Link href={pendencia.rota}>Corrigir este passo</Link>
                </li>
              ))}
            </ul>
          ) : null}
        </Aviso>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Botao
          type="submit"
          tamanho="lg"
          carregando={enviando}
          rotuloCarregando="Enviando o cadastro"
          aria-disabled={podeEnviar ? undefined : true}
          // Esmaecido para dizer "não agora" de relance, e ainda assim
          // clicável: é o clique que explica o que falta.
          className={podeEnviar ? undefined : 'opacity-60'}
        >
          <Send className="h-4 w-4" aria-hidden="true" />
          Enviar cadastro para análise
        </Botao>
        <p className="max-w-[44ch] text-xs leading-relaxed text-muted">
          Depois do envio você recebe um protocolo por e-mail e acompanha a situação aqui na
          Central. Os dados ficam em leitura enquanto a análise corre.
        </p>
      </div>
    </form>
  );
}
