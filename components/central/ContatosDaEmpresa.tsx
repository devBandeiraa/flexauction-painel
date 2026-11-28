'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { Check, Lock, Mail, Phone } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import {
  CAMPO_CONTATO,
  ESTADO_CONTATO_INICIAL,
  LIMITE_CONTATO,
  ROTULO_CONTATO_CENTRAL,
  TIPOS_CONTATO_CENTRAL,
  type EstadoContato,
  type TipoContatoCentral,
} from '@/lib/central/contatos-tipos';
import type { ContatoDaEmpresa, MeusContatos } from '@/lib/central/contatos';

type AcaoContato = (anterior: EstadoContato, dados: FormData) => Promise<EstadoContato>;

export type ContatosDaEmpresaProps = {
  dados: MeusContatos;
  acaoSalvar: AcaoContato;
  acaoRemover: AcaoContato;
  tokenCsrf: string;
};

/** Bloco da tela: título, apoio e conteúdo — o mesmo de "Minha empresa". */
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

function Linha({ rotulo, valor }: { rotulo: string; valor: string | null }) {
  return (
    <div className="py-2.5 first:pt-0 last:pb-0">
      <dt className="text-[0.8125rem] font-medium text-ink-soft">{rotulo}</dt>
      <dd className="mt-0.5 whitespace-pre-line break-words text-[0.9375rem] text-ink">
        {valor === null || valor === '' ? (
          <span className="text-muted">Não informado</span>
        ) : (
          valor
        )}
      </dd>
    </div>
  );
}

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

/**
 * Resumo de uma pessoa: nome em destaque, cargo, e os canais com ícone.
 *
 * O ícone identifica o canal sem rótulo repetido em cada linha; o `aria-label`
 * é que diz "e-mail" e "telefone" para quem não o vê. `mailto:` e `tel:` porque
 * o motivo de a tela existir é alcançar essa pessoa — num celular, selecionar e
 * copiar o número é trabalho que o link resolve.
 */
function PessoaResumida({ contato }: { contato: ContatoDaEmpresa }) {
  return (
    <div className="space-y-1">
      <p className="text-[0.9375rem] font-medium text-ink">
        {contato.nome}
        {contato.cargo ? <span className="font-normal text-muted"> · {contato.cargo}</span> : null}
      </p>
      <div className="flex flex-col gap-1 text-sm text-ink-soft sm:flex-row sm:flex-wrap sm:gap-x-5">
        {contato.email ? (
          <a
            href={`mailto:${contato.email}`}
            className="inline-flex max-w-full items-center gap-1.5 underline decoration-line-strong underline-offset-2 hover:text-ink hover:decoration-ink"
          >
            <Mail className="h-3.5 w-3.5 shrink-0 text-muted" aria-label="E-mail" />
            <span className="truncate">{contato.email}</span>
          </a>
        ) : null}
        {contato.telefone ? (
          <a
            href={`tel:${contato.telefoneCru ?? contato.telefone}`}
            className="inline-flex items-center gap-1.5 underline decoration-line-strong underline-offset-2 hover:text-ink hover:decoration-ink"
          >
            <Phone className="h-3.5 w-3.5 shrink-0 text-muted" aria-label="Telefone" />
            {contato.telefone}
          </a>
        ) : null}
      </div>
      {contato.observacao ? (
        <p className="whitespace-pre-line pt-1 text-sm leading-relaxed text-muted">
          {contato.observacao}
        </p>
      ) : null}
    </div>
  );
}

/** Botão de salvar do bloco, com o estado de envio do próprio formulário. */
function BotaoSalvar({ existe, salvo }: { existe: boolean; salvo: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      carregando={pending}
      rotuloCarregando="Salvando o contato"
      largura="cheia"
      className="sm:w-auto"
    >
      {salvo && !pending ? (
        <>
          <Check className="h-4 w-4" aria-hidden="true" />
          Salvo
        </>
      ) : existe ? (
        'Salvar contato'
      ) : (
        'Informar contato'
      )}
    </Botao>
  );
}

/** Botão de esvaziar. Fica em formulário próprio: `<form>` não aninha. */
function BotaoRemover() {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      variante="neutro"
      carregando={pending}
      rotuloCarregando="Removendo o contato"
      largura="cheia"
      className="sm:w-auto"
    >
      Remover contato
    </Botao>
  );
}

/**
 * Um papel: quem está nele hoje e o formulário que o mantém.
 *
 * Cada papel tem o seu `useFormState`, e não um estado comum à tela: com um só,
 * o erro de validação do financeiro apareceria também sobre o técnico, e a
 * confirmação de um apagaria a do outro. O papel vai em campo escondido e o
 * servidor o confere contra a lista — ele é o que diz **qual** linha gravar, e
 * não a empresa, que vem da sessão.
 */
function BlocoDoPapel({
  tipo,
  contato,
  podeEditar,
  acaoSalvar,
  acaoRemover,
  tokenCsrf,
}: {
  tipo: TipoContatoCentral;
  contato: ContatoDaEmpresa | null;
  podeEditar: boolean;
  acaoSalvar: AcaoContato;
  acaoRemover: AcaoContato;
  tokenCsrf: string;
}) {
  const rotulo = ROTULO_CONTATO_CENTRAL[tipo];
  const [salvo, enviarSalvar] = useFormState(acaoSalvar, ESTADO_CONTATO_INICIAL);
  const [removido, enviarRemover] = useFormState(acaoRemover, ESTADO_CONTATO_INICIAL);
  const formulario = React.useRef<HTMLFormElement>(null);

  React.useEffect(() => {
    if (!salvo.tentativa) return;
    const primeiro = formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (primeiro) primeiro.focus();
  }, [salvo.tentativa]);

  const campos = salvo.campos ?? {};
  const valor = (nome: string, doBanco: string | null) =>
    salvo.valores?.[nome] ?? doBanco ?? '';

  // Depois de remover, o formulário já foi redesenhado com o papel vazio: o
  // `revalidatePath` da action trouxe `contato: null`. O aviso de remoção
  // continua, porque é a resposta à ação de quem está olhando.
  const id = (sufixo: string) => `${tipo.toLowerCase()}-${sufixo}`;

  return (
    <Secao
      titulo={rotulo.titulo}
      apoio={rotulo.apoio}
      acessorio={
        contato === null ? (
          <span className="text-xs font-medium text-muted">Ninguém informado</span>
        ) : contato.doCadastro ? (
          // "Criado a partir do", e não "veio do": a linha nasceu do cadastro e
          // continua marcada assim depois de a empresa reescrevê-la — a origem
          // é o que `origem_lead_contato_id` guarda, não o valor de hoje.
          <span className="text-xs font-medium text-muted">Criado a partir do seu cadastro</span>
        ) : null
      }
    >
      <div className="space-y-5">
        {/* O resumo é para quem não edita. Com o formulário aberto logo
            abaixo, ele repetia nome, e-mail e observação duas vezes na mesma
            seção e dobrava a altura do bloco — os campos já são a verdade. */}
        {contato !== null && !podeEditar ? <PessoaResumida contato={contato} /> : null}

        {salvo.erro ? (
          <Aviso tom="erro" urgente titulo="Não foi possível salvar">
            <p>{salvo.erro}</p>
          </Aviso>
        ) : null}
        {salvo.salvo ? (
          <Aviso
            tom="sucesso"
            urgente
            titulo={
              salvo.criado
                ? `Contato ${rotulo.titulo.toLowerCase()} registrado`
                : salvo.alterados && salvo.alterados.length > 0
                  ? 'Contato atualizado'
                  : 'Nada para alterar'
            }
          >
            {salvo.criado ? (
              <p>A partir de agora é essa pessoa que procuramos neste assunto.</p>
            ) : salvo.alterados && salvo.alterados.length > 0 ? (
              <p>
                Alteramos {salvo.alterados.length === 1 ? 'o campo' : 'os campos'}{' '}
                {salvo.alterados.join(', ')}. A mudança fica no histórico, no fim da página.
              </p>
            ) : (
              <p>Conferimos os campos e nenhum valor estava diferente do que já estava gravado.</p>
            )}
          </Aviso>
        ) : null}
        {removido.erro ? (
          <Aviso tom="erro" urgente titulo="Não foi possível remover">
            <p>{removido.erro}</p>
          </Aviso>
        ) : null}
        {removido.removido ? (
          <Aviso tom="informacao" urgente titulo="Contato removido">
            <p>
              O papel ficou vazio. Enquanto ninguém estiver aqui, falamos com quem administra a
              conta da sua empresa.
            </p>
          </Aviso>
        ) : null}

        {podeEditar ? (
          <>
            <form
              ref={formulario}
              action={enviarSalvar}
              noValidate
              className="space-y-5"
              // `key` amarrado à resposta: depois de gravar, o formulário
              // renasce com o valor que ficou no banco, em vez de manter na
              // tela o texto antigo de um campo que a pessoa acabou de mudar.
              key={`${salvo.tentativa ?? 0}-${removido.tentativa ?? 0}`}
            >
              <input type="hidden" name="_csrf" value={tokenCsrf} />
              <input type="hidden" name={CAMPO_CONTATO.tipo} value={tipo} />

              <div className="grid gap-5 sm:grid-cols-2">
                <Campo
                  id={id('nome')}
                  name={CAMPO_CONTATO.nome}
                  rotulo="Nome"
                  autoComplete="name"
                  defaultValue={valor(CAMPO_CONTATO.nome, contato?.nome ?? null)}
                  erro={campos[CAMPO_CONTATO.nome]}
                  maxLength={LIMITE_CONTATO.nome}
                />
                <Campo
                  id={id('cargo')}
                  name={CAMPO_CONTATO.cargo}
                  rotulo="Cargo"
                  ajuda="Opcional."
                  defaultValue={valor(CAMPO_CONTATO.cargo, contato?.cargo ?? null)}
                  erro={campos[CAMPO_CONTATO.cargo]}
                  maxLength={LIMITE_CONTATO.cargo}
                />
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                <Campo
                  id={id('email')}
                  name={CAMPO_CONTATO.email}
                  rotulo="E-mail"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  ajuda="E-mail ou telefone: um dos dois basta."
                  defaultValue={valor(CAMPO_CONTATO.email, contato?.email ?? null)}
                  erro={campos[CAMPO_CONTATO.email]}
                  maxLength={LIMITE_CONTATO.email}
                />
                <Campo
                  id={id('telefone')}
                  name={CAMPO_CONTATO.telefone}
                  rotulo="Telefone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  ajuda="Com DDD."
                  defaultValue={valor(CAMPO_CONTATO.telefone, contato?.telefone ?? null)}
                  erro={campos[CAMPO_CONTATO.telefone]}
                  maxLength={20}
                />
              </div>
              <AreaTexto
                id={id('observacao')}
                name={CAMPO_CONTATO.observacao}
                rotulo="Observação"
                ajuda="Horário de atendimento, assunto de que essa pessoa cuida, o que ajudar a nossa equipe."
                rows={3}
                limite={LIMITE_CONTATO.observacao}
                defaultValue={valor(CAMPO_CONTATO.observacao, contato?.observacao ?? null)}
                erro={campos[CAMPO_CONTATO.observacao]}
                maxLength={LIMITE_CONTATO.observacao}
              />

              <BotaoSalvar existe={contato !== null} salvo={Boolean(salvo.salvo)} />
            </form>

            {contato !== null ? (
              <form action={enviarRemover}>
                <input type="hidden" name="_csrf" value={tokenCsrf} />
                <input type="hidden" name={CAMPO_CONTATO.tipo} value={tipo} />
                <BotaoRemover />
                <p className="mt-2 max-w-[52ch] text-xs leading-relaxed text-muted">
                  Remover esvazia o papel. O registro de quem esteve nele continua no histórico.
                </p>
              </form>
            ) : null}
          </>
        ) : contato === null ? (
          <p className="text-sm text-muted">
            Ainda não há ninguém neste papel. Quem administra a conta da sua empresa na Central pode
            informar o contato.
          </p>
        ) : null}
      </div>
    </Secao>
  );
}

/**
 * Contatos da empresa na Central (seção 5.2, terceiro item).
 *
 * A ordem da página é a da pergunta que a pessoa traz: quem está em cada papel
 * que eu mantenho, quem mais a Flex tem registrado, e o que já mudou. Os três
 * papéis vêm primeiro porque são a razão de a tela existir; o bloco de leitura
 * só aparece quando há o que mostrar, para não ocupar a tela com um vazio que
 * não é da empresa resolver.
 */
export function ContatosDaEmpresa({
  dados,
  acaoSalvar,
  acaoRemover,
  tokenCsrf,
}: ContatosDaEmpresaProps) {
  return (
    <div className="space-y-8">
      <CabecalhoTarefa
        titulo="Contatos da empresa"
        apoio={
          dados.podeEditar
            ? 'Quem a nossa equipe procura em cada assunto da sua conta. Você mantém os três aqui mesmo.'
            : 'Quem a nossa equipe procura em cada assunto da sua conta.'
        }
      />

      {TIPOS_CONTATO_CENTRAL.map((tipo) => (
        <BlocoDoPapel
          key={tipo}
          tipo={tipo}
          contato={dados.gerenciaveis[tipo]}
          podeEditar={dados.podeEditar}
          acaoSalvar={acaoSalvar}
          acaoRemover={acaoRemover}
          tokenCsrf={tokenCsrf}
        />
      ))}

      {dados.outros.length > 0 ? (
        <Secao
          titulo="Outros contatos registrados"
          // Sem promessa de caminho que não existe: não há pedido de alteração
          // de contato (`dados-sensiveis.ts` só aceita as cinco colunas da
          // ficha). Quem muda estes é quem atende a empresa, e a frase diz isso.
          apoio="Registrados pela nossa equipe ou vindos do seu cadastro. Para corrigir algum deles, fale com quem atende a sua empresa."
          acessorio={
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Mantidos pela Flex
            </span>
          }
        >
          <dl className="divide-y divide-line">
            {dados.outros.map((outro) => (
              <div key={outro.papel} className="py-3.5 first:pt-0 last:pb-0">
                <dt className="text-[0.8125rem] font-medium text-ink-soft">{outro.papel}</dt>
                <dd className="mt-1">
                  <PessoaResumida contato={outro} />
                </dd>
              </div>
            ))}
          </dl>
        </Secao>
      ) : null}

      <Secao
        titulo="Histórico de alterações"
        apoio="As alterações de contato feitas nesta tela, com quem as fez e o que mudou."
      >
        {dados.historico.length === 0 ? (
          <p className="text-sm text-muted">
            Nenhuma alteração por aqui ainda.{' '}
            {dados.podeEditar
              ? 'O histórico começa no primeiro contato que você salvar.'
              : 'Quando alguém da sua empresa alterar um contato, a mudança aparece aqui.'}
          </p>
        ) : (
          <ol className="divide-y divide-line">
            {dados.historico.map((item) => (
              <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                <p className="text-[0.9375rem] text-ink">
                  <span className="font-medium">{item.papel ?? 'Contato'}</span>
                  {item.removido ? (
                    <> · contato removido</>
                  ) : (
                    <>
                      {' · '}
                      {item.campo}
                      {': '}
                      <span className="text-muted line-through decoration-muted/60">
                        {item.de ?? 'vazio'}
                      </span>{' '}
                      <span aria-hidden="true" className="text-muted">
                        →
                      </span>{' '}
                      <span className="break-words">{item.para ?? 'vazio'}</span>
                    </>
                  )}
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
            Mostrando as {dados.historico.length} alterações mais recentes, de{' '}
            {dados.historicoTotal} no total. Para consultar as anteriores, fale com quem atende a
            sua empresa.
          </p>
        ) : null}
      </Secao>
    </div>
  );
}
