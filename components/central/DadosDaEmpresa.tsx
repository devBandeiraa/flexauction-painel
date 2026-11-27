'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { Check, Lock } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Selecao } from '@/components/ui/Selecao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import {
  ESTADO_DADOS_EMPRESA_INICIAL,
  type EstadoDadosEmpresa,
  type EstadoPedidoAlteracao,
} from '@/lib/central/estados';
import type { MeuCadastro } from '@/lib/central/meu-cadastro';
import type { Solicitacao } from '@/lib/cadastro/solicitacoes-cadastrais';
import {
  PedidosDeAlteracao,
  type OpcaoCampoSensivel,
} from '@/components/central/PedidosDeAlteracao';

export type DadosDaEmpresaProps = {
  dados: MeuCadastro;
  acao: (anterior: EstadoDadosEmpresa, dados: FormData) => Promise<EstadoDadosEmpresa>;
  tokenCsrf: string;
  ufs: readonly string[];
  /** Endereço do cadastro, para quando a edição ainda é lá. */
  rotaDoCadastro: string;
  /** Pedidos de alteração de dado sensível desta empresa (tarefa 4.4). */
  pedidos: readonly Solicitacao[];
  camposSensiveis: readonly OpcaoCampoSensivel[];
  podePedirAlteracao: boolean;
  acaoPedido: (
    anterior: EstadoPedidoAlteracao,
    dados: FormData,
  ) => Promise<EstadoPedidoAlteracao>;
  acaoCancelamento: (
    anterior: EstadoPedidoAlteracao,
    dados: FormData,
  ) => Promise<EstadoPedidoAlteracao>;
};

/** Bloco da ficha: título, apoio quando ajuda, e o conteúdo. */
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
 * Par rótulo/valor da parte só de leitura.
 *
 * `<dl>` de verdade, e não duas `<div>` com tamanhos de fonte diferentes: o
 * leitor de tela anuncia "termo, descrição" e a relação entre os dois existe
 * sem depender de a pessoa ver o alinhamento.
 */
function Linha({ rotulo, valor }: { rotulo: string; valor: string | null }) {
  return (
    <div className="py-2.5 first:pt-0 last:pb-0">
      <dt className="text-[0.8125rem] font-medium text-ink-soft">{rotulo}</dt>
      <dd className="mt-0.5 break-words text-[0.9375rem] text-ink">
        {valor === null || valor === '' ? (
          <span className="text-muted">Não informado</span>
        ) : (
          valor
        )}
      </dd>
    </div>
  );
}

function ListaDeLeitura({ children }: { children: React.ReactNode }) {
  return <dl className="divide-y divide-line">{children}</dl>;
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
 * Dados da empresa na Central (seção 5.2).
 *
 * A tela tem três partes, e a ordem é a da pergunta que a pessoa traz: o que
 * está registrado sobre a minha empresa, o que eu posso mudar agora, e o que
 * já mudou. Os dados sob conferência da Flex vêm primeiro porque são os que
 * identificam a empresa — e porque dizer logo que eles não se editam aqui
 * evita a procura pelo campo que não existe.
 *
 * O formulário é não controlado (`defaultValue`): é assim que o texto da
 * pessoa sobrevive a uma recusa do servidor. Depois de uma gravação os campos
 * continuam com o que ela escreveu, e não com a forma normalizada que ficou no
 * banco — quem quiser ver o valor canônico recarrega a página.
 */
export function DadosDaEmpresa({
  dados,
  acao,
  tokenCsrf,
  ufs,
  rotaDoCadastro,
  pedidos,
  camposSensiveis,
  podePedirAlteracao,
  acaoPedido,
  acaoCancelamento,
}: DadosDaEmpresaProps) {
  const [estado, enviar] = useFormState(acao, ESTADO_DADOS_EMPRESA_INICIAL);
  const formulario = React.useRef<HTMLFormElement>(null);

  React.useEffect(() => {
    if (!estado.tentativa) return;
    const primeiro = formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (primeiro) {
      primeiro.focus();
      return;
    }
    formulario.current?.scrollIntoView({ block: 'start' });
  }, [estado.tentativa]);

  const campos = estado.campos ?? {};
  const valor = (nome: keyof MeuCadastro['valores']) =>
    estado.valores?.[nome] ?? dados.valores[nome] ?? '';

  const editavel = dados.podeEditar && !estado.bloqueado;
  /**
   * Por que a edição não está aqui, do ponto de vista **de agora**.
   *
   * `dados.modo` é do render anterior. Quando o servidor recusa por
   * `cadastro_em_preenchimento`, quem está olhando é um administrador, e dizer
   * a ele que "o seu perfil não altera" seria falso — e contradiria o aviso
   * logo acima, que diz a verdade.
   */
  const motivoDaLeitura: MeuCadastro['modo'] = estado.bloqueado ? 'NO_CADASTRO' : dados.modo;
  const veioDoCadastro = Object.values(dados.origem).some((o) => o === 'CADASTRO');

  return (
    <div className="space-y-8">
      <CabecalhoTarefa
        titulo="Minha empresa"
        apoio="O que está registrado sobre a sua empresa hoje. Endereço, contato e nome fantasia você altera aqui mesmo."
      />

      {estado.salvo ? (
        <Aviso
          tom="sucesso"
          urgente
          titulo={
            estado.alterados && estado.alterados.length > 0
              ? 'Dados atualizados'
              : 'Nada para alterar'
          }
        >
          {estado.alterados && estado.alterados.length > 0 ? (
            <p>
              Alteramos {estado.alterados.length === 1 ? 'o campo' : 'os campos'}{' '}
              {estado.alterados.join(', ')}. A mudança fica registrada no histórico abaixo.
            </p>
          ) : (
            <p>Conferimos os campos e nenhum valor estava diferente do que já estava gravado.</p>
          )}
        </Aviso>
      ) : null}

      {estado.erro ? (
        <Aviso tom="erro" urgente titulo="Não foi possível salvar">
          <p>{estado.erro}</p>
          {estado.bloqueado ? (
            <p className="mt-1.5">
              <a className="font-medium underline underline-offset-2" href={rotaDoCadastro}>
                Abrir o cadastro
              </a>
            </p>
          ) : null}
        </Aviso>
      ) : null}

      {/* Parte 1 — o que a Flex confere. Sempre leitura. */}
      <Secao
        titulo="Identificação da empresa"
        apoio={
          // A segunda frase promete uma ação, e só aparece para quem a tem:
          // dizer "você pede aqui mesmo" a quem lê, logo abaixo, que o perfil
          // dele não pede é prometer e desdizer na mesma seção.
          podePedirAlteracao && motivoDaLeitura !== 'NO_CADASTRO'
            ? 'Razão social, CNPJ e representante legal constam do contrato. A alteração desses dados passa por conferência da nossa equipe — você pede aqui mesmo, logo abaixo.'
            : 'Razão social, CNPJ e representante legal constam do contrato. A alteração desses dados passa por conferência da nossa equipe.'
        }
        acessorio={
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Sob conferência da Flex
          </span>
        }
      >
        <ListaDeLeitura>
          <Linha rotulo="Razão social" valor={dados.sobAprovacao.razaoSocial} />
          <Linha rotulo="CNPJ" valor={dados.sobAprovacao.cnpjFormatado} />
          <Linha rotulo="Representante legal" valor={dados.sobAprovacao.representanteNome} />
          <Linha rotulo="Cargo do representante" valor={dados.sobAprovacao.representanteCargo} />
          <Linha rotulo="Poderes do representante" valor={dados.sobAprovacao.representantePoderes} />
        </ListaDeLeitura>

        <PedidosDeAlteracao
          pedidos={pedidos}
          campos={camposSensiveis}
          // Com cadastro em rascunho, estes dados são campos do próprio
          // cadastro: pedir aprovação de um valor que a empresa muda sozinha
          // na tela ao lado é o mesmo "dois lugares para editar" que o
          // formulário abaixo recusa. O serviço confere de novo.
          podePedir={podePedirAlteracao && motivoDaLeitura !== 'NO_CADASTRO'}
          motivoSemPedido={
            motivoDaLeitura === 'NO_CADASTRO'
              ? 'Seu cadastro ainda está em preenchimento, e lá você altera estes dados sozinho. Depois do envio, a alteração deles passa a ser pedido.'
              : undefined
          }
          acaoPedido={acaoPedido}
          acaoCancelamento={acaoCancelamento}
          tokenCsrf={tokenCsrf}
        />
      </Secao>

      {/* Parte 2 — o que a empresa muda sozinha. */}
      {editavel ? (
        <form ref={formulario} action={enviar} noValidate className="space-y-8">
          <input type="hidden" name="_csrf" value={tokenCsrf} />

          {veioDoCadastro ? (
            <Aviso tom="informacao" titulo="Valores vindos do seu cadastro">
              <p>
                Parte dos campos abaixo mostra o que você informou no cadastro. Ao salvar, eles
                passam a valer como os dados atuais da empresa.
              </p>
            </Aviso>
          ) : null}

          <Secao titulo="Nome e inscrições">
            <div className="space-y-5">
              <Campo
                id="nomeFantasia"
                name="nomeFantasia"
                rotulo="Nome fantasia"
                ajuda="Como a empresa é conhecida. Aparece no alto da Central."
                autoComplete="organization"
                defaultValue={valor('nomeFantasia')}
                erro={campos.nomeFantasia}
                maxLength={200}
              />
              <div className="grid gap-5 sm:grid-cols-2">
                <Campo
                  id="inscricaoEstadual"
                  name="inscricaoEstadual"
                  rotulo="Inscrição estadual"
                  defaultValue={valor('inscricaoEstadual')}
                  erro={campos.inscricaoEstadual}
                  maxLength={30}
                />
                <Campo
                  id="inscricaoMunicipal"
                  name="inscricaoMunicipal"
                  rotulo="Inscrição municipal"
                  defaultValue={valor('inscricaoMunicipal')}
                  erro={campos.inscricaoMunicipal}
                  maxLength={30}
                />
              </div>
            </div>
          </Secao>

          <Secao titulo="Endereço">
            <div className="space-y-5">
              <div className="grid gap-5 sm:grid-cols-[minmax(0,10rem)_1fr]">
                <Campo
                  id="cep"
                  name="cep"
                  rotulo="CEP"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  defaultValue={valor('cep')}
                  erro={campos.cep}
                  maxLength={9}
                />
                <Campo
                  id="logradouro"
                  name="logradouro"
                  rotulo="Logradouro"
                  autoComplete="address-line1"
                  defaultValue={valor('logradouro')}
                  erro={campos.logradouro}
                  maxLength={160}
                />
              </div>
              <div className="grid gap-5 sm:grid-cols-[minmax(0,8rem)_1fr]">
                <Campo
                  id="numero"
                  name="numero"
                  rotulo="Número"
                  // Sem texto de ajuda: na dupla com Complemento, a linha de
                  // ajuda empurrava só este campo para baixo e os dois ficavam
                  // desalinhados. Quem não tem número escreve "S/N", e é o que
                  // o erro do servidor diz se o campo vier vazio.
                  placeholder="S/N"
                  defaultValue={valor('numero')}
                  erro={campos.numero}
                  maxLength={20}
                />
                <Campo
                  id="complemento"
                  name="complemento"
                  rotulo="Complemento"
                  autoComplete="address-line2"
                  defaultValue={valor('complemento')}
                  erro={campos.complemento}
                  maxLength={80}
                />
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                <Campo
                  id="bairro"
                  name="bairro"
                  rotulo="Bairro"
                  defaultValue={valor('bairro')}
                  erro={campos.bairro}
                  maxLength={80}
                />
                <Campo
                  id="cidade"
                  name="cidade"
                  rotulo="Cidade"
                  autoComplete="address-level2"
                  defaultValue={valor('cidade')}
                  erro={campos.cidade}
                  maxLength={80}
                />
              </div>
              <div className="sm:max-w-[12rem]">
                <Selecao
                  id="uf"
                  name="uf"
                  rotulo="UF"
                  vazio="Escolha"
                  opcoes={ufs.map((uf) => ({ valor: uf, rotulo: uf }))}
                  defaultValue={valor('uf')}
                  erro={campos.uf}
                />
              </div>
            </div>
          </Secao>

          <Secao
            titulo="Contato institucional"
            apoio="É por aqui que a nossa equipe procura a empresa quando o assunto não é de uma pessoa específica."
          >
            <div className="space-y-5">
              <div className="grid gap-5 sm:grid-cols-2">
                <Campo
                  id="emailGeral"
                  name="emailGeral"
                  rotulo="E-mail institucional"
                  type="email"
                  autoComplete="email"
                  defaultValue={valor('emailGeral')}
                  erro={campos.emailGeral}
                  maxLength={254}
                />
                <Campo
                  id="telefoneGeral"
                  name="telefoneGeral"
                  rotulo="Telefone da empresa"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  defaultValue={valor('telefoneGeral')}
                  erro={campos.telefoneGeral}
                  maxLength={20}
                />
              </div>
              <Campo
                id="site"
                name="site"
                rotulo="Site"
                ajuda="Opcional, como flexauction.com.br."
                autoComplete="url"
                defaultValue={valor('site')}
                erro={campos.site}
                maxLength={200}
              />
            </div>
          </Secao>

          <BarraDeSalvar salvo={Boolean(estado.salvo)} />
        </form>
      ) : (
        <Secao
          titulo="Endereço e contato"
          apoio={
            motivoDaLeitura === 'NO_CADASTRO'
              ? 'Estes dados estão sendo preenchidos no seu cadastro. Enquanto ele não for enviado, a alteração é por lá — assim não existem dois lugares gravando o mesmo dado.'
              : 'Seu perfil vê estes dados e não os altera. Quem administra a conta da sua empresa na Central pode mudá-los.'
          }
        >
          <ListaDeLeitura>
            <Linha rotulo="Nome fantasia" valor={dados.valores.nomeFantasia} />
            <Linha rotulo="Inscrição estadual" valor={dados.valores.inscricaoEstadual} />
            <Linha rotulo="Inscrição municipal" valor={dados.valores.inscricaoMunicipal} />
            <Linha rotulo="CEP" valor={dados.valores.cep} />
            <Linha
              rotulo="Endereço"
              valor={
                [
                  [dados.valores.logradouro, dados.valores.numero].filter(Boolean).join(', '),
                  dados.valores.complemento,
                  dados.valores.bairro,
                  [dados.valores.cidade, dados.valores.uf].filter(Boolean).join(' — '),
                ]
                  .filter((parte) => parte !== '')
                  .join(' · ') || null
              }
            />
            <Linha rotulo="E-mail institucional" valor={dados.valores.emailGeral} />
            <Linha rotulo="Telefone da empresa" valor={dados.valores.telefoneGeral} />
            <Linha rotulo="Site" valor={dados.valores.site} />
          </ListaDeLeitura>

          {motivoDaLeitura === 'NO_CADASTRO' ? (
            <p className="mt-5">
              <a className="text-sm font-medium text-coral-deep underline underline-offset-2 hover:text-ink" href={rotaDoCadastro}>
                Ir para o cadastro
              </a>
            </p>
          ) : null}
        </Secao>
      )}

      {/* Parte 3 — o que já mudou. */}
      <Secao
        titulo="Histórico de alterações"
        apoio="As alterações feitas nesta tela, com quem as fez e o que mudou."
      >
        {dados.historico.length === 0 ? (
          <p className="text-sm text-muted">
            Nenhuma alteração por aqui ainda. O histórico começa na primeira que você salvar.
          </p>
        ) : (
          <ol className="divide-y divide-line">
            {dados.historico.map((item) => (
              <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                <p className="text-[0.9375rem] text-ink">
                  <span className="font-medium">{item.campo}</span>
                  {': '}
                  <span className="text-muted line-through decoration-muted/60">
                    {item.de ?? 'vazio'}
                  </span>{' '}
                  <span aria-hidden="true" className="text-muted">
                    →
                  </span>{' '}
                  <span className="break-words">{item.para ?? 'vazio'}</span>
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {quandoLegivel(item.quando)}
                  {item.autor ? ` · ${item.autor}` : ''}
                </p>
              </li>
            ))}
          </ol>
        )}

        {/* O corte é dito, não escondido: a lista vem limitada do servidor, e
            sem esta linha a tela daria a entender que não houve mais nada. */}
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

/**
 * Barra de salvar. No celular ela acompanha a rolagem, pelo mesmo motivo
 * medido no formulário do cadastro: num formulário desta altura, botão só no
 * fim significa rolar até o fim para descobrir que o servidor recusou um campo
 * do começo. O texto de apoio fica no fluxo da página, não dentro da barra —
 * em 320px a barra com texto cobria o campo que a pessoa estava preenchendo.
 */
function BarraDeSalvar({ salvo }: { salvo: boolean }) {
  const { pending } = useFormStatus();

  return (
    <div className="lg:flex lg:items-center lg:justify-between lg:gap-6">
      <p className="mb-3.5 max-w-[46ch] text-xs leading-relaxed text-muted lg:mb-0">
        Salvar confere os campos e atualiza os dados da empresa na hora. A alteração entra no
        histórico, com o seu nome.
      </p>
      <div className="sticky bottom-0 -mx-5 border-t border-line bg-surface px-5 py-3.5 shadow-[0_-4px_12px_-8px_rgba(16,24,40,0.25)] sm:-mx-8 sm:px-8 lg:static lg:mx-0 lg:shrink-0 lg:border-t-0 lg:bg-transparent lg:p-0 lg:shadow-none">
        <Botao
          type="submit"
          tamanho="lg"
          largura="cheia"
          carregando={pending}
          rotuloCarregando="Salvando os dados da empresa"
          className="sm:w-auto"
        >
          {salvo && !pending ? (
            <>
              <Check className="h-4 w-4" aria-hidden="true" />
              Salvo
            </>
          ) : (
            'Salvar alterações'
          )}
        </Botao>
      </div>
    </div>
  );
}
