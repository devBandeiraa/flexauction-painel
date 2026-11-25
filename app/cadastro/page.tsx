import type { Metadata } from 'next';
import Link from 'next/link';
import { MolduraCadastro } from '@/components/cadastro/MolduraCadastro';
import { FormularioConta } from '@/components/cadastro/FormularioConta';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { CARGOS_REPRESENTANTE, ROTULO_CARGO } from '@/lib/cadastro/conta-representante';
import { versaoAvisoAtual } from '@/lib/cadastro/fluxo-conta';
import { SENHA_TAMANHO_MINIMO } from '@/lib/auth/password';
import { criarConta } from './acoes';

export const metadata: Metadata = {
  title: 'Cadastrar minha empresa',
  description:
    'Primeiro passo do cadastro na FlexAuction: a conta de quem representa a empresa. Enviar o cadastro é solicitar uma avaliação comercial, não contratar.',
};

// A página lê cookie e semeia CSRF: nada aqui pode ser pré-renderizado.
export const dynamic = 'force-dynamic';

const CARGOS = CARGOS_REPRESENTANTE.map((cargo) => ({
  valor: cargo,
  rotulo: ROTULO_CARGO[cargo],
}));

/** Mesma política que o servidor aplica em `validarForcaSenha`. */
const REGRA_SENHA =
  `Pelo menos ${SENHA_TAMANHO_MINIMO} caracteres, e não pode ser só números nem um caractere repetido.`;

/**
 * Primeiro passo do cadastro, público.
 *
 * Esta página **não** tenta detectar quem já tem sessão para mandar direto ao
 * passo seguinte, e isso é consequência de uma decisão de segurança da fase 1:
 * o cookie da Central vive em `path=/central` (lib/auth/cookie.ts), então ele
 * simplesmente não é enviado para `/cadastro`. Um `sessaoDaArea` aqui leria
 * sempre "sem cookie" e o redirecionamento seria código morto fingindo
 * funcionar. Quem já tem conta chega ao próprio cadastro pelo link da Central,
 * logo abaixo do formulário — e tentar abrir um segundo cadastro com o mesmo
 * e-mail é recusado pelo servidor.
 */
export default function CadastroPage() {
  return (
    <MolduraCadastro>
      <div className="space-y-7">
        <CabecalhoTarefa
          titulo="Comece o cadastro da sua empresa"
          apoio="São quatro passos: seus dados e os da empresa, documentos, um questionário de dimensionamento e o envio para análise. Você pode salvar e voltar depois."
        />

        <FormularioConta
          acao={criarConta}
          tokenCsrf={tokenCsrfDaPagina('PUBLICO')}
          cargos={CARGOS}
          versaoAviso={versaoAvisoAtual()}
          regraSenha={REGRA_SENHA}
        />

        <p className="border-t border-line pt-6 text-sm text-muted">
          Sua empresa já começou o cadastro?{' '}
          <Link
            href="/central/login"
            className="font-medium text-coral-text underline-offset-4 transition-colors hover:underline"
          >
            Entre na Central do Cliente
          </Link>
          .
        </p>
      </div>
    </MolduraCadastro>
  );
}
