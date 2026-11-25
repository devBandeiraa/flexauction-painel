import type { Metadata } from 'next';
import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';
import { MolduraCadastro } from '@/components/cadastro/MolduraCadastro';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { banco } from '@/lib/db/driver';
import { confirmarEmail, MENSAGEM_TOKEN } from '@/lib/cadastro/confirmacao-email';
import { cabecalhosAtuais, requisicaoAtual } from '@/lib/auth/servidor';
import { dadosDaRequisicao } from '@/lib/auditoria';

export const metadata: Metadata = {
  title: 'Confirmar e-mail',
  // Página aberta por link de e-mail, com token na URL: fora de índice de
  // buscador, e nada de referenciador levando o token adiante.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default function ConfirmarEmailPage({
  searchParams,
}: {
  searchParams: { token?: string };
}) {
  const db = banco();
  const token = typeof searchParams.token === 'string' ? searchParams.token : '';
  const { userAgent } = dadosDaRequisicao(cabecalhosAtuais());
  const { ip } = requisicaoAtual();

  const resultado =
    token === ''
      ? ({ ok: false, motivo: 'desconhecido' } as const)
      : confirmarEmail(db, token, { area: 'PUBLICO', ip, userAgent });

  // Quem clica duas vezes no mesmo link cai em `usado`, e a mensagem desse
  // motivo já diz o que fazer. A página não tenta adivinhar se o endereço ficou
  // confirmado: sem sessão ela não sabe de quem é o token, e responder "já está
  // confirmado" a um token qualquer entregaria essa informação a quem só tem o
  // link.
  const ok = resultado.ok;

  return (
    <MolduraCadastro>
      <div className="space-y-7">
        <CabecalhoTarefa
          titulo={ok ? 'E-mail confirmado' : 'Não foi possível confirmar'}
          apoio={
            ok
              ? 'Obrigado. Agora podemos enviar o protocolo e o acompanhamento do cadastro para este endereço.'
              : undefined
          }
        />

        {ok ? (
          <>
            <Aviso tom="sucesso">
              <span className="inline-flex items-start gap-2">
                <CheckCircle2 className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {resultado.jaEstavaConfirmado
                    ? 'Este endereço já estava confirmado. Nada mais é necessário.'
                    : 'Endereço confirmado com sucesso.'}
                </span>
              </span>
            </Aviso>
            <Link href="/central/cadastro/empresa" className={classesBotao({ tamanho: 'lg' })}>
              Continuar o cadastro
            </Link>
          </>
        ) : (
          <>
            <Aviso tom="erro" urgente>
              {MENSAGEM_TOKEN[resultado.motivo]}
            </Aviso>
            <p className="text-sm leading-relaxed text-muted">
              Entre na Central do Cliente para pedir um novo e-mail de confirmação, ou fale com a
              nossa equipe se o problema continuar.
            </p>
            <Link
              href="/central/login"
              className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}
            >
              Entrar na Central
            </Link>
          </>
        )}
      </div>
    </MolduraCadastro>
  );
}
