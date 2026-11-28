'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { Check, Mail } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { Selecao } from '@/components/ui/Selecao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import {
  CAMPO_USUARIO,
  ESTADO_CONVITE_INICIAL,
  ESTADO_MEMBRO_INICIAL,
  LIMITE_CONVITE,
  PERFIS_ATRIBUIVEIS,
  ROTULO_PERFIL,
  type EstadoConvite,
  type EstadoMembro,
} from '@/lib/central/usuarios-tipos';
import type { ConvitePendente, MembroDaEmpresa, MeusUsuarios } from '@/lib/central/usuarios';

type AcaoConvite = (anterior: EstadoConvite, dados: FormData) => Promise<EstadoConvite>;
type AcaoMembro = (anterior: EstadoMembro, dados: FormData) => Promise<EstadoMembro>;

export type UsuariosDaEmpresaProps = {
  dados: MeusUsuarios;
  acaoConvidar: AcaoConvite;
  acaoCancelarConvite: AcaoMembro;
  acaoPerfil: AcaoMembro;
  acaoMembro: AcaoMembro;
  tokenCsrf: string;
};

/** Bloco da tela: o mesmo de "Minha empresa", "Contatos" e "Documentos". */
function Secao({
  titulo,
  apoio,
  acessorio,
  children,
}: {
  titulo: string;
  apoio?: string;
  acessorio?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="border-t border-line pt-7 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-navy">
          {titulo}
        </h2>
        {acessorio}
      </div>
      {apoio ? (
        <p className="mt-1.5 max-w-[52ch] text-sm leading-relaxed text-muted">{apoio}</p>
      ) : null}
      <div className="mt-5">{children}</div>
    </section>
  );
}

/**
 * Os perfis que a empresa atribui. O representante legal fica de fora: ele
 * aceita contrato em nome da empresa, e quem o exerce vem do contrato social —
 * trocá-lo é pedido de alteração de dado cadastral, decidido pela Flex.
 */
const OPCOES_PERFIL = PERFIS_ATRIBUIVEIS.map((chave) => ({
  valor: chave,
  rotulo: ROTULO_PERFIL[chave].titulo,
}));

/** Data e hora curtas, no fuso de quem está lendo. */
function quandoLegivel(iso: string): string {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return iso;
  return data.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** "há 3 dias" não serve a quem audita acesso; data e hora servem. */
function ultimoAcessoLegivel(iso: string | null): string {
  return iso === null ? 'nunca entrou' : `último acesso em ${quandoLegivel(iso)}`;
}

function contarSessoes(quantas: number): string {
  if (quantas === 0) return 'nenhuma sessão aberta';
  return quantas === 1 ? '1 sessão aberta' : `${quantas} sessões abertas`;
}

/** Botão pequeno, do tamanho dos controles de uma linha de lista. */
function BotaoDaLinha({
  children,
  rotuloCarregando,
  variante = 'neutro',
  ...resto
}: React.ComponentProps<typeof Botao>) {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      variante={variante}
      carregando={pending}
      rotuloCarregando={rotuloCarregando}
      className="h-9 px-3 text-[0.8125rem]"
      {...resto}
    >
      {children}
    </Botao>
  );
}

/** Confirmação dentro da própria linha, sem modal: bloquear é irreversível
 *  para a sessão de quem está dentro, e um clique só, por engano, derruba
 *  alguém no meio do trabalho. */
function BotaoBloquear({ nome }: { nome: string }) {
  const [confirmando, setConfirmando] = React.useState(false);
  const { pending } = useFormStatus();

  if (!confirmando) {
    return (
      <Botao
        type="button"
        variante="neutro"
        onClick={() => setConfirmando(true)}
        className="h-9 px-3 text-[0.8125rem]"
      >
        Bloquear acesso
      </Botao>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Botao
        type="submit"
        variante="primario"
        carregando={pending}
        rotuloCarregando={`Bloqueando ${nome}`}
        className="h-9 px-3 text-[0.8125rem]"
      >
        Confirmar bloqueio
      </Botao>
      <Botao
        type="button"
        variante="fantasma"
        onClick={() => setConfirmando(false)}
        className="h-9 px-3 text-[0.8125rem]"
      >
        Cancelar
      </Botao>
    </span>
  );
}

function tomDoMembro(membro: MembroDaEmpresa): TomEtiqueta {
  if (!membro.ativo) return 'erro';
  if (!membro.emailConfirmado) return 'alerta';
  return 'sucesso';
}

function rotuloDoMembro(membro: MembroDaEmpresa): string {
  if (!membro.ativo) return 'Bloqueado';
  if (!membro.emailConfirmado) return 'E-mail não confirmado';
  return 'Ativo';
}

/** A resposta de uma ação da linha, em uma frase que diz o que mudou. */
function AvisoDaAcao({ estado }: { estado: EstadoMembro }) {
  if (estado.erro) {
    return (
      <Aviso tom="erro" urgente>
        <p>{estado.erro}</p>
      </Aviso>
    );
  }
  if (estado.semMudanca) {
    return (
      <Aviso tom="informacao" urgente>
        <p>
          {estado.acao === 'perfil'
            ? `${estado.pessoa ?? 'Essa pessoa'} já estava no perfil ${estado.perfil ?? 'escolhido'}.`
            : estado.acao === 'sessoes'
              ? `${estado.pessoa ?? 'Essa pessoa'} não tinha nenhuma sessão aberta.`
              : 'Nada estava diferente do que já valia.'}
        </p>
      </Aviso>
    );
  }
  if (!estado.feito) return null;

  return (
    <Aviso tom="sucesso" urgente>
      <p>
        {estado.acao === 'perfil'
          ? `${estado.pessoa ?? 'A pessoa'} passou para o perfil ${estado.perfil ?? ''}. Vale na próxima tela que ela abrir.`
          : estado.acao === 'bloqueio'
            ? `${estado.pessoa ?? 'A pessoa'} não entra mais na Central. ${
                estado.sessoes && estado.sessoes > 0
                  ? `${estado.sessoes === 1 ? 'A sessão aberta foi encerrada' : `As ${estado.sessoes} sessões abertas foram encerradas`}.`
                  : 'Não havia sessão aberta para encerrar.'
              }`
            : estado.acao === 'reativacao'
              ? `${estado.pessoa ?? 'A pessoa'} volta a entrar na Central com a senha que já usava.`
              : estado.acao === 'sessoes'
                ? `${estado.sessoes === 1 ? 'Uma sessão foi encerrada' : `${estado.sessoes} sessões foram encerradas`}. Na próxima vez, é preciso entrar de novo.`
                : 'Convite cancelado. O link que saiu por e-mail não vale mais.'}
      </p>
    </Aviso>
  );
}

/**
 * Uma pessoa da lista: quem é, em que pé está, e o que se pode fazer com ela.
 *
 * Cada linha tem os seus dois `useFormState` — um do perfil, um das demais
 * ações —, e não um estado comum à tela: com um só, a confirmação de uma pessoa
 * apareceria sobre a linha da outra, e o erro de uma apagaria a resposta da
 * anterior.
 */
function LinhaDoMembro({
  membro,
  podeGerenciar,
  ultimoAdministrador,
  acaoPerfil,
  acaoMembro,
  tokenCsrf,
}: {
  membro: MembroDaEmpresa;
  podeGerenciar: boolean;
  ultimoAdministrador: boolean;
  acaoPerfil: AcaoMembro;
  acaoMembro: AcaoMembro;
  tokenCsrf: string;
}) {
  const [perfil, enviarPerfil] = useFormState(acaoPerfil, ESTADO_MEMBRO_INICIAL);
  const [acao, enviarAcao] = useFormState(acaoMembro, ESTADO_MEMBRO_INICIAL);
  const idPerfil = `perfil-${membro.vinculoId}`;

  // Trocar o próprio perfil é permitido — pode estar passando o bastão —, mas
  // não quando é o último administrador: aí a empresa perderia a própria conta.
  // Bloquear a si mesmo é recusado pelo servidor, e a tela não desenha o
  // controle, para não oferecer o que vai ser negado.
  // O representante legal não troca de perfil por aqui, nem recebe o de
  // ninguém: o papel vem do contrato social (ver PERFIS_ATRIBUIVEIS).
  const representanteLegal = membro.perfil === 'CLIENTE_REPRESENTANTE_LEGAL';
  const mostraPerfil = podeGerenciar && !ultimoAdministrador && !representanteLegal;
  const mostraBloqueio = podeGerenciar && !membro.souEu && !ultimoAdministrador;

  return (
    <li className="py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
        <p className="min-w-0 text-[0.9375rem] font-medium text-ink">
          <span className="break-words">{membro.nome}</span>
          {membro.souEu ? <span className="font-normal text-muted"> · você</span> : null}
        </p>
        <Etiqueta tom={tomDoMembro(membro)}>{rotuloDoMembro(membro)}</Etiqueta>
      </div>

      <a
        href={`mailto:${membro.email}`}
        className="mt-1.5 inline-flex max-w-full items-center gap-1.5 text-sm text-ink-soft underline decoration-line-strong underline-offset-2 hover:text-ink hover:decoration-ink"
      >
        <Mail className="h-3.5 w-3.5 shrink-0 text-muted" aria-label="E-mail" />
        {/* `break-all`, e não `truncate`: esta é a tela em que se confere quem
            tem acesso, e um endereço cortado em "maria.aparecida.de…" esconde
            justamente o que distingue uma conta da outra. */}
        <span className="break-all">{membro.email}</span>
      </a>

      <p className="mt-1 text-xs text-muted">
        {membro.rotuloPerfil}
        {membro.cargo ? ` · ${membro.cargo}` : ''}
        {` · ${ultimoAcessoLegivel(membro.ultimoAcessoEm)}`}
        {` · ${contarSessoes(membro.sessoesAbertas)}`}
        {membro.principal ? ' · abriu o cadastro da empresa' : ''}
      </p>

      {!membro.ativo && membro.bloqueadoEm ? (
        <p className="mt-1.5 text-xs font-medium text-coral-text">
          Bloqueado em {quandoLegivel(membro.bloqueadoEm)}.
        </p>
      ) : null}

      {ultimoAdministrador && podeGerenciar ? (
        <p className="mt-2 max-w-[60ch] text-xs text-muted">
          {membro.souEu
            ? 'Você é o único administrador ativo da empresa. Para mudar o seu perfil, dê o perfil de administrador a outra pessoa primeiro.'
            : 'É o único administrador ativo da empresa. Para mudar o perfil desta pessoa ou bloqueá-la, dê o perfil de administrador a outra pessoa primeiro.'}
        </p>
      ) : null}

      {representanteLegal && podeGerenciar ? (
        <p className="mt-2 max-w-[60ch] text-xs text-muted">
          O perfil de representante legal vem do contrato social e é quem aceita contrato em nome
          da empresa. Ele não se troca por aqui: para mudar de representante, peça a alteração em{' '}
          <span className="font-medium text-ink-soft">Minha empresa</span>, onde a nossa equipe
          confere os poderes.
        </p>
      ) : null}

      {podeGerenciar ? (
        <div className="mt-4 space-y-3">
          <AvisoDaAcao estado={perfil} />
          <AvisoDaAcao estado={acao} />

          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
            {mostraPerfil ? (
              <form action={enviarPerfil} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <input type="hidden" name="_csrf" value={tokenCsrf} />
                <input type="hidden" name={CAMPO_USUARIO.vinculo} value={membro.vinculoId} />
                <div className="sm:w-56">
                  <Selecao
                    id={idPerfil}
                    name={CAMPO_USUARIO.perfil}
                    rotulo="Perfil"
                    opcoes={OPCOES_PERFIL}
                    defaultValue={membro.perfil}
                    key={perfil.tentativa ?? 0}
                  />
                </div>
                <BotaoDaLinha rotuloCarregando={`Salvando o perfil de ${membro.nome}`}>
                  Salvar perfil
                </BotaoDaLinha>
              </form>
            ) : null}

            <form action={enviarAcao} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="_csrf" value={tokenCsrf} />
              <input type="hidden" name={CAMPO_USUARIO.vinculo} value={membro.vinculoId} />
              <input type="hidden" name={CAMPO_USUARIO.acao} value="encerrar_sessoes" />
              <BotaoDaLinha
                rotuloCarregando={`Encerrando as sessões de ${membro.nome}`}
                disabled={membro.sessoesAbertas === 0}
              >
                {membro.souEu ? 'Encerrar minhas outras sessões' : 'Encerrar sessões'}
              </BotaoDaLinha>
            </form>

            {mostraBloqueio ? (
              <form action={enviarAcao} className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="_csrf" value={tokenCsrf} />
                <input type="hidden" name={CAMPO_USUARIO.vinculo} value={membro.vinculoId} />
                <input
                  type="hidden"
                  name={CAMPO_USUARIO.acao}
                  value={membro.ativo ? 'bloquear' : 'reativar'}
                />
                {membro.ativo ? (
                  <BotaoBloquear nome={membro.nome} />
                ) : (
                  <BotaoDaLinha rotuloCarregando={`Reativando ${membro.nome}`}>
                    Reativar acesso
                  </BotaoDaLinha>
                )}
              </form>
            ) : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** Um convite aberto: para quem saiu, em que perfil, até quando. */
function LinhaDoConvite({
  convite,
  podeGerenciar,
  enviar,
  tokenCsrf,
}: {
  convite: ConvitePendente;
  podeGerenciar: boolean;
  enviar: (dados: FormData) => void;
  tokenCsrf: string;
}) {
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
        <p className="min-w-0 break-words text-[0.9375rem] font-medium text-ink">{convite.nome}</p>
        <Etiqueta tom={convite.expirado ? 'neutro' : 'informacao'}>
          {convite.expirado ? 'Prazo vencido' : 'Aguardando aceite'}
        </Etiqueta>
      </div>
      <p className="mt-1 break-all text-sm text-ink-soft">{convite.email}</p>
      <p className="mt-1 text-xs text-muted">
        {convite.rotuloPerfil} · enviado em {quandoLegivel(convite.criadoEm)}
        {convite.expirado
          ? ` · venceu em ${quandoLegivel(convite.expiraEm)}`
          : ` · vale até ${quandoLegivel(convite.expiraEm)}`}
        {convite.convidadoPor ? ` · por ${convite.convidadoPor}` : ''}
      </p>
      {convite.expirado ? (
        <p className="mt-1.5 max-w-[60ch] text-xs text-muted">
          O link deste convite não funciona mais. Para liberar o acesso, convide a pessoa de novo —
          o convite novo substitui este.
        </p>
      ) : null}

      {podeGerenciar ? (
        <div className="mt-3">
          <form action={enviar} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="_csrf" value={tokenCsrf} />
            <input type="hidden" name={CAMPO_USUARIO.convite} value={convite.id} />
            <BotaoDaLinha rotuloCarregando={`Cancelando o convite de ${convite.nome}`}>
              Cancelar convite
            </BotaoDaLinha>
          </form>
        </div>
      ) : null}
    </li>
  );
}

/**
 * Os convites abertos, com a resposta do cancelamento acima da lista.
 *
 * O estado do cancelamento é **da seção**, e não de cada linha como nas ações
 * de pessoa: cancelar faz a linha desaparecer da lista, e uma confirmação
 * pendurada nela sairia da tela junto com o convite — a pessoa clicaria e não
 * veria resposta nenhuma. Compartilhar o estado aqui é seguro justamente
 * porque o convite tocado deixa de existir.
 */
function ConvitesEmAberto({
  convites,
  podeGerenciar,
  acaoCancelar,
  tokenCsrf,
}: {
  convites: ConvitePendente[];
  podeGerenciar: boolean;
  acaoCancelar: AcaoMembro;
  tokenCsrf: string;
}) {
  const [estado, enviar] = useFormState(acaoCancelar, ESTADO_MEMBRO_INICIAL);

  return (
    <Secao
      titulo="Convites em aberto"
      apoio="Quem já recebeu o link e ainda não criou a senha. A conta só existe depois do aceite."
    >
      <div className="space-y-5">
        <AvisoDaAcao estado={estado} />

        {convites.length === 0 ? (
          <p className="text-sm text-muted">
            Nenhum convite esperando resposta.
            {podeGerenciar ? ' Os que você enviar aparecem aqui até serem aceitos.' : ''}
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {convites.map((convite) => (
              <LinhaDoConvite
                key={convite.id}
                convite={convite}
                podeGerenciar={podeGerenciar}
                enviar={enviar}
                tokenCsrf={tokenCsrf}
              />
            ))}
          </ul>
        )}
      </div>
    </Secao>
  );
}

/** Botão do formulário de convite, com o estado de envio do próprio form. */
function BotaoConvidar({ enviado }: { enviado: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      carregando={pending}
      rotuloCarregando="Enviando o convite"
      largura="cheia"
      className="sm:w-auto"
    >
      {enviado && !pending ? (
        <>
          <Check className="h-4 w-4" aria-hidden="true" />
          Convite enviado
        </>
      ) : (
        'Enviar convite'
      )}
    </Botao>
  );
}

/** O formulário de convite (seção 5.3, "convidar colaboradores"). */
function FormularioDeConvite({
  acao,
  tokenCsrf,
  validadeHoras,
}: {
  acao: AcaoConvite;
  tokenCsrf: string;
  validadeHoras: number;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_CONVITE_INICIAL);
  const formulario = React.useRef<HTMLFormElement>(null);

  React.useEffect(() => {
    if (!estado.tentativa) return;
    const primeiro = formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (primeiro) primeiro.focus();
  }, [estado.tentativa]);

  const campos = estado.campos ?? {};
  const valor = (nome: string) => estado.valores?.[nome] ?? '';

  return (
    <div className="space-y-5">
      {estado.erro ? (
        <Aviso tom="erro" urgente titulo="Não foi possível convidar">
          <p>{estado.erro}</p>
        </Aviso>
      ) : null}
      {estado.enviado ? (
        <Aviso tom="sucesso" urgente titulo="Convite enviado">
          <p>
            Mandamos o link para {estado.email}. Ele vale por {validadeHoras} horas e só pode ser
            usado uma vez; a pessoa escolhe a senha dela ao aceitar.
            {estado.substituiu
              ? ' O convite anterior para esse mesmo endereço deixou de valer.'
              : ''}
          </p>
        </Aviso>
      ) : null}

      <form
        ref={formulario}
        action={enviar}
        noValidate
        className="space-y-5"
        // `key` amarrado à resposta: depois de enviar, o formulário renasce
        // vazio, em vez de manter na tela o convite que já saiu.
        key={estado.tentativa ?? 0}
      >
        <input type="hidden" name="_csrf" value={tokenCsrf} />

        <div className="grid gap-5 sm:grid-cols-2">
          <Campo
            id="convite-nome"
            name={CAMPO_USUARIO.nome}
            rotulo="Nome da pessoa"
            autoComplete="off"
            maxLength={LIMITE_CONVITE.nome}
            defaultValue={valor(CAMPO_USUARIO.nome)}
            erro={campos[CAMPO_USUARIO.nome]}
          />
          <Campo
            id="convite-email"
            name={CAMPO_USUARIO.email}
            type="email"
            rotulo="E-mail de trabalho"
            ajuda="É para este endereço que o link do convite vai."
            autoComplete="off"
            maxLength={LIMITE_CONVITE.email}
            defaultValue={valor(CAMPO_USUARIO.email)}
            erro={campos[CAMPO_USUARIO.email]}
          />
        </div>

        <div className="space-y-3">
          <div className="sm:max-w-sm">
            <Selecao
              id="convite-perfil"
              name={CAMPO_USUARIO.perfil}
              rotulo="Perfil desta pessoa"
              opcoes={OPCOES_PERFIL}
              vazio="Escolha o perfil"
              defaultValue={valor(CAMPO_USUARIO.perfil) || ''}
              erro={campos[CAMPO_USUARIO.perfil]}
            />
          </div>
          {/* O que cada perfil abre, à vista no momento de escolher: a decisão
              é de acesso, e esconder a consequência atrás de um link faria a
              pessoa escolher pelo nome do perfil. */}
          <dl className="space-y-2 text-xs leading-relaxed">
            {PERFIS_ATRIBUIVEIS.map((chave) => (
              <div key={chave} className="flex flex-col gap-0.5 sm:flex-row sm:gap-2">
                <dt className="shrink-0 font-medium text-ink-soft sm:w-40">
                  {ROTULO_PERFIL[chave].titulo}
                </dt>
                <dd className="max-w-[60ch] text-muted">{ROTULO_PERFIL[chave].apoio}</dd>
              </div>
            ))}
          </dl>
        </div>

        <BotaoConvidar enviado={Boolean(estado.enviado)} />
      </form>
    </div>
  );
}

/**
 * Usuários e permissões da empresa (seção 5.3).
 *
 * Quatro blocos, na ordem das perguntas de quem abre a tela: quem tem acesso
 * hoje, quem está convidado e ainda não entrou, como convidar mais alguém, e o
 * que já aconteceu com os acessos.
 *
 * A lista é uma lista, e não um cartão por pessoa: a pergunta de quem abre esta
 * tela é "quem tem acesso e com que perfil?", que se responde correndo o olho
 * por uma coluna de nomes — não comparando blocos lado a lado.
 */
export function UsuariosDaEmpresa({
  dados,
  acaoConvidar,
  acaoCancelarConvite,
  acaoPerfil,
  acaoMembro,
  tokenCsrf,
}: UsuariosDaEmpresaProps) {
  const soUmAdministrador = dados.administradoresAtivos === 1;

  return (
    <div className="space-y-8">
      <CabecalhoTarefa
        titulo="Usuários da empresa"
        apoio="Quem entra na Central pela sua empresa, com que perfil, e quando entrou pela última vez."
      />

      {dados.podeGerenciar ? null : (
        <Aviso tom="informacao" titulo="Você não administra o acesso da empresa">
          O seu perfil vê quem tem acesso à Central, mas não convida, não troca perfil e não
          bloqueia ninguém. Quem faz isso é o administrador da sua empresa.
        </Aviso>
      )}

      <Secao
        titulo="Quem tem acesso"
        apoio="As pessoas da sua empresa que entram na Central do Cliente, com o perfil de cada uma."
        acessorio={
          <span className="text-xs font-medium text-muted">
            {dados.membros.length === 1 ? '1 pessoa' : `${dados.membros.length} pessoas`}
          </span>
        }
      >
        {dados.membros.length === 0 ? (
          <p className="text-sm text-muted">
            Nenhuma pessoa com acesso ativo. Isso não é normal: fale com a equipe Flex pelo contato
            do site.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {dados.membros.map((membro) => (
              <LinhaDoMembro
                key={membro.vinculoId}
                membro={membro}
                podeGerenciar={dados.podeGerenciar}
                // `membro.ativo` faz parte da conta: `administradoresAtivos`
                // não conta bloqueados, então, sobrando um admin ativo, o admin
                // **bloqueado** virava "último administrador" e perdia os dois
                // controles — inclusive o "Reativar acesso", que vive dentro do
                // formulário de bloqueio. A trava é da tela e não protege nada
                // aqui: reativar não tira administrador de ninguém.
                ultimoAdministrador={
                  soUmAdministrador && membro.perfil === 'CLIENTE_ADMIN' && membro.ativo
                }
                acaoPerfil={acaoPerfil}
                acaoMembro={acaoMembro}
                tokenCsrf={tokenCsrf}
              />
            ))}
          </ul>
        )}
      </Secao>

      <ConvitesEmAberto
        convites={dados.convites}
        podeGerenciar={dados.podeGerenciar}
        acaoCancelar={acaoCancelarConvite}
        tokenCsrf={tokenCsrf}
      />

      {dados.podeGerenciar ? (
        <Secao
          titulo="Convidar alguém"
          apoio="A pessoa recebe um link por e-mail e escolhe a senha dela. Você define o perfil agora e pode trocá-lo depois."
        >
          <FormularioDeConvite
            acao={acaoConvidar}
            tokenCsrf={tokenCsrf}
            validadeHoras={dados.validadeDoConviteHoras}
          />
        </Secao>
      ) : null}

      <Secao
        titulo="Histórico de acesso"
        apoio="Convites, trocas de perfil, bloqueios e sessões encerradas na sua empresa."
      >
        {dados.historico.length === 0 ? (
          <p className="text-sm text-muted">
            Nenhuma mudança de acesso por aqui ainda. O histórico começa no primeiro convite.
          </p>
        ) : (
          <ol className="divide-y divide-line">
            {dados.historico.map((item) => (
              <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                <p className="text-[0.9375rem] text-ink">
                  <span className="font-medium break-words">{item.sobre ?? 'Acesso'}</span>
                  {` · ${item.acao}`}
                  {item.de && item.para ? (
                    <span className="text-ink-soft">
                      {` · de ${item.de} para ${item.para}`}
                    </span>
                  ) : item.para ? (
                    <span className="text-ink-soft">{` · ${item.para}`}</span>
                  ) : null}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {quandoLegivel(item.quando)}
                  {item.autor ? ` · ${item.autor}` : ''}
                </p>
              </li>
            ))}
          </ol>
        )}

        {/* O corte é dito, não escondido: a lista vem limitada do servidor. */}
        {dados.historicoTotal > dados.historico.length ? (
          <p className="mt-4 text-xs text-muted">
            Mostrando as {dados.historico.length} mudanças mais recentes, de {dados.historicoTotal}{' '}
            no total.
          </p>
        ) : null}
      </Secao>
    </div>
  );
}
