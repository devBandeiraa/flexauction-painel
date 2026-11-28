import type { Metadata } from 'next';
import Link from 'next/link';
import { MolduraCadastro } from '@/components/cadastro/MolduraCadastro';
import { IdentidadeNoCadastro } from '@/components/central/IdentidadeNoCadastro';
import { FormularioEmpresa } from '@/components/cadastro/FormularioEmpresa';
import { GruposEmLeitura } from '@/components/cadastro/DadosEmLeitura';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { banco } from '@/lib/db/driver';
import { SemAcessoAoCadastro } from '@/components/cadastro/SemAcessoAoCadastro';
import { podeEditarCadastro, podeLerCadastro } from '@/lib/cadastro/guardas';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import {
  cadastroAberto,
  contatosDoCadastro,
  LIMITE_EMPRESA,
  UFS,
  type LeadDoCadastro,
} from '@/lib/cadastro/dados-empresa';
import {
  conclusoesDoLead,
  proximoPassoComTela,
  ROTA_EMPRESA,
  trilha,
} from '@/lib/cadastro/passos';
import { autorDoRascunho, camposDaEtapa, lerRascunho } from '@/lib/cadastro/rascunho';
import {
  formatarCep,
  formatarCnpj,
  formatarCpf,
  formatarTelefone,
} from '@/lib/dominio/documentos-br';
import { gruposDaRevisao } from '@/lib/cadastro/visao-revisao';
import { rotuloPublico } from '@/lib/dominio/lead-status';
import { salvarEmpresa } from '../acoes';

export const metadata: Metadata = {
  title: 'Dados da empresa',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Do banco para o formulário.
 *
 * O banco guarda valor normalizado (CEP e telefone só com dígitos), porque é o
 * que serve a busca e a comparação. A tela mostra formatado, porque é o que a
 * pessoa consegue conferir. A conversão acontece aqui, na borda, e não nas duas
 * pontas.
 */
function paraFormulario(
  lead: LeadDoCadastro,
  contatos: ReturnType<typeof contatosDoCadastro>,
): Record<string, string> {
  const texto = (valor: string | null | undefined) => valor ?? '';
  return {
    razaoSocial: texto(lead.razao_social),
    nomeFantasia: texto(lead.nome_fantasia),
    inscricaoEstadual: texto(lead.inscricao_estadual),
    inscricaoMunicipal: texto(lead.inscricao_municipal),
    cep: lead.cep ? formatarCep(lead.cep) : '',
    logradouro: texto(lead.logradouro),
    numero: texto(lead.numero),
    complemento: texto(lead.complemento),
    bairro: texto(lead.bairro),
    cidade: texto(lead.cidade),
    uf: texto(lead.uf),
    site: texto(lead.site),
    emailGeral: texto(lead.email_geral),
    telefoneGeral: formatarTelefone(lead.telefone_geral),
    representanteNome: texto(lead.representante_nome),
    // O CPF volta para a tela, formatado. É dado de acesso restrito para a
    // equipe da Flex e para a auditoria — não para a própria empresa, que o
    // informou. Devolver em branco não protegeria nada e apagaria o valor
    // gravado no primeiro salvamento seguinte, porque o formulário envia o
    // campo vazio e o servidor grava exatamente o que recebe.
    representanteCpf: lead.representante_cpf ? formatarCpf(lead.representante_cpf) : '',
    representanteCargo: texto(lead.representante_cargo),
    representantePoderes: texto(lead.representante_poderes),
    financeiroNome: texto(contatos.FINANCEIRO?.nome),
    financeiroEmail: texto(contatos.FINANCEIRO?.email),
    financeiroTelefone: formatarTelefone(contatos.FINANCEIRO?.telefone),
    tecnicoNome: texto(contatos.TECNICO?.nome),
    tecnicoEmail: texto(contatos.TECNICO?.email),
    tecnicoTelefone: formatarTelefone(contatos.TECNICO?.telefone),
  };
}

/**
 * Data e hora no fuso de Brasília, formatadas no servidor.
 *
 * No servidor de propósito: o mesmo texto no HTML e na hidratação, sem depender
 * do fuso da máquina de quem abre a página.
 *
 * Data e hora em dois formatadores, e não um `dateStyle`+`timeStyle`, porque o
 * conjunto do `pt-BR` devolve "25/11/2026, 17:45" — vírgula no meio de uma
 * frase que diz "guardado em ... às ...".
 */
const DATA = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});
const HORA = new Intl.DateTimeFormat('pt-BR', {
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});

function quando(iso: string): string {
  const momento = new Date(iso);
  return `${DATA.format(momento)} às ${HORA.format(momento)}`;
}

export default function PassoEmpresaPage() {
  const { ctx } = exigirSessaoDaPagina('CENTRAL', ROTA_EMPRESA);
  const db = banco();
  // A biblioteca recusa a leitura sem `cadastro.ler` (D-278); aqui a recusa
  // vira texto, porque a pessoa está autenticada — só não tem esta permissão.
  if (!podeLerCadastro(ctx)) return <SemAcessoAoCadastro papel={ctx.papel} />;

  // O cadastro vem pela organização da sessão. Nenhum id de lead na URL: se
  // houvesse, trocá-lo abriria o cadastro de outra empresa.
  const lead = cadastroAberto(db, ctx);

  if (!lead) {
    return (
      <MolduraCadastro identidade={<IdentidadeNoCadastro />}>
        <div className="space-y-6">
          <CabecalhoTarefa
            titulo="Nenhum cadastro em aberto"
            apoio="A sua empresa não tem um cadastro em preenchimento agora."
          />
          <Aviso tom="informacao">
            Se você já enviou o cadastro, ele está em análise e você recebe o retorno por e-mail. Se
            precisa abrir um novo, fale com a nossa equipe pelo contato do site.
          </Aviso>
          <Link href="/central" className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}>
            Ir para a Central
          </Link>
        </div>
      </MolduraCadastro>
    );
  }

  // Todo papel de cliente lê o cadastro; só o administrador o edita. Sem a
  // permissão, o formulário sai da tela: deixá-lo ali seria convidar a pessoa a
  // digitar vinte campos para a gravação recusar no fim (D-278).
  const podeEditar = podeEditarCadastro(ctx);

  const contatos = contatosDoCadastro(db, ctx, lead.id);
  // Os mesmos grupos da tela de revisão, e não uma lista nova: quem não pode
  // editar (e quem já enviou) continua vendo o que está gravado, no desenho
  // que já existe para conferir cadastro. O CPF do representante só sai
  // inteiro para quem edita o cadastro.
  const gravados = gruposDaRevisao(lead, contatos, { cpfIntegral: podeEditar });

  const conclusoes = conclusoesDoLead(lead);
  const passos = trilha('empresa', conclusoes);
  const proximo = proximoPassoComTela('empresa');
  const enviado = lead.status !== 'RASCUNHO';

  // O rascunho é o que foi digitado e ainda não passou pela validação (tarefa
  // 2.8). Cadastro enviado não tem mais formulário, então não se lê rascunho.
  const rascunho = enviado ? null : lerRascunho(db, ctx, lead.id);
  const digitado = camposDaEtapa(rascunho, 'empresa');
  const temRascunho = Object.keys(digitado).length > 0;

  return (
    <MolduraCadastro passos={passos} identidade={<IdentidadeNoCadastro />}>
      <div className="space-y-7">
        {/* O apoio acompanha o estado: prometer "salve e volte quando quiser"
            logo acima do aviso de que o cadastro já foi enviado seria a tela
            contradizendo a si mesma. */}
        <CabecalhoTarefa
          titulo="Dados da empresa"
          apoio={
            enviado
              ? 'Estes são os dados que a sua empresa enviou para análise.'
              : podeEditar
                ? 'Preencha com o que consta nos documentos oficiais. Você pode salvar e voltar quantas vezes quiser enquanto o cadastro não for enviado.'
                : 'Este passo é do administrador da sua empresa. O seu perfil acompanha o cadastro, mas não preenche este formulário.'
          }
        />

        {enviado ? (
          <div className="space-y-7">
            <Aviso tom="alerta" titulo="Cadastro enviado para análise">
              Situação atual: {rotuloPublico(lead.status)}
              {lead.protocolo ? ` · protocolo ${lead.protocolo}` : ''}. Os dados não podem mais ser
              alterados por aqui. Para corrigir alguma informação, responda o e-mail do protocolo ou
              fale com a nossa equipe.
            </Aviso>
            <GruposEmLeitura grupos={gravados} />
            <Link href="/central" className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}>
              Ir para a Central
            </Link>
          </div>
        ) : !podeEditar ? (
          <div className="space-y-7">
            <Aviso tom="informacao" titulo="Você não pode alterar o cadastro">
              O seu perfil vê os dados da empresa, mas não pode salvar alteração. Quem edita o
              cadastro é o administrador da sua empresa.
            </Aviso>
            <GruposEmLeitura grupos={gravados} />
            {/* Sem formulário não há botão de avançar, e no celular a trilha
                lateral vira um rótulo: quem só lê ficava sem caminho para o
                passo seguinte. */}
            {proximo ? (
              <nav aria-label="Navegação entre os passos">
                <Link
                  href={proximo.rota}
                  className={classesBotao({ variante: 'neutro', tamanho: 'md' })}
                >
                  {proximo.rotulo}
                </Link>
              </nav>
            ) : null}
          </div>
        ) : (
          <FormularioEmpresa
            acao={salvarEmpresa}
            tokenCsrf={tokenCsrfDaPagina('CENTRAL', ctx.sessaoId)}
            gravado={paraFormulario(lead, contatos)}
            digitado={digitado}
            rascunho={
              temRascunho && rascunho
                ? {
                    quando: quando(rascunho.atualizadoEm),
                    autor: autorDoRascunho(db, ctx, rascunho),
                  }
                : null
            }
            cnpjFormatado={formatarCnpj(lead.cnpj)}
            ufs={UFS}
            limitePoderes={LIMITE_EMPRESA.poderes}
          />
        )}
      </div>
    </MolduraCadastro>
  );
}
