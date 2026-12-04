import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ChevronRight, LogOut } from 'lucide-react';
import { SinoDaArea } from '@/components/notificacoes/SinoDaArea';
import { BotaoDoMenu, GavetaDoMenu, MenuLateral } from './MenuLateral';
import { GRUPOS_NAVEGACAO, type ItemNavegacao } from './navegacao-tipos';

export type { GrupoNavegacao, IconeNavegacao, ItemNavegacao } from './navegacao-tipos';

export type MolduraPainelProps = {
  /** Nome de quem está trabalhando, e o papel, no pé do menu lateral. */
  usuario: { nome: string; papel: string };
  /** Só o que existe. Área de fase futura não entra como item desligado. */
  navegacao: readonly ItemNavegacao[];
  acaoSair: (dados: FormData) => Promise<void>;
  tokenCsrf: string;
  /**
   * Caminho da tela atual. Só o sino de notificações usa: a navegação já
   * recebe o seu `atual` por item, de `navegacaoDoPainel`.
   */
  caminhoAtual?: string;
  /**
   * Último passo da trilha da barra superior, quando a tela é uma ficha ou
   * subtela de um item do menu (o nome do interessado, por exemplo). Sem ele,
   * a trilha termina no item do menu.
   */
  trilha?: string;
  children: React.ReactNode;
};

/**
 * Moldura do Painel Administrativo: menu lateral, barra superior, conteúdo e
 * rodapé, iguais em todas as telas.
 *
 * O menu lista **apenas o que está construído** e o que o papel abre — a lista
 * vem de `navegacaoDoPainel`, e a moldura só a desenha. Item desligado para
 * fase futura seria promessa na interface, e a seção 14 proíbe dado e caminho
 * inventados.
 */
export function MolduraPainel({
  usuario,
  navegacao,
  acaoSair,
  tokenCsrf,
  caminhoAtual,
  trilha,
  children,
}: MolduraPainelProps) {
  return (
    <GavetaDoMenu>
      <div className="flex min-h-dvh bg-fx-bg">
        <MenuLateral
          itens={navegacao}
          topo={<AssinaturaDoPainel />}
          rodape={<QuemEsta usuario={usuario} acaoSair={acaoSair} tokenCsrf={tokenCsrf} />}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          {/* A barra acompanha a rolagem: numa fila de 25 linhas, voltar ao
              topo para chegar ao sino é atrito sem motivo. */}
          <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-3 border-b border-fx-border bg-fx-surface px-4 sm:px-7">
            <BotaoDoMenu />
            <Trilha navegacao={navegacao} trilha={trilha} />
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <SinoDaArea area="PAINEL" caminhoAtual={caminhoAtual} />
            </div>
          </header>

          <main className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-7">{children}</main>

          <footer className="border-t border-fx-border px-4 py-4 sm:px-7">
            <p className="text-[12px] leading-4 text-fx-text-2">
              Uso interno da Flex Auction. Toda consulta e alteração aqui é registrada na trilha de
              auditoria.
            </p>
          </footer>
        </div>
      </div>
    </GavetaDoMenu>
  );
}

/** Símbolo e nome da marca na versão para fundo escuro, no topo do menu. */
function AssinaturaDoPainel() {
  return (
    <Link
      href="/admin"
      aria-label="Painel Administrativo da FlexAuction"
      className="inline-flex min-h-9 items-center gap-2 rounded-fx-md"
    >
      <Image
        src="/marca/simbolo-flexauction.svg"
        alt=""
        width={26}
        height={28}
        priority
        unoptimized
      />
      <span className="text-[17px] font-extrabold leading-none tracking-[-0.3px] text-white">
        FlexAuction
      </span>
    </Link>
  );
}

function iniciais(nome: string): string {
  const letras = nome
    .split(/\s+/)
    .map((parte) => parte.match(/\p{L}/u)?.[0] ?? '')
    .filter(Boolean);
  return letras.slice(0, 2).join('').toUpperCase() || '—';
}

/** Pé do menu: quem está trabalhando, com qual papel, e o "Sair". */
function QuemEsta({
  usuario,
  acaoSair,
  tokenCsrf,
}: {
  usuario: MolduraPainelProps['usuario'];
  acaoSair: MolduraPainelProps['acaoSair'];
  tokenCsrf: string;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2.5 border-t border-fx-sidebar-divider py-3 pl-4 pr-3">
      {/* Magenta sólido, e não o gradiente: as iniciais são texto, e o branco
          sobre a ponta laranja do gradiente fica em 2,35:1. */}
      <span
        aria-hidden="true"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-fx-pill bg-fx-brand-magenta text-[12px] font-bold leading-none text-white"
      >
        {iniciais(usuario.nome)}
      </span>
      {/* O nome vai até 120 caracteres (`TEXT` no banco): sem truncar, ele
          empurraria o botão de sair para fora do menu. */}
      <span className="min-w-0 flex-1">
        <span
          className="block truncate text-[13px] font-semibold leading-[18px] text-white"
          title={usuario.nome}
        >
          {usuario.nome}
        </span>
        <span className="block truncate text-[11px] leading-[14px] text-fx-sidebar-text">
          {usuario.papel}
        </span>
      </span>
      <form action={acaoSair}>
        <input type="hidden" name="_csrf" value={tokenCsrf} />
        <button
          type="submit"
          aria-label="Sair"
          title="Sair"
          className="inline-flex h-9 w-9 items-center justify-center rounded-fx-md text-fx-sidebar-text transition-colors duration-150 hover:bg-fx-sidebar-active hover:text-white"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}

type Passo = { rotulo: string; href?: string; atual?: boolean };

/**
 * Trilha da barra superior: grupo do menu, item e, numa ficha, o nome do que
 * está aberto. O grupo é só texto, porque não é tela; o item vira link quando a
 * tela aberta está abaixo dele.
 */
function Trilha({ navegacao, trilha }: { navegacao: readonly ItemNavegacao[]; trilha?: string }) {
  const item = navegacao.find((i) => i.atual);
  const passos: Passo[] = [];

  if (item) {
    const grupo = GRUPOS_NAVEGACAO.find((g) => g.chave === item.grupo);
    if (grupo?.naTrilha && grupo.rotulo !== item.rotulo) passos.push({ rotulo: grupo.rotulo });
    passos.push(
      item.exato && !trilha ? { rotulo: item.rotulo, atual: true } : { rotulo: item.rotulo, href: item.href },
    );
  }
  if (trilha) passos.push({ rotulo: trilha, atual: true });

  if (passos.length === 0) return <div className="min-w-0 flex-1" />;

  return (
    <nav aria-label="Você está em" className="min-w-0 flex-1">
      <ol className="flex min-w-0 items-center gap-1.5 text-[13px] leading-[18px] text-fx-text-2">
        {passos.map((passo, indice) => (
          // Só o passo atual encolhe: com o nome de uma empresa longa, os
          // passos de cima ficavam em "O…" e "Im…" até a 1024 px.
          <li
            key={`${indice}-${passo.rotulo}`}
            className={`flex min-w-0 items-center gap-1.5 ${passo.atual ? '' : 'shrink-0'}`}
          >
            {indice > 0 ? (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fx-text-3" aria-hidden="true" />
            ) : null}
            {passo.atual ? (
              <span aria-current="page" className="truncate font-semibold text-fx-text-1">
                {passo.rotulo}
              </span>
            ) : passo.href ? (
              <Link
                href={passo.href}
                // 36 px de alvo sem mudar o desenho: a linha de texto é de 18 px
                // e a altura vem do próprio link, centrado na barra de 64 px.
                className="flex min-h-9 min-w-0 items-center rounded-fx-sm transition-colors duration-150 hover:text-fx-text-1"
              >
                <span className="truncate">{passo.rotulo}</span>
              </Link>
            ) : (
              <span className="truncate">{passo.rotulo}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
