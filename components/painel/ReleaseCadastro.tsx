'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Plus, X } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Selecao } from '@/components/ui/Selecao';
import { cn } from '@/lib/utils';
import { CARTAO, SECAO_APOIO, SECAO_CABECALHO, SECAO_TITULO } from './estilo';
import {
  APOIO_TIPO_RELEASE,
  LIMITES_RELEASE,
  ROTULO_TIPO_RELEASE,
  TIPOS_RELEASE,
} from '@/lib/releases/estados';
import {
  CAMPOS_RELEASE,
  ESTADO_RELEASE_TELA_INICIAL,
  type EstadoReleaseTela,
} from '@/lib/releases/releases-tipos';

export type AcaoRelease = (
  anterior: EstadoReleaseTela,
  dados: FormData,
) => Promise<EstadoReleaseTela>;

/**
 * O cadastro de uma versão nova, no alto da lista (tarefa 6.16, seção 6.9).
 *
 * Fica fechado até alguém pedir, e não é modal: cadastrar versão não precisa
 * interromper nada e a lista atrás é a referência de qual número vem agora —
 * um modal a esconderia justamente quando ela é útil. A publicação **não** está
 * aqui: a versão nasce rascunho, as notas entram na ficha, e publicar é o
 * último passo, com a nota de versão já escrita.
 */
export function ReleaseCadastro({
  acao,
  tokenCsrf,
}: {
  acao: AcaoRelease;
  tokenCsrf: string;
}) {
  const [aberto, setAberto] = React.useState(false);
  const [estado, enviar] = useFormState(acao, ESTADO_RELEASE_TELA_INICIAL);
  const router = useRouter();

  // Gravou: fecha o formulário e relê a lista, para a versão nova aparecer
  // onde ela vai viver, e não como eco do que foi digitado.
  React.useEffect(() => {
    if (!estado.feito) return;
    setAberto(false);
    router.refresh();
  }, [estado.feito, estado.tentativa, router]);

  if (!aberto) {
    return (
      <div className="space-y-3">
        {estado.feito ? <Aviso tom="sucesso">{estado.feito}</Aviso> : null}
        <Botao variante="neutro" onClick={() => setAberto(true)}>
          <Plus aria-hidden className="size-4" />
          Nova versão
        </Botao>
      </div>
    );
  }

  return (
    <section aria-labelledby="rel-nova-titulo" className={cn(CARTAO, 'flex flex-col gap-4 p-5 sm:p-6')}>
      <div className="flex items-start justify-between gap-3">
        <div className={cn(SECAO_CABECALHO, 'min-w-0 flex-nowrap items-start before:mt-0.5')}>
          <div className="min-w-0">
            <h2 id="rel-nova-titulo" className={SECAO_TITULO}>
              Nova versão
            </h2>
            <p className={cn('mt-1 max-w-prose', SECAO_APOIO)}>
              Ela nasce como rascunho. As notas de versão e as atualizações dos clientes entram na
              ficha dela.
            </p>
          </div>
        </div>
        <Botao variante="fantasma" onClick={() => setAberto(false)}>
          <X aria-hidden className="size-4" />
          Fechar
        </Botao>
      </div>

      {estado.erro ? (
        <Aviso tom="erro" titulo="A gravação não passou">
          {estado.erro}
        </Aviso>
      ) : null}

      <form action={enviar} className="space-y-4">
        <input type="hidden" name={CAMPOS_RELEASE.csrf} value={tokenCsrf} />

        <div className="grid gap-4 sm:grid-cols-2">
          <Campo
            // O foco vai para cá quando o formulário abre: quem clicou em
            // "Nova versão" já está indo digitar o número.
            autoFocus
            id="rel-versao"
            name={CAMPOS_RELEASE.versao}
            rotulo="Número da versão"
            ajuda="Como a equipe a chama, por exemplo 2.4.0."
            maxLength={LIMITES_RELEASE.versaoMax}
            defaultValue={estado.valores?.[CAMPOS_RELEASE.versao] ?? ''}
            erro={estado.campos?.[CAMPOS_RELEASE.versao]}
            autoComplete="off"
            required
          />
          <Selecao
            id="rel-tipo"
            name={CAMPOS_RELEASE.tipo}
            rotulo="Tamanho da mudança"
            opcoes={TIPOS_RELEASE.map((tipo) => ({
              valor: tipo,
              rotulo: `${ROTULO_TIPO_RELEASE[tipo]} — ${APOIO_TIPO_RELEASE[tipo]}`,
            }))}
            // Sem `vazio`: a opção vazia é renderizada `disabled`, e o
            // navegador a pula ao escolher a seleção inicial — o seletor
            // mandaria a primeira opção de verdade sem a pessoa tocar nele
            // (D-B60). Aqui o padrão explícito é `CORRECAO`, o mais
            // conservador, e a pessoa troca quando a versão é maior.
            defaultValue={estado.valores?.[CAMPOS_RELEASE.tipo] ?? 'CORRECAO'}
            erro={estado.campos?.[CAMPOS_RELEASE.tipo]}
            required
          />
        </div>

        <AreaTexto
          id="rel-resumo"
          name={CAMPOS_RELEASE.resumo}
          rotulo="Resumo"
          ajuda="Uma linha sobre o que esta versão entrega. Aparece na lista."
          rows={2}
          limite={LIMITES_RELEASE.resumoMax}
          maxLength={LIMITES_RELEASE.resumoMax}
          defaultValue={estado.valores?.[CAMPOS_RELEASE.resumo] ?? ''}
          erro={estado.campos?.[CAMPOS_RELEASE.resumo]}
        />

        <AreaTexto
          id="rel-rollback"
          name={CAMPOS_RELEASE.rollback}
          rotulo="Estratégia de rollback"
          ajuda="Como voltar atrás se a atualização falhar. É o que a equipe segue na madrugada."
          rows={3}
          limite={LIMITES_RELEASE.rollbackMax}
          maxLength={LIMITES_RELEASE.rollbackMax}
          defaultValue={estado.valores?.[CAMPOS_RELEASE.rollback] ?? ''}
          erro={estado.campos?.[CAMPOS_RELEASE.rollback]}
        />

        <Enviar />
      </form>
    </section>
  );
}

function Enviar() {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" carregando={pending} rotuloCarregando="Cadastrando a versão">
      Cadastrar versão
    </Botao>
  );
}
