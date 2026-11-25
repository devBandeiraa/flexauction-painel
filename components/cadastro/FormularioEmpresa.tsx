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
  cnpjFormatado,
  ufs,
  limitePoderes,
}: FormularioEmpresaProps) {
  const [estado, enviar] = useFormState(acao, ESTADO_EMPRESA_INICIAL);
  const formulario = React.useRef<HTMLFormElement>(null);

  React.useEffect(() => {
    if (!estado.tentativa) return;
    const primeiro = formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (primeiro) {
      primeiro.focus();
      return;
    }
    // Sem campo recusado e com resposta nova: ou salvou, ou foi recusa geral.
    // Nos dois casos o aviso está no topo do formulário.
    if (estado.salvo || estado.erro) formulario.current?.scrollIntoView({ block: 'start' });
  }, [estado.tentativa, estado.salvo, estado.erro]);

  const campos = estado.campos ?? {};
  // Depois de uma recusa, o que a pessoa digitou vence o que está no banco: é o
  // texto dela que precisa voltar à tela para ser corrigido.
  const valor = (nome: string) => estado.valores?.[nome] ?? gravado[nome] ?? '';

  if (estado.bloqueado) {
    return (
      <Aviso tom="alerta" titulo="Este cadastro já foi enviado" urgente>
        {estado.erro}
      </Aviso>
    );
  }

  return (
    <form ref={formulario} action={enviar} className="space-y-7" noValidate>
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

      {Object.keys(campos).length > 0 ? (
        <Aviso key={`campos-${estado.tentativa}`} tom="erro" urgente>
          {Object.keys(campos).length === 1
            ? 'Um campo precisa de correção. Ele está marcado abaixo.'
            : `${Object.keys(campos).length} campos precisam de correção. Eles estão marcados abaixo.`}
        </Aviso>
      ) : null}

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

function BarraSalvar({ salvo }: { salvo?: boolean }) {
  const { pending } = useFormStatus();
  // Fundo opaco, não translúcido: com 95% de opacidade o texto do campo que
  // passa por baixo continua legível através da barra, e dois textos
  // sobrepostos num celular de 320px é ruído, não profundidade.
  return (
    <div className="sticky bottom-0 -mx-5 border-t border-line bg-surface px-5 py-4 shadow-[0_-4px_12px_-8px_rgba(16,24,40,0.25)] sm:-mx-8 sm:px-8 lg:static lg:mx-0 lg:border-t-0 lg:bg-transparent lg:px-0 lg:shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-xs leading-relaxed text-muted">
          Salvar não envia o cadastro. O envio para análise é o último passo.
        </p>
        <Botao
          type="submit"
          tamanho="lg"
          carregando={pending}
          rotuloCarregando="Salvando os dados da empresa"
          className="max-sm:w-full"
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
      </div>
    </div>
  );
}
