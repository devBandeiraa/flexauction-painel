'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import Link from 'next/link';
import { Check, Mail, Phone } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Selecao } from '@/components/ui/Selecao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import {
  CAMPO_COBRANCA,
  ESTADO_COBRANCA_INICIAL,
  LIMITE_COBRANCA,
  type EstadoCobranca,
} from '@/lib/central/dados-cobranca-tipos';
import type { DadosDeCobranca as Dados } from '@/lib/central/dados-cobranca';

type AcaoCobranca = (anterior: EstadoCobranca, dados: FormData) => Promise<EstadoCobranca>;

export type DadosDeCobrancaProps = {
  dados: Dados;
  /** As UFs vêm do servidor, da mesma lista que a validação cobra. */
  ufs: readonly string[];
  acaoSalvar: AcaoCobranca;
  tokenCsrf: string;
};

/** Bloco da tela: título, apoio e conteúdo — o mesmo de "Contatos". */
function Secao({
  titulo,
  apoio,
  children,
}: {
  titulo: string;
  apoio?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-t border-line pt-7 first:border-t-0 first:pt-0">
      <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-navy">
        {titulo}
      </h2>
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
      {/* Medida de leitura: a observação para a nota chega a 600 caracteres, e
          sem teto ela atravessaria 1440 px numa linha de 110 caracteres. */}
      <dd className="mt-0.5 max-w-[70ch] whitespace-pre-line break-words text-[0.9375rem] text-ink">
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
 * O endereço em uma linha legível, do jeito que se escreve num envelope.
 *
 * Montar a frase aqui, e não no servidor, é de propósito: o servidor guarda o
 * endereço em partes porque a nota precisa delas separadas, e a tela é o único
 * lugar que quer a frase.
 */
function enderecoEmLinha(v: Dados['valores']): string | null {
  const rua = [v.logradouro, v.numero].filter(Boolean).join(', ');
  const comComplemento = [rua, v.complemento].filter(Boolean).join(' — ');
  const cidadeUf = [v.cidade, v.uf].filter(Boolean).join('/');
  const fim = [v.bairro, cidadeUf, v.cep].filter(Boolean).join(' · ');
  const tudo = [comComplemento, fim].filter((p) => p !== '').join('\n');
  return tudo === '' ? null : tudo;
}

function BotaoSalvar() {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      carregando={pending}
      rotuloCarregando="Salvando os dados de cobrança"
      largura="cheia"
      className="sm:w-auto"
    >
      Salvar dados de cobrança
    </Botao>
  );
}

/** Quem é o responsável hoje, com os canais dele. Leitura, não escolha. */
function ResponsavelAtual({ contato }: { contato: NonNullable<Dados['contato']> }) {
  return (
    <div className="space-y-1">
      <p className="text-[0.9375rem] font-medium text-ink">{contato.nome}</p>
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
          <span className="inline-flex items-center gap-1.5">
            <Phone className="h-3.5 w-3.5 shrink-0 text-muted" aria-label="Telefone" />
            {contato.telefone}
          </span>
        ) : null}
      </div>
      {contato.removido ? (
        <p className="pt-1 text-sm leading-relaxed text-muted">
          Esse contato foi removido da lista de contatos da empresa. Enquanto ninguém novo for
          indicado, falamos com quem administra a conta.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Dados de cobrança e contato financeiro da empresa (seção 5.5, tarefa 5.9).
 *
 * Um formulário só para a tela inteira, e não um por bloco como em "Contatos":
 * aqui os campos descrevem **um** assunto — para onde a cobrança vai —, e
 * salvar o endereço sem salvar o CNPJ de faturamento deixaria a nota meio
 * pronta. A validação de conjunto do servidor (endereço completo, razão social
 * com CNPJ) só faz sentido com os campos chegando juntos.
 *
 * Quem não tem a permissão de gravar vê os mesmos dados em leitura, com o aviso
 * de quem faz a mudança — e não um bloco escondido, que deixaria a pessoa sem
 * saber onde o dado dela é mantido.
 */
export function DadosDeCobranca({ dados, ufs, acaoSalvar, tokenCsrf }: DadosDeCobrancaProps) {
  const [estado, enviar] = useFormState(acaoSalvar, ESTADO_COBRANCA_INICIAL);
  const formulario = React.useRef<HTMLFormElement>(null);

  React.useEffect(() => {
    if (!estado.tentativa) return;
    const primeiro = formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (primeiro) primeiro.focus();
  }, [estado.tentativa]);

  const campos = estado.campos ?? {};
  const valor = (nome: string, doBanco: string) => estado.valores?.[nome] ?? doBanco;

  const opcoesUf = [
    { valor: '', rotulo: 'Sem UF' },
    ...ufs.map((uf) => ({ valor: uf, rotulo: uf })),
  ];

  const opcoesContato = [
    { valor: '', rotulo: 'Ninguém indicado' },
    ...dados.contatosEscolhiveis.map((c) => ({
      valor: c.id,
      rotulo: c.email ? `${c.nome} · ${c.email}` : c.nome,
    })),
  ];

  // O contato escolhido pode ter sido removido depois da escolha. Sem esta
  // opção o `<select>` cairia em "Ninguém indicado", e salvar sem tocar no
  // campo apagaria silenciosamente a indicação gravada.
  const escolhidoFaltando =
    dados.contato !== null && !dados.contatosEscolhiveis.some((c) => c.id === dados.contato?.id);
  if (escolhidoFaltando && dados.contato) {
    opcoesContato.push({
      valor: dados.contato.id,
      rotulo: `${dados.contato.nome} (removido dos contatos)`,
    });
  }

  const endereco = enderecoEmLinha(dados.valores);

  return (
    <div className="space-y-7">
      <CabecalhoTarefa
        titulo="Dados de cobrança"
        apoio="Para onde a fatura, a nota fiscal e os avisos de cobrança da sua empresa vão, e quem responde por eles."
      />

      {dados.vazio ? (
        <Aviso tom="informacao" titulo="Nenhum dado de cobrança informado">
          <p>
            Enquanto esta página estiver vazia, usamos o cadastro da sua empresa: o endereço, a
            razão social e o CNPJ que você informou na admissão, e o contato financeiro cadastrado
            em{' '}
            <Link href="/central/contatos" className="underline underline-offset-2">
              Contatos
            </Link>
            .
          </p>
        </Aviso>
      ) : null}

      {!dados.podeEditar ? (
        <Aviso tom="informacao" titulo="Esta página é de leitura para o seu perfil">
          <p>
            A alteração dos dados de cobrança é de quem responde pelo financeiro da sua empresa na
            Central. Se algo aqui está errado, fale com essa pessoa.
          </p>
        </Aviso>
      ) : null}

      {estado.erro ? (
        <Aviso tom="erro" urgente titulo="Não foi possível salvar">
          <p>{estado.erro}</p>
        </Aviso>
      ) : null}
      {estado.salvo ? (
        <Aviso
          tom={estado.alterados && estado.alterados.length > 0 ? 'sucesso' : 'informacao'}
          urgente
          titulo={
            estado.alterados && estado.alterados.length > 0
              ? 'Dados de cobrança atualizados'
              : 'Nada para alterar'
          }
        >
          {estado.alterados && estado.alterados.length > 0 ? (
            <p>
              Alteramos {estado.alterados.length === 1 ? 'o campo' : 'os campos'}{' '}
              {estado.alterados.join(', ')}. A mudança fica no histórico, no fim da página.
            </p>
          ) : (
            <p>Conferimos os campos e nenhum valor estava diferente do que já estava gravado.</p>
          )}
        </Aviso>
      ) : null}

      {dados.podeEditar ? (
        <form
          ref={formulario}
          action={enviar}
          noValidate
          className="space-y-7"
          // `key` amarrado à resposta: depois de gravar, o formulário renasce
          // com o valor que ficou no banco, em vez de manter na tela o texto
          // antigo de um campo que a pessoa acabou de mudar.
          key={estado.tentativa ?? 0}
        >
          <input type="hidden" name="_csrf" value={tokenCsrf} />

          <Secao
            titulo="Onde avisamos"
            apoio="Deixe em branco para falarmos com o contato financeiro da empresa."
          >
            <div className="grid gap-5 sm:grid-cols-2">
              <Campo
                id="cobranca-email"
                name={CAMPO_COBRANCA.email}
                rotulo="E-mail de cobrança"
                type="email"
                inputMode="email"
                autoComplete="email"
                ajuda="Opcional. Pode ser uma caixa compartilhada, como financeiro@."
                defaultValue={valor(CAMPO_COBRANCA.email, dados.crus.email)}
                erro={campos[CAMPO_COBRANCA.email]}
                maxLength={LIMITE_COBRANCA.email}
              />
              <Campo
                id="cobranca-telefone"
                name={CAMPO_COBRANCA.telefone}
                rotulo="Telefone de cobrança"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                ajuda="Opcional. Com DDD."
                defaultValue={valor(CAMPO_COBRANCA.telefone, dados.crus.telefone)}
                erro={campos[CAMPO_COBRANCA.telefone]}
                maxLength={20}
              />
            </div>
          </Secao>

          <Secao
            titulo="Endereço de faturamento"
            apoio="O endereço que sai na nota, quando é diferente do endereço do cadastro. Informe o conjunto todo ou deixe tudo em branco."
          >
            <div className="space-y-5">
              <div className="grid gap-5 sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)]">
                <Campo
                  id="cobranca-cep"
                  name={CAMPO_COBRANCA.cep}
                  rotulo="CEP"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  defaultValue={valor(CAMPO_COBRANCA.cep, dados.crus.cep)}
                  erro={campos[CAMPO_COBRANCA.cep]}
                  maxLength={9}
                />
                <Campo
                  id="cobranca-logradouro"
                  name={CAMPO_COBRANCA.logradouro}
                  rotulo="Logradouro"
                  autoComplete="address-line1"
                  defaultValue={valor(CAMPO_COBRANCA.logradouro, dados.crus.logradouro)}
                  erro={campos[CAMPO_COBRANCA.logradouro]}
                  maxLength={LIMITE_COBRANCA.logradouro}
                />
              </div>
              <div className="grid gap-5 sm:grid-cols-[minmax(0,7rem)_minmax(0,1fr)]">
                <Campo
                  id="cobranca-numero"
                  name={CAMPO_COBRANCA.numero}
                  rotulo="Número"
                  defaultValue={valor(CAMPO_COBRANCA.numero, dados.crus.numero)}
                  erro={campos[CAMPO_COBRANCA.numero]}
                  maxLength={LIMITE_COBRANCA.numero}
                />
                <Campo
                  id="cobranca-complemento"
                  name={CAMPO_COBRANCA.complemento}
                  rotulo="Complemento"
                  ajuda="Opcional."
                  defaultValue={valor(CAMPO_COBRANCA.complemento, dados.crus.complemento)}
                  erro={campos[CAMPO_COBRANCA.complemento]}
                  maxLength={LIMITE_COBRANCA.complemento}
                />
              </div>
              <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,7rem)]">
                <Campo
                  id="cobranca-bairro"
                  name={CAMPO_COBRANCA.bairro}
                  rotulo="Bairro"
                  defaultValue={valor(CAMPO_COBRANCA.bairro, dados.crus.bairro)}
                  erro={campos[CAMPO_COBRANCA.bairro]}
                  maxLength={LIMITE_COBRANCA.bairro}
                />
                <Campo
                  id="cobranca-cidade"
                  name={CAMPO_COBRANCA.cidade}
                  rotulo="Cidade"
                  autoComplete="address-level2"
                  defaultValue={valor(CAMPO_COBRANCA.cidade, dados.crus.cidade)}
                  erro={campos[CAMPO_COBRANCA.cidade]}
                  maxLength={LIMITE_COBRANCA.cidade}
                />
                <Selecao
                  id="cobranca-uf"
                  name={CAMPO_COBRANCA.uf}
                  rotulo="UF"
                  opcoes={opcoesUf}
                  defaultValue={valor(CAMPO_COBRANCA.uf, dados.crus.uf)}
                  erro={campos[CAMPO_COBRANCA.uf]}
                />
              </div>
            </div>
          </Secao>

          <Secao
            titulo="Para quem a nota é emitida"
            apoio="Só preencha se a nota sai para outra razão social do seu grupo. Isto não altera o cadastro da empresa, que continua sendo conferido pela Flex."
          >
            <div className="grid gap-5 sm:grid-cols-2">
              <Campo
                id="cobranca-razao"
                name={CAMPO_COBRANCA.razaoSocial}
                rotulo="Razão social de faturamento"
                defaultValue={valor(CAMPO_COBRANCA.razaoSocial, dados.crus.razaoSocial)}
                erro={campos[CAMPO_COBRANCA.razaoSocial]}
                maxLength={LIMITE_COBRANCA.razaoSocial}
              />
              <Campo
                id="cobranca-cnpj"
                name={CAMPO_COBRANCA.cnpj}
                rotulo="CNPJ de faturamento"
                inputMode="numeric"
                ajuda="Catorze dígitos. Razão social e CNPJ andam juntos."
                defaultValue={valor(CAMPO_COBRANCA.cnpj, dados.crus.cnpj)}
                erro={campos[CAMPO_COBRANCA.cnpj]}
                maxLength={18}
              />
            </div>
            <div className="mt-5">
              <AreaTexto
                id="cobranca-observacao"
                name={CAMPO_COBRANCA.observacao}
                rotulo="Observação para a nota"
                ajuda="Opcional: centro de custo, número de pedido interno, o que precisar constar."
                rows={3}
                defaultValue={valor(CAMPO_COBRANCA.observacao, dados.crus.observacao)}
                erro={campos[CAMPO_COBRANCA.observacao]}
                maxLength={LIMITE_COBRANCA.observacao}
              />
            </div>
          </Secao>

          <Secao
            titulo="Contato financeiro responsável"
            apoio="Quem procuramos quando o assunto é cobrança. A lista são os contatos financeiros cadastrados pela sua empresa."
          >
            {dados.contatosEscolhiveis.length === 0 ? (
              <div className="space-y-4">
                <p className="max-w-[60ch] text-sm leading-relaxed text-muted">
                  Sua empresa ainda não tem contato financeiro cadastrado. Informe um em{' '}
                  <Link
                    href="/central/contatos"
                    className="underline decoration-line-strong underline-offset-2 hover:text-ink hover:decoration-ink"
                  >
                    Contatos
                  </Link>{' '}
                  e ele aparece aqui para ser indicado.
                </p>
                {/* O campo continua no formulário, escondido, com o valor que já
                    está gravado: sem ele, salvar nesta situação apagaria a
                    indicação antiga sem ninguém ter pedido. */}
                <input
                  type="hidden"
                  name={CAMPO_COBRANCA.contato}
                  value={dados.crus.contato}
                />
              </div>
            ) : (
              <div className="grid gap-5 sm:grid-cols-2">
                <Selecao
                  id="cobranca-contato"
                  name={CAMPO_COBRANCA.contato}
                  rotulo="Responsável"
                  opcoes={opcoesContato}
                  ajuda="Mantido em Contatos, não aqui."
                  defaultValue={valor(CAMPO_COBRANCA.contato, dados.crus.contato)}
                  erro={campos[CAMPO_COBRANCA.contato]}
                />
              </div>
            )}
          </Secao>

          <div className="border-t border-line pt-7">
            <BotaoSalvar />
          </div>
        </form>
      ) : (
        <div className="space-y-7">
          <Secao titulo="Onde avisamos">
            <dl className="divide-y divide-line">
              <Linha rotulo="E-mail de cobrança" valor={dados.valores.email} />
              <Linha rotulo="Telefone de cobrança" valor={dados.valores.telefone} />
            </dl>
          </Secao>
          <Secao titulo="Endereço de faturamento">
            <dl className="divide-y divide-line">
              <Linha rotulo="Endereço" valor={endereco} />
            </dl>
          </Secao>
          <Secao titulo="Para quem a nota é emitida">
            <dl className="divide-y divide-line">
              <Linha rotulo="Razão social" valor={dados.valores.razaoSocial} />
              <Linha rotulo="CNPJ" valor={dados.valores.cnpj} />
              <Linha rotulo="Observação para a nota" valor={dados.valores.observacao} />
            </dl>
          </Secao>
          <Secao titulo="Contato financeiro responsável">
            {dados.contato ? (
              <ResponsavelAtual contato={dados.contato} />
            ) : (
              <p className="text-sm leading-relaxed text-muted">
                Ninguém indicado. Falamos com quem administra a conta da sua empresa.
              </p>
            )}
          </Secao>
        </div>
      )}

      <Secao
        titulo="Histórico de alterações"
        apoio={
          dados.historicoTotal > dados.historico.length
            ? `As ${dados.historico.length} mudanças mais recentes, de ${dados.historicoTotal} no total.`
            : undefined
        }
      >
        {dados.historico.length === 0 ? (
          <p className="text-sm leading-relaxed text-muted">
            Nenhuma alteração registrada ainda. Toda mudança feita aqui entra nesta lista, com
            quem fez, quando, e de que valor para qual.
          </p>
        ) : (
          <ol className="divide-y divide-line">
            {dados.historico.map((item) => (
              <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-[0.9375rem] font-medium text-ink">{item.campo}</span>
                  <span className="text-xs text-muted">{quandoLegivel(item.quando)}</span>
                </div>
                <p className="mt-0.5 break-words text-sm text-ink-soft">
                  {item.de === null ? (
                    <>
                      preenchido com <span className="text-ink">{item.para}</span>
                    </>
                  ) : item.para === null ? (
                    <>
                      apagado (era <span className="text-ink">{item.de}</span>)
                    </>
                  ) : (
                    <>
                      de <span className="text-ink">{item.de}</span> para{' '}
                      <span className="text-ink">{item.para}</span>
                    </>
                  )}
                  {item.autor ? <span className="text-muted"> · {item.autor}</span> : null}
                </p>
              </li>
            ))}
          </ol>
        )}
      </Secao>

      {dados.podeEditar ? (
        // O texto inteiro vai num `span`: com o `Link` solto, ele virava item
        // do flex e a frase se reordenava na tela estreita.
        <p className="flex items-start gap-2 text-sm leading-relaxed text-muted">
          <Check className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          <span>
            Nenhum dado de cartão é guardado nesta página. O meio de pagamento fica em{' '}
            <Link
              href="/central/pagamentos"
              className="underline decoration-line-strong underline-offset-2 hover:text-ink hover:decoration-ink"
            >
              Pagamentos
            </Link>
            .
          </span>
        </p>
      ) : null}
    </div>
  );
}
