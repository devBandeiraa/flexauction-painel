'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { Check } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Selecao } from '@/components/ui/Selecao';
import { ESTADO_EMPRESA_INICIAL, type EstadoEmpresa } from '@/lib/cadastro/estados';

export type FormularioEmpresaProps = {
  acao: (anterior: EstadoEmpresa, dados: FormData) => Promise<EstadoEmpresa>;
  tokenCsrf: string;
  /** O que já está gravado no cadastro. Vem do servidor, filtrado pela sessão. */
  gravado: Record<string, string>;
  /**
   * O que foi digitado e guardado como rascunho, sem passar pela validação
   * (tarefa 2.8). Vence o que está gravado, porque é mais recente — e a tela
   * diz isso em voz alta, em vez de trocar os valores em silêncio.
   */
  digitado?: Record<string, string>;
  /** Quando o rascunho foi guardado e por quem, se não foi quem está olhando. */
  rascunho?: { quando: string; autor: string | null } | null;
  /** CNPJ do cadastro, formatado. Mostrado, não editável. */
  cnpjFormatado: string;
  ufs: readonly string[];
  limitePoderes: number;
};

/** Um bloco do formulário: título, uma linha de apoio quando ajuda, e os campos. */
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
      {apoio ? <p className="mt-1.5 max-w-[48ch] text-sm leading-relaxed text-muted">{apoio}</p> : null}
      <div className="mt-5 space-y-5">{children}</div>
    </section>
  );
}

/**
 * Dados da empresa (seção 4.3).
 *
 * Formulário longo, então a ordem importa: identificação, endereço, contato,
 * representante e, por último, os contatos opcionais. Cada bloco é separado por
 * um fio e nomeado — quem volta para corrigir um campo acha o bloco pelo título,
 * sem ler o formulário inteiro.
 *
 * O botão de salvar fica numa barra que acompanha a rolagem no celular. Num
 * formulário desta altura, botão só no fim significa rolar até o fim para
 * descobrir que o servidor recusou um campo do começo.
 */
export function FormularioEmpresa({
  acao,
  tokenCsrf,
  gravado,
  digitado,
  rascunho,
  cnpjFormatado,
  ufs,
  limitePoderes,
}: FormularioEmpresaProps) {
  const [estado, enviar] = useFormState(acao, ESTADO_EMPRESA_INICIAL);
  const formulario = React.useRef<HTMLFormElement>(null);

  /**
   * Muda só quando o rascunho é descartado, e é a chave dos campos.
   *
   * Os campos são não controlados (`defaultValue`), e trocar `defaultValue` de
   * um campo já montado não muda o que está escrito nele — é assim que o texto
   * da pessoa sobrevive a uma recusa do servidor. Mas descartar o rascunho
   * precisa justamente do contrário: os campos têm de voltar ao que está
   * gravado. Remontá-los pela chave é o que faz o descarte aparecer na tela,
   * sem recarregar a página e sem transformar 24 campos em estado controlado.
   */
  const [geracao, setGeracao] = React.useState(0);
  React.useEffect(() => {
    if (estado.descartado) setGeracao((anterior) => anterior + 1);
  }, [estado.tentativa, estado.descartado]);

  React.useEffect(() => {
    if (!estado.tentativa) return;
    const primeiro = formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (primeiro) {
      primeiro.focus();
      return;
    }
    // Sem campo recusado e com resposta nova: ou salvou, ou foi recusa geral.
    // Nos dois casos o aviso está no topo do formulário.
    if (estado.salvo || estado.erro || estado.rascunhoSalvo || estado.descartado) {
      formulario.current?.scrollIntoView({ block: 'start' });
    }
  }, [estado.tentativa, estado.salvo, estado.erro, estado.rascunhoSalvo, estado.descartado]);

  const campos = estado.campos ?? {};
  /**
   * Depois de descartar, o rascunho que a página trouxe no render não vale
   * mais; depois de salvar, o que vale é o que a pessoa tem na tela. Nos dois
   * casos o `digitado` desta renderização está velho.
   */
  const usarDigitado = !estado.descartado && !estado.salvo;
  // Ordem: o que o servidor devolveu, depois o rascunho, depois o gravado. É o
  // texto da pessoa que precisa voltar à tela para ser corrigido.
  const valor = (nome: string) =>
    estado.valores?.[nome] ?? (usarDigitado ? digitado?.[nome] : undefined) ?? gravado[nome] ?? '';
  const mostrarRascunho = Boolean(rascunho) && usarDigitado;

  if (estado.bloqueado) {
    return (
      <Aviso tom="alerta" titulo="Este cadastro já foi enviado" urgente>
        {estado.erro}
      </Aviso>
    );
  }

  return (
    // A chave remonta o formulário quando o rascunho é descartado; ver `geracao`.
    <form key={geracao} ref={formulario} action={enviar} className="space-y-7" noValidate>
      <input type="hidden" name="_csrf" value={tokenCsrf} />

      {estado.erro ? (
        <Aviso key={`erro-${estado.tentativa}`} tom="erro" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      {estado.salvo ? (
        <Aviso key={`ok-${estado.tentativa}`} tom="sucesso" urgente>
          {estado.alterados === 0
            ? 'Nada mudou desde a última vez que você salvou.'
            : 'Dados da empresa salvos. Você pode voltar e alterar enquanto o cadastro não for enviado.'}
        </Aviso>
      ) : null}

      {estado.rascunhoSalvo ? (
        <Aviso key={`rascunho-${estado.tentativa}`} tom="sucesso" urgente>
          {estado.rascunhoVazio
            ? 'Não havia nada para guardar: o formulário está em branco.'
            : 'Guardamos o que você escreveu. Pode fechar a página e continuar depois — ainda falta conferir os campos e salvar no cadastro.'}
        </Aviso>
      ) : null}

      {estado.descartado ? (
        <Aviso key={`descartado-${estado.tentativa}`} tom="informacao" urgente>
          Rascunho descartado. O formulário voltou para o que está salvo no cadastro.
        </Aviso>
      ) : null}

      {Object.keys(campos).length > 0 ? (
        <Aviso key={`campos-${estado.tentativa}`} tom="erro" urgente>
          {Object.keys(campos).length === 1
            ? 'Um campo precisa de correção. Ele está marcado abaixo.'
            : `${Object.keys(campos).length} campos precisam de correção. Eles estão marcados abaixo.`}
        </Aviso>
      ) : null}

      {mostrarRascunho && rascunho ? <AvisoRascunho {...rascunho} /> : null}

      <Secao
        titulo="Identificação da empresa"
        apoio="Como a empresa aparece nos documentos oficiais."
      >
        <Campo
          id="razaoSocial"
          name="razaoSocial"
          rotulo="Razão social"
          autoComplete="organization"
          required
          defaultValue={valor('razaoSocial')}
          erro={campos.razaoSocial}
        />

        <Campo
          id="nomeFantasia"
          name="nomeFantasia"
          rotulo="Nome fantasia"
          ajuda="Se a empresa usa um nome comercial diferente da razão social."
          defaultValue={valor('nomeFantasia')}
          erro={campos.nomeFantasia}
        />

        {/* O CNPJ identifica a conta e foi conferido na criação. Trocá-lo aqui
            moveria o cadastro para outra empresa, então ele aparece como dado,
            não como campo — com o caminho para corrigir, em vez de um campo
            desabilitado que não explica nada. */}
        <div className="rounded-md border border-line bg-surface-sunken px-3.5 py-3">
          <p className="text-[0.8125rem] font-medium text-ink-soft">CNPJ</p>
          <p className="mt-0.5 font-display text-[0.9375rem] tabular-nums text-ink">
            {cnpjFormatado}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            Informado na criação da conta. Para corrigir, fale com a nossa equipe antes de enviar o
            cadastro.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <Campo
            id="inscricaoEstadual"
            name="inscricaoEstadual"
            rotulo="Inscrição estadual"
            ajuda="Opcional, conforme a atividade."
            defaultValue={valor('inscricaoEstadual')}
            erro={campos.inscricaoEstadual}
          />
          <Campo
            id="inscricaoMunicipal"
            name="inscricaoMunicipal"
            rotulo="Inscrição municipal"
            ajuda="Opcional, conforme a atividade."
            defaultValue={valor('inscricaoMunicipal')}
            erro={campos.inscricaoMunicipal}
          />
        </div>
      </Secao>

      <Secao titulo="Endereço da empresa" apoio="O endereço que consta no contrato social.">
        <div className="grid gap-5 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <Campo
            id="cep"
            name="cep"
            rotulo="CEP"
            inputMode="numeric"
            autoComplete="postal-code"
            required
            defaultValue={valor('cep')}
            erro={campos.cep}
            placeholder="80010-010"
          />
          <Campo
            id="logradouro"
            name="logradouro"
            rotulo="Logradouro"
            autoComplete="address-line1"
            required
            defaultValue={valor('logradouro')}
            erro={campos.logradouro}
          />
        </div>

        <div className="grid gap-5 sm:grid-cols-[8rem_minmax(0,1fr)]">
          <Campo
            id="numero"
            name="numero"
            rotulo="Número"
            required
            defaultValue={valor('numero')}
            erro={campos.numero}
            placeholder="1200"
          />
          <Campo
            id="complemento"
            name="complemento"
            rotulo="Complemento"
            autoComplete="address-line2"
            defaultValue={valor('complemento')}
            erro={campos.complemento}
            placeholder="Sala, andar ou bloco"
          />
        </div>

        <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]">
          <Campo
            id="bairro"
            name="bairro"
            rotulo="Bairro"
            required
            defaultValue={valor('bairro')}
            erro={campos.bairro}
          />
          <Campo
            id="cidade"
            name="cidade"
            rotulo="Cidade"
            autoComplete="address-level2"
            required
            defaultValue={valor('cidade')}
            erro={campos.cidade}
          />
          <Selecao
            id="uf"
            name="uf"
            rotulo="UF"
            vazio="—"
            opcoes={ufs.map((uf) => ({ valor: uf, rotulo: uf }))}
            required
            defaultValue={valor('uf')}
            erro={campos.uf}
          />
        </div>
      </Secao>

      <Secao
        titulo="Contato institucional"
        apoio="Os canais da empresa, não os seus. Eles entram nos documentos e nas comunicações oficiais."
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Campo
            id="emailGeral"
            name="emailGeral"
            rotulo="E-mail da empresa"
            type="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            required
            defaultValue={valor('emailGeral')}
            erro={campos.emailGeral}
            placeholder="contato@suaempresa.com.br"
          />
          <Campo
            id="telefoneGeral"
            name="telefoneGeral"
            rotulo="Telefone da empresa"
            type="tel"
            inputMode="tel"
            required
            defaultValue={valor('telefoneGeral')}
            erro={campos.telefoneGeral}
            placeholder="(41) 3333-4444"
          />
        </div>

        <Campo
          id="site"
          name="site"
          rotulo="Site ou domínio atual"
          ajuda="Opcional. Se a empresa já tem um site de leilões, é o endereço dele que interessa."
          inputMode="url"
          autoCapitalize="none"
          spellCheck={false}
          defaultValue={valor('site')}
          erro={campos.site}
          placeholder="suaempresa.com.br"
        />
      </Secao>

      <Secao
        titulo="Representante legal"
        apoio="Quem assina pela empresa. Pode ser você ou outra pessoa."
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Campo
            id="representanteNome"
            name="representanteNome"
            rotulo="Nome completo"
            required
            defaultValue={valor('representanteNome')}
            erro={campos.representanteNome}
          />
          <Campo
            id="representanteCargo"
            name="representanteCargo"
            rotulo="Cargo"
            required
            defaultValue={valor('representanteCargo')}
            erro={campos.representanteCargo}
            placeholder="Sócio administrador"
          />
        </div>

        <Campo
          id="representanteCpf"
          name="representanteCpf"
          rotulo="CPF do representante"
          ajuda="Opcional agora. Pedimos quando o contrato for preparado, e o acesso a este dado é restrito."
          inputMode="numeric"
          autoComplete="off"
          defaultValue={valor('representanteCpf')}
          erro={campos.representanteCpf}
          placeholder="000.000.000-00"
        />

        <AreaTexto
          id="representantePoderes"
          name="representantePoderes"
          rotulo="Poderes de representação"
          ajuda="Opcional. Como a representação está prevista — assinatura isolada, em conjunto, por procuração."
          limite={limitePoderes}
          defaultValue={valor('representantePoderes')}
          erro={campos.representantePoderes}
        />
      </Secao>

      <Secao
        titulo="Outros contatos"
        apoio="Preencha só se forem pessoas diferentes de você. Deixar em branco mantém você como contato de tudo."
      >
        <fieldset className="space-y-5">
          <legend className="text-[0.8125rem] font-semibold text-ink">Contato financeiro</legend>
          <div className="grid gap-5 sm:grid-cols-3">
            <Campo
              id="financeiroNome"
              name="financeiroNome"
              rotulo="Nome"
              defaultValue={valor('financeiroNome')}
              erro={campos.financeiroNome}
            />
            <Campo
              id="financeiroEmail"
              name="financeiroEmail"
              rotulo="E-mail"
              type="email"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              defaultValue={valor('financeiroEmail')}
              erro={campos.financeiroEmail}
            />
            <Campo
              id="financeiroTelefone"
              name="financeiroTelefone"
              rotulo="Telefone"
              type="tel"
              inputMode="tel"
              defaultValue={valor('financeiroTelefone')}
              erro={campos.financeiroTelefone}
            />
          </div>
        </fieldset>

        <fieldset className="space-y-5 border-t border-line/70 pt-5">
          <legend className="text-[0.8125rem] font-semibold text-ink">
            Contato técnico ou operacional
          </legend>
          <div className="grid gap-5 sm:grid-cols-3">
            <Campo
              id="tecnicoNome"
              name="tecnicoNome"
              rotulo="Nome"
              defaultValue={valor('tecnicoNome')}
              erro={campos.tecnicoNome}
            />
            <Campo
              id="tecnicoEmail"
              name="tecnicoEmail"
              rotulo="E-mail"
              type="email"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              defaultValue={valor('tecnicoEmail')}
              erro={campos.tecnicoEmail}
            />
            <Campo
              id="tecnicoTelefone"
              name="tecnicoTelefone"
              rotulo="Telefone"
              type="tel"
              inputMode="tel"
              defaultValue={valor('tecnicoTelefone')}
              erro={campos.tecnicoTelefone}
            />
          </div>
        </fieldset>
      </Secao>

      <BarraSalvar salvo={estado.salvo} />
    </form>
  );
}

/**
 * O rascunho retomado, dito antes do primeiro campo.
 *
 * Trocar em silêncio o que está gravado pelo que foi digitado seria a tela
 * mentindo sobre o que a empresa tem no cadastro. Então o aviso diz quando foi
 * guardado, quem guardou quando não foi quem está olhando, e oferece a saída:
 * voltar ao que está salvo.
 */
function AvisoRascunho({ quando, autor }: { quando: string; autor: string | null }) {
  const { pending, data } = useFormStatus();
  const descartando = pending && data?.get('intencao') === 'descartar';

  return (
    <Aviso tom="informacao" titulo="Retomamos o que você estava preenchendo">
      <p>
        {autor
          ? `Guardado em ${quando} por ${autor}, da sua empresa.`
          : `Guardado em ${quando}.`}{' '}
        Estes valores ainda não foram conferidos nem salvos no cadastro.
      </p>
      {/* Botão de verdade, não texto sublinhado: descartar é mutação, com token
          de CSRF e gravação no servidor. Dentro do aviso tingido, a variante
          neutra é o que o separa do corpo do texto sem gritar. */}
      <Botao
        type="submit"
        name="intencao"
        value="descartar"
        variante="neutro"
        tamanho="md"
        carregando={descartando}
        rotuloCarregando="Descartando o rascunho"
        className="mt-2.5"
      >
        Descartar e voltar ao que está salvo
      </Botao>
    </Aviso>
  );
}

function BarraSalvar({ salvo }: { salvo?: boolean }) {
  const { pending, data } = useFormStatus();
  // Qual botão está em curso: os dois enviam o mesmo formulário, e indicador em
  // cima dos dois faria a tela dizer que está fazendo duas coisas.
  const intencao = pending ? String(data?.get('intencao') ?? 'salvar') : null;

  // Só os botões ficam na barra fixa. Com o texto de ajuda dentro dela, num
  // celular de 320px a barra tomava quase um terço da altura da tela e cobria
  // justamente o campo que a pessoa estava preenchendo — medido, não suposto.
  // O texto sobe para o fluxo da página, onde ele rola junto e é lido uma vez.
  return (
    <div className="lg:flex lg:items-center lg:justify-between lg:gap-6">
      <p className="mb-3.5 max-w-[46ch] text-xs leading-relaxed text-muted lg:mb-0">
        Salvar confere os campos e grava no cadastro. Continuar depois guarda o que está escrito,
        mesmo incompleto. Nenhum dos dois envia o cadastro para análise.
      </p>
      {/* Fundo opaco, não translúcido: com 95% de opacidade o texto do campo
          que passa por baixo continua legível através da barra, e dois textos
          sobrepostos num celular de 320px é ruído, não profundidade. */}
      <div className="sticky bottom-0 -mx-5 border-t border-line bg-surface px-5 py-3.5 shadow-[0_-4px_12px_-8px_rgba(16,24,40,0.25)] sm:-mx-8 sm:px-8 lg:static lg:mx-0 lg:shrink-0 lg:border-t-0 lg:bg-transparent lg:p-0 lg:shadow-none">
        <div className="flex flex-col gap-2.5 sm:flex-row-reverse sm:justify-start lg:shrink-0">
          <Botao
            type="submit"
            name="intencao"
            value="salvar"
            tamanho="lg"
            carregando={intencao === 'salvar'}
            rotuloCarregando="Salvando os dados da empresa"
          >
            {salvo && !pending ? (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                Salvo
              </>
            ) : (
              'Salvar dados da empresa'
            )}
          </Botao>
          <Botao
            type="submit"
            name="intencao"
            value="rascunho"
            variante="neutro"
            tamanho="lg"
            carregando={intencao === 'rascunho'}
            rotuloCarregando="Guardando o que você escreveu"
          >
            Continuar depois
          </Botao>
        </div>
      </div>
    </div>
  );
}
