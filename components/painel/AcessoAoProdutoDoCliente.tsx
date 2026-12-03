'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Botao } from '@/components/ui/Botao';
import { Aviso } from '@/components/ui/Aviso';
import { Campo } from '@/components/ui/Campo';
import { Radio } from '@/components/ui/Radio';
import { Etiqueta } from '@/components/ui/Etiqueta';
import {
  CAMPO_ACESSO_PRODUTO,
  DESTINOS_DO_PRODUTO,
  ESTADO_ACESSO_PRODUTO_INICIAL,
  LIMITE_URL_PRODUTO,
  type EstadoAcessoProduto,
} from '@/lib/produto/acesso-tipos';
import type { FichaDeAcesso } from '@/lib/produto/acesso-produto';
import { cn } from '@/lib/utils';
import {
  CARTAO,
  NOTA,
  SECAO_APOIO,
  SECAO_CABECALHO,
  SECAO_TITULO,
  TEXTO_APOIO,
} from './estilo';

export type AcaoAcessoProduto = (
  anterior: EstadoAcessoProduto,
  dados: FormData,
) => Promise<EstadoAcessoProduto>;

export type AcessoAoProdutoDoClienteProps = {
  ficha: FichaDeAcesso;
  tokenCsrf: string;
  acao: AcaoAcessoProduto;
  /** `infra.editar`. Sem ela o cartão fica em leitura e diz o que falta. */
  pode: boolean;
};

/**
 * Cadastrar os endereços e liberar o acesso ao produto (seção 5.7; tarefa 4.13).
 *
 * Fica em largura inteira na ficha, e não na coluna estreita: são cinco URLs, e
 * URL de 90 caracteres numa coluna de 23rem vira uma tira ilegível.
 *
 * ---------------------------------------------------------------------------
 * O que a tela diz antes do clique
 * ---------------------------------------------------------------------------
 * Liberar aqui **não** é a única condição do acesso: a empresa também precisa
 * de estado que não barre o produto, e a pessoa precisa da permissão
 * individual. O cartão diz quando o estado da conta ainda barra, porque liberar
 * nessa situação produziria uma liberação que a Central continuaria recusando —
 * e quem clicou acharia que entregou acesso.
 *
 * Nenhum campo de usuário, senha ou token: a tabela não tem onde guardar isso
 * e esta tela não oferece onde digitá-lo (seção 5.7, seção 8). Quem precisa de
 * credencial a cria na aplicação de destino.
 */
export function AcessoAoProdutoDoCliente({
  ficha,
  tokenCsrf,
  acao,
  pode,
}: AcessoAoProdutoDoClienteProps) {
  const [estado, setEstado] = React.useState<EstadoAcessoProduto>(ESTADO_ACESSO_PRODUTO_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const [liberacao, setLiberacao] = React.useState(ficha.liberacao);
  const formulario = React.useRef<HTMLFormElement>(null);
  const roteador = useRouter();

  // Depois de gravar, a releitura manda no rádio: sem isto a escolha da tela
  // ficaria à frente do que o banco guarda, e a próxima gravação mandaria um
  // valor que a pessoa não escolheu de novo.
  React.useEffect(() => {
    setLiberacao(ficha.liberacao);
  }, [ficha.liberacao]);

  async function enviar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    setEnviando(true);

    const dados = new FormData(evento.currentTarget);
    dados.set('_csrf', tokenCsrf);
    dados.set(CAMPO_ACESSO_PRODUTO.organizacao, ficha.organizacaoId);

    try {
      const resposta = await acao(estado, dados);
      setEstado(resposta ?? { salvo: true, tentativa: Date.now() });
      setEnviando(false);

      // Recusou um campo: leva o foco até ele. Sem isto o foco fica no botão,
      // e o endereço recusado pode estar acima da área visível — em 320 px o
      // primeiro campo fica 400 px acima do botão de gravar.
      const recusado = resposta?.campos ? Object.keys(resposta.campos)[0] : null;
      if (recusado) {
        const campo = formulario.current?.querySelector<HTMLElement>(`[name="${recusado}"]`);
        campo?.focus();
        campo?.scrollIntoView({ block: 'center' });
      }
      // Relê também na recusa: recusa aqui costuma ser tela velha, e a
      // releitura traz a ficha de agora. O aviso de erro fica.
      roteador.refresh();
    } catch {
      setEstado({
        erro:
          'A requisição não chegou ao servidor: a conexão falhou no caminho. Confira a internet e ' +
          'tente de novo — nada foi gravado.',
        tentativa: Date.now(),
      });
      setEnviando(false);
    }
  }

  const liberado = ficha.liberacao === 'LIBERADO';

  return (
    // Cartão próprio com a seção do canvas dentro (no canvas, "Acesso ao
    // sistema de leilões" é uma `.sec` com os endereços em duas colunas).
    <section className={cn(CARTAO, 'p-5 sm:p-6')}>
      <div className={SECAO_CABECALHO}>
        <h2 className={SECAO_TITULO}>Acesso ao sistema de leilões</h2>
        <Etiqueta
          tom={liberado ? 'sucesso' : 'neutro'}
          descricao={
            liberado
              ? 'A liberação do ambiente está concedida'
              : 'A liberação do ambiente não foi concedida'
          }
        >
          {liberado ? 'Liberado' : 'Bloqueado'}
        </Etiqueta>
      </div>
      <p className={cn('mt-1.5 max-w-[72ch]', SECAO_APOIO)}>
        Os endereços que a empresa vê na Central. Cada alteração entra na trilha de auditoria, com
        autor, data, valor anterior e valor novo. Nenhuma credencial é guardada aqui.
      </p>

      {ficha.liberadoEm ? (
        <p className={cn('mt-2', NOTA)}>
          Última liberação em {ficha.liberadoEm}
          {ficha.liberadoPor ? `, por ${ficha.liberadoPor}` : ''}.
        </p>
      ) : null}

      {/* As outras duas condições, como estão agora. Dito antes do formulário
          porque muda o que liberar significa nesta empresa. */}
      {ficha.estadoBarra ? (
        <div className="mt-3">
          <Aviso tom="alerta" titulo="A Central vai continuar barrando o acesso">
            Esta conta está em “{ficha.rotuloEstado}”, e só “Ativo” não barra o produto (seção 7).
            Liberar aqui é necessário e não é suficiente. Vale cadastrar os endereços desde já: o
            acesso aparece para a empresa quando as três condições valerem.
          </Aviso>
        </div>
      ) : null}

      {!pode ? (
        <div className="mt-4 space-y-3">
          <p className={TEXTO_APOIO}>
            Cadastrar endereço e liberar acesso exige a permissão de editar infraestrutura, que o
            seu perfil não tem.
          </p>
          {/* Duas colunas no desktop, como os endereços no canvas: cada um é
              uma linha de rótulo sobre o valor, separada por borda em cima. */}
          <dl className="grid gap-x-5 lg:grid-cols-2">
            {DESTINOS_DO_PRODUTO.map((destino) => (
              <div key={destino.chave} className="min-w-0 border-t border-fx-border py-2.5">
                <dt className="text-[12px] font-medium leading-4 text-fx-text-2">{destino.titulo}</dt>
                <dd className="mt-0.5 break-all font-mono text-[12px] leading-[18px] text-fx-text-1">
                  {ficha.urls[destino.chave] || '—'}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <form ref={formulario} onSubmit={enviar} noValidate className="mt-4 space-y-4">
          {/* Duas colunas no desktop para os cinco endereços: o rótulo é curto
              e o campo é largo, e uma coluna só deixaria 40rem de vazio à
              direita em 1440 px. */}
          {/* `items-end`: o `Campo` põe a ajuda entre o rótulo e a caixa, e
              ajudas de tamanhos diferentes desalinhariam as caixas da linha. */}
          <fieldset className="grid items-end gap-3.5 lg:grid-cols-2" disabled={enviando}>
            <legend className="sr-only">Endereços do ambiente</legend>
            {DESTINOS_DO_PRODUTO.map((destino) => (
              <Campo
                key={destino.chave}
                id={`acesso-${destino.chave}`}
                name={CAMPO_ACESSO_PRODUTO[destino.campo]}
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                maxLength={LIMITE_URL_PRODUTO}
                rotulo={destino.titulo}
                ajuda={destino.essencial ? 'Obrigatório para liberar.' : 'Opcional.'}
                placeholder="https://"
                defaultValue={ficha.urls[destino.chave]}
                erro={estado.campos?.[CAMPO_ACESSO_PRODUTO[destino.campo]] ?? null}
              />
            ))}
          </fieldset>

          <fieldset className="space-y-2.5 [&_label]:-my-1 [&_label]:py-1.5" disabled={enviando}>
            <legend className="text-[12px] font-medium leading-4 text-fx-text-1">
              Liberação do ambiente
            </legend>
            <Radio
              id="acesso-bloqueado"
              name={CAMPO_ACESSO_PRODUTO.liberacao}
              value="BLOQUEADO"
              checked={liberacao === 'BLOQUEADO'}
              onChange={() => setLiberacao('BLOQUEADO')}
            >
              <span className="block">Bloqueado</span>
              <span className={cn('block', NOTA)}>
                A Central não mostra nenhum endereço, nem para quem administra a conta.
              </span>
            </Radio>
            <Radio
              id="acesso-liberado"
              name={CAMPO_ACESSO_PRODUTO.liberacao}
              value="LIBERADO"
              checked={liberacao === 'LIBERADO'}
              onChange={() => setLiberacao('LIBERADO')}
            >
              <span className="block">Liberado</span>
              <span className={cn('block', NOTA)}>
                Confirma que a implantação terminou. Requer o painel administrativo e o site
                público preenchidos.
              </span>
            </Radio>
          </fieldset>

          {estado.erro ? (
            <Aviso tom="erro" urgente key={estado.tentativa}>
              {estado.erro}
            </Aviso>
          ) : estado.salvo ? (
            <Aviso tom={estado.liberou ? 'sucesso' : 'informacao'} key={estado.tentativa}>
              {estado.alterados && estado.alterados.length > 0
                ? `Gravado e registrado na trilha: ${estado.alterados.join(', ')}.`
                : 'Nada estava diferente, e nada foi alterado.'}
              {estado.liberou
                ? ' O acesso está liberado desta ponta.'
                : estado.bloqueou
                  ? ' O acesso voltou a ser bloqueado.'
                  : ''}
            </Aviso>
          ) : null}

          <Botao type="submit" carregando={enviando} rotuloCarregando="Gravando">
            Gravar o acesso
          </Botao>
        </form>
      )}
    </section>
  );
}
