'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useFormState, useFormStatus } from 'react-dom';
import { ShieldCheck, ShieldOff, Smartphone } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Etiqueta } from '@/components/ui/Etiqueta';
import {
  CAMPO_SEGURANCA,
  ESTADO_SEGURANCA_INICIAL,
  type EstadoSeguranca,
  type MinhaSeguranca,
} from '@/lib/central/seguranca-tipos';

export type SegundoFatorDaContaProps = {
  dados: MinhaSeguranca;
  tokenCsrf: string;
  acaoIniciar: (anterior: EstadoSeguranca, dados: FormData) => Promise<EstadoSeguranca>;
  acaoConfirmar: (anterior: EstadoSeguranca, dados: FormData) => Promise<EstadoSeguranca>;
  acaoDesativar: (anterior: EstadoSeguranca, dados: FormData) => Promise<EstadoSeguranca>;
};

/**
 * Segundo fator da própria conta, na Central (seção 8; tarefa 4.14).
 *
 * ---------------------------------------------------------------------------
 * Os quatro desenhos, e por que são quatro e não um formulário com abas
 * ---------------------------------------------------------------------------
 * **Sem permissão**: o perfil não administra o fator. A tela diz isso e para
 * quem falar. Nada do segredo chega a este componente nesse caso.
 *
 * **Desativado**: o que o segundo fator faz, em três linhas, e um botão. Sem
 * alarme e sem insistência: a seção 8 oferece o fator ao cliente, não o impõe,
 * e tela que grita por uma escolha opcional ensina a ignorar avisos.
 *
 * **Ativando**: o QR grande o bastante para a câmera de um celular a 30 cm, a
 * chave em texto ao lado para quem não tem câmera, e o campo do código. É o
 * único momento em que o segredo aparece.
 *
 * **Ativo**: o estado, quantos códigos de recuperação sobraram, e a desativação
 * — que pede código, como pede o login. A desativação fica numa seção própria
 * abaixo, separada por borda: é a ação que tira proteção da conta, e não deve
 * ficar ao lado das outras como se fosse da mesma natureza.
 *
 * O componente é `'use client'` porque três formulários devolvem estado que a
 * tela precisa desenhar sem recarregar — em especial os códigos de recuperação,
 * que aparecem **uma única vez** e não são relidos em render nenhum. O que o
 * servidor manda para cá é só `MinhaSeguranca`, que nunca carrega chave de
 * fator já confirmado.
 */
export function SegundoFatorDaConta({
  dados,
  tokenCsrf,
  acaoIniciar,
  acaoConfirmar,
  acaoDesativar,
}: SegundoFatorDaContaProps) {
  // O estado da confirmação mora aqui em cima, e não dentro de `Ativando`,
  // porque é ele que decide a etiqueta do cabeçalho. Enquanto ficou lá dentro,
  // o cabeçalho dizia "Desativado" — o valor que o servidor renderizou antes
  // da confirmação — logo acima do painel que dizia "Segundo fator ativo".
  // Dois textos sobre o mesmo estado, um deles falso.
  const [confirmacao, confirmar] = useFormState(acaoConfirmar, ESTADO_SEGURANCA_INICIAL);
  const ativo = dados.ativo || Boolean(confirmacao.codigos);

  return (
    <div className="space-y-6">
      <header className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="text-xl font-semibold tracking-[-0.011em] text-ink">
            Segundo fator de autenticação
          </h1>
          {ativo || dados.podeAtivar ? (
            ativo ? (
              <Etiqueta tom="sucesso" descricao="A entrada pede o código do aplicativo">
                Ativo
              </Etiqueta>
            ) : (
              <Etiqueta tom="neutro" descricao="A entrada pede apenas a senha">
                Desativado
              </Etiqueta>
            )
          ) : null}
        </div>
        <p className="max-w-[62ch] text-sm leading-relaxed text-muted">
          {!ativo && !dados.podeAtivar
            ? 'Esta é a página do segundo fator de autenticação da sua conta.'
            : ativo
              ? 'Entrar na Central pede a sua senha e um código de seis dígitos gerado no seu celular. Vale só para esta conta.'
              : 'Com o segundo fator ativo, entrar na Central passa a pedir a sua senha e um código de seis dígitos gerado no seu celular. Vale só para esta conta.'}
        </p>
      </header>

      {confirmacao.codigos ? (
        <CodigosDeRecuperacao codigos={confirmacao.codigos} />
      ) : dados.ativo ? (
        <Ativo
          codigosRestantes={dados.codigosRestantes}
          podeReativar={dados.podeAtivar}
          tokenCsrf={tokenCsrf}
          acaoDesativar={acaoDesativar}
        />
      ) : !dados.podeAtivar ? (
        <SemPermissao papel={dados.papel} />
      ) : dados.pendente ? (
        <Ativando
          pendente={dados.pendente}
          tokenCsrf={tokenCsrf}
          confirmacao={confirmacao}
          confirmar={confirmar}
          acaoIniciar={acaoIniciar}
        />
      ) : (
        <Desativado tokenCsrf={tokenCsrf} acaoIniciar={acaoIniciar} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sem permissão
// ---------------------------------------------------------------------------

/**
 * Pede ao servidor o desenho novo quando a ativação começa.
 *
 * O sucesso de "começar a ativação" não muda nada no estado do formulário — ele
 * muda o que o servidor tem a dizer: agora existe chave pendente. Sem este
 * `refresh`, a tela continuava no desenho "desativado" com a chave já criada
 * no banco, e o botão parecia não ter funcionado. É o mesmo padrão das outras
 * telas que gravam (`ContratoDaEmpresa`, a ficha do cliente no Painel).
 */
function useRecarregarAoIniciar(estado: EstadoSeguranca): void {
  const router = useRouter();
  React.useEffect(() => {
    if (estado.iniciado) router.refresh();
  }, [estado.iniciado, estado.tentativa, router]);
}

function SemPermissao({ papel }: { papel: string }) {
  return (
    <Painel titulo="Quem administra o segundo fator">
      <p className="max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
        O segundo fator é oferecido ao perfil de administrador da empresa, e o seu perfil nesta
        conta é outro. Quem administra a sua empresa na Central pode ativá-lo na conta dele. Esta
        conta não tem segundo fator ativo: a sua entrada pede e-mail e senha.
      </p>
      <p className="text-xs text-muted">
        Perfil desta sessão: <span className="font-medium text-ink-soft">{papel}</span>.
      </p>
    </Painel>
  );
}

// ---------------------------------------------------------------------------
// Desativado
// ---------------------------------------------------------------------------

const O_QUE_MUDA = [
  'A entrada passa a pedir um código de seis dígitos, além da senha.',
  'O código vem de um aplicativo autenticador no seu celular e muda a cada 30 segundos.',
  'Você recebe dez códigos de recuperação, para o caso de perder o aparelho.',
] as const;

function Desativado({
  tokenCsrf,
  acaoIniciar,
}: {
  tokenCsrf: string;
  acaoIniciar: SegundoFatorDaContaProps['acaoIniciar'];
}) {
  const [estado, enviar] = useFormState(acaoIniciar, ESTADO_SEGURANCA_INICIAL);
  useRecarregarAoIniciar(estado);

  return (
    <Painel titulo="O que muda ao ativar">
      <ul className="space-y-2.5">
        {O_QUE_MUDA.map((item) => (
          <li key={item} className="flex gap-2.5">
            <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            <span className="text-[0.8125rem] leading-relaxed text-muted">{item}</span>
          </li>
        ))}
      </ul>

      {estado.erro ? (
        <Aviso key={estado.tentativa ?? 'erro'} tom="erro" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      <form action={enviar}>
        <input type="hidden" name="_csrf" value={tokenCsrf} />
        <BotaoDeEnvio
          texto="Ativar o segundo fator"
          rotuloCarregando="Gerando a chave"
          icone={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
        />
      </form>
    </Painel>
  );
}

// ---------------------------------------------------------------------------
// Ativando: QR, chave e confirmação
// ---------------------------------------------------------------------------

function Ativando({
  pendente,
  tokenCsrf,
  confirmacao,
  confirmar,
  acaoIniciar,
}: {
  pendente: NonNullable<MinhaSeguranca['pendente']>;
  tokenCsrf: string;
  confirmacao: EstadoSeguranca;
  confirmar: (dados: FormData) => void;
  acaoIniciar: SegundoFatorDaContaProps['acaoIniciar'];
}) {
  const estado = confirmacao;
  const enviar = confirmar;
  // Segundo formulário, segundo estado: "gerar uma chave nova" é a mesma ação
  // do estado "desativado", e precisa poder falhar e dizer por quê sem apagar
  // o erro do campo de código logo acima.
  const [estadoNovaChave, gerarNovaChave] = useFormState(acaoIniciar, ESTADO_SEGURANCA_INICIAL);
  useRecarregarAoIniciar(estadoNovaChave);

  return (
    <div className="space-y-4">
      <Painel titulo="1. Cadastre a chave no aplicativo">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <Qr desenho={pendente.qr} />

          <div className="min-w-0 flex-1 space-y-3">
            <p className="text-[0.8125rem] leading-relaxed text-muted">
              Abra o aplicativo autenticador do seu celular (Google Authenticator, Authy, 1Password
              e outros servem) e aponte a câmera para o código acima.
            </p>
            <div className="space-y-1">
              <p className="text-[0.8125rem] font-medium text-ink-soft">
                Sem câmera? Digite esta chave
              </p>
              {/* `break-all`: 32 caracteres sem espaço é o que rola a página na
                  horizontal em 320 px se ninguém mandar quebrar. */}
              <p className="break-all font-mono text-[0.9375rem] leading-relaxed tracking-[0.08em] text-ink">
                {pendente.chave}
              </p>
            </div>
            <p className="text-xs leading-relaxed text-muted">
              Está no celular agora?{' '}
              <a
                href={pendente.uri}
                className="font-medium text-coral-text underline underline-offset-4"
              >
                abrir no aplicativo
              </a>
              .
            </p>
          </div>
        </div>
      </Painel>

      <Painel titulo="2. Confirme com o código que o aplicativo mostrar">
        {estado.erro ? (
          <Aviso key={estado.tentativa ?? 'erro'} tom="erro" urgente>
            {estado.erro}
          </Aviso>
        ) : null}

        <form action={enviar} className="space-y-4" noValidate>
          <input type="hidden" name="_csrf" value={tokenCsrf} />
          <Campo
            id={CAMPO_SEGURANCA.codigo}
            name={CAMPO_SEGURANCA.codigo}
            rotulo="Código de 6 dígitos"
            ajuda="O segundo fator só passa a valer depois desta confirmação."
            inputMode="numeric"
            autoComplete="one-time-code"
            spellCheck={false}
            enterKeyHint="go"
            required
            maxLength={6}
            placeholder="000000"
            className="font-mono tracking-[0.2em]"
          />
          <BotaoDeEnvio
            texto="Confirmar e ativar"
            rotuloCarregando="Verificando o código"
            icone={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
          />
        </form>
      </Painel>

      <div className="space-y-3">
        {estadoNovaChave.erro ? (
          <Aviso key={estadoNovaChave.tentativa ?? 'erro'} tom="erro" urgente>
            {estadoNovaChave.erro}
          </Aviso>
        ) : null}
        <form action={gerarNovaChave}>
          <input type="hidden" name="_csrf" value={tokenCsrf} />
          <Botao type="submit" variante="fantasma" className="-ml-2">
            Gerar uma chave nova
          </Botao>
        </form>
      </div>
    </div>
  );
}

function Qr({ desenho }: { desenho: NonNullable<MinhaSeguranca['pendente']>['qr'] }) {
  return (
    <div className="shrink-0 self-start rounded-lg border border-line bg-white p-3">
      {/* 160 px de lado: é o tamanho em que a câmera de um celular lê à
          distância de leitura normal, sem obrigar a pessoa a chegar perto da
          tela. `shapeRendering` mantém os módulos com borda dura em qualquer
          escala — sem isso o navegador suaviza e a leitura falha. */}
      <svg
        viewBox={`0 0 ${desenho.lado} ${desenho.lado}`}
        className="h-40 w-40"
        role="img"
        aria-label="Código QR com a chave do segundo fator desta conta"
      >
        <path d={desenho.caminho} fill="#0b1324" shapeRendering="crispEdges" />
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Códigos de recuperação: aparecem uma única vez
// ---------------------------------------------------------------------------

function CodigosDeRecuperacao({ codigos }: { codigos: string[] }) {
  return (
    /* O único movimento autoral da tela, e ele tem função: os códigos chegam
       depois de uma ação, num lugar onde antes havia um formulário, e a entrada
       curta diz "isto é novo, é aqui". `prefers-reduced-motion` já é respeitado
       globalmente em `globals.css`. */
    <div className="space-y-4 duration-300 ease-out animate-in fade-in slide-in-from-bottom-1">
      <Aviso tom="sucesso" titulo="Segundo fator ativo">
        A partir da próxima entrada, a Central vai pedir o código do aplicativo depois da senha.
      </Aviso>

      <Painel titulo="Guarde os seus códigos de recuperação">
        <p className="max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
          Eles aparecem <strong className="font-medium text-ink-soft">uma única vez</strong>: ao
          sair desta tela não há como vê-los de novo. Cada código serve para uma entrada, caso você
          perca o celular. Guarde-os fora do aparelho que gera os códigos.
        </p>
        <ul className="grid grid-cols-2 gap-2 rounded-md border border-line bg-surface-sunken p-3 sm:grid-cols-3">
          {codigos.map((codigo) => (
            <li
              key={codigo}
              className="rounded-sm bg-surface px-2 py-1.5 text-center font-mono text-[0.8125rem] tabular-nums tracking-tight text-ink"
            >
              {codigo}
            </li>
          ))}
        </ul>
        <Botao
          type="button"
          variante="neutro"
          onClick={() => {
            window.location.reload();
          }}
        >
          Já guardei, continuar
        </Botao>
      </Painel>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ativo: estado e desativação
// ---------------------------------------------------------------------------

function Ativo({
  codigosRestantes,
  podeReativar,
  tokenCsrf,
  acaoDesativar,
}: {
  codigosRestantes: number;
  /** O perfil de hoje conseguiria ligar o fator de novo depois de desligá-lo? */
  podeReativar: boolean;
  tokenCsrf: string;
  acaoDesativar: SegundoFatorDaContaProps['acaoDesativar'];
}) {
  const [estado, enviar] = useFormState(acaoDesativar, ESTADO_SEGURANCA_INICIAL);

  if (estado.desativado) {
    return (
      <div className="space-y-4">
        <Aviso tom="informacao" titulo="Segundo fator desativado">
          A sua entrada volta a pedir apenas e-mail e senha. Os códigos de recuperação antigos
          deixaram de valer; ativar de novo gera códigos novos.
        </Aviso>
        <Botao
          type="button"
          variante="neutro"
          onClick={() => {
            window.location.reload();
          }}
        >
          Voltar à página
        </Botao>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Painel titulo="Como a sua conta está protegida">
        <dl className="space-y-3">
          <Linha rotulo="Entrada na Central">
            Pede a senha e o código do aplicativo autenticador.
          </Linha>
          <Linha rotulo="Códigos de recuperação">
            {codigosRestantes === 0
              ? 'Nenhum código sobrando. Se perder o celular, só a equipe Flex Auction consegue devolver o acesso.'
              : codigosRestantes === 1
                ? 'Um código ainda não usado. Cada um serve para uma entrada.'
                : `${codigosRestantes} códigos ainda não usados. Cada um serve para uma entrada.`}
          </Linha>
        </dl>
        {codigosRestantes <= 2 ? (
          <Aviso tom="alerta">
            Com poucos códigos de recuperação sobrando, perder o celular fica caro. Desativar e
            ativar de novo o segundo fator gera dez códigos novos.
          </Aviso>
        ) : null}
      </Painel>

      <Painel titulo="Desativar o segundo fator">
        <p className="max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
          A sua conta volta a ser protegida apenas pela senha, e os códigos de recuperação atuais
          deixam de valer. Para confirmar que é você, digite o código do aplicativo — ou um código
          de recuperação, se não estiver com o celular.
        </p>

        {podeReativar ? null : (
          // O caso de quem ativou o fator como administrador e depois passou o
          // bastão: o fator continua valendo na entrada, e desligar é um
          // caminho sem volta com o perfil de hoje. Dizer isso antes é o
          // mínimo; descobrir depois seria descobrir tarde.
          <Aviso tom="alerta">
            O seu perfil nesta conta não ativa o segundo fator — ele foi ligado quando você
            administrava a empresa. Se desligar agora, só conseguirá ligar de novo voltando a ser
            administrador.
          </Aviso>
        )}

        {estado.erro ? (
          <Aviso key={estado.tentativa ?? 'erro'} tom="erro" urgente>
            {estado.erro}
          </Aviso>
        ) : null}

        <form action={enviar} className="space-y-4" noValidate>
          <input type="hidden" name="_csrf" value={tokenCsrf} />
          <Campo
            id={CAMPO_SEGURANCA.codigo}
            name={CAMPO_SEGURANCA.codigo}
            rotulo="Código do aplicativo ou de recuperação"
            inputMode="text"
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            required
            maxLength={11}
            placeholder="000000 ou ABCDE-12345"
            className="font-mono tracking-[0.2em]"
          />
          <BotaoDeEnvio
            texto="Desativar o segundo fator"
            rotuloCarregando="Verificando o código"
            variante="neutro"
            icone={<ShieldOff className="h-4 w-4" aria-hidden="true" />}
          />
        </form>
      </Painel>
    </div>
  );
}

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm font-medium text-ink">{rotulo}</dt>
      <dd className="mt-0.5 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
        {children}
      </dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Peças compartilhadas
// ---------------------------------------------------------------------------

function Painel({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="border-b border-line px-4 py-3 text-[0.9375rem] font-semibold text-ink">
        {titulo}
      </h2>
      <div className="space-y-4 px-4 py-4">{children}</div>
    </section>
  );
}

function BotaoDeEnvio({
  texto,
  rotuloCarregando,
  icone,
  variante = 'primario',
}: {
  texto: string;
  rotuloCarregando: string;
  icone: React.ReactNode;
  variante?: 'primario' | 'neutro';
}) {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      variante={variante}
      carregando={pending}
      rotuloCarregando={rotuloCarregando}
    >
      {icone}
      {texto}
    </Botao>
  );
}
