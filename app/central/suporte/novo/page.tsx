import type { Metadata } from 'next';
import Link from 'next/link';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { SuporteAbertura } from '@/components/central/SuporteAbertura';
import { podeAbrirChamado, ROTA_SUPORTE_CENTRAL } from '@/lib/suporte/chamados';
import { config } from '@/lib/config/ambiente';
import { tamanhoLegivel } from '@/lib/dominio/formato';
import { abrirTelaDeSuporte } from '../moldura';
import { abrirChamadoDaEmpresa } from '../acoes';

export const metadata: Metadata = {
  title: 'Abrir chamado',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const ROTA = `${ROTA_SUPORTE_CENTRAL}/novo`;

/**
 * Abertura de chamado (seção 5.8, primeiro item; tarefa 6.11).
 *
 * Página própria, e não um diálogo sobre a lista: ver `SuporteAbertura`. Quem
 * não pode abrir recebe texto e caminho de volta, não um formulário que o
 * servidor vai recusar no fim — e a decisão continua sendo do serviço, que
 * recusa a escrita de novo.
 */
export default function AbrirChamadoPage() {
  const { ctx, tokenCsrf, moldura, semPermissao } = abrirTelaDeSuporte(ROTA);
  if (semPermissao) return semPermissao;

  if (!podeAbrirChamado(ctx)) {
    return moldura(
      <div className="space-y-6">
        <CabecalhoTarefa
          titulo="Você não abre chamado pela empresa"
          apoio="O seu perfil acompanha o atendimento, mas quem fala com o suporte é outra pessoa."
        />
        <Aviso tom="informacao">
          Quem abre e responde chamado é o administrador, o financeiro ou o técnico da sua empresa
          na Central. Você continua vendo tudo o que foi pedido e respondido.
        </Aviso>
        <Link
          href={ROTA_SUPORTE_CENTRAL}
          className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}
        >
          Ver os chamados
        </Link>
      </div>,
    );
  }

  return moldura(
    <div className="space-y-7">
      <CabecalhoTarefa
        titulo="Abrir chamado"
        apoio="Conte o que está acontecendo. O chamado fica registrado com protocolo, e toda a conversa com a nossa equipe acontece nele."
      />
      <SuporteAbertura
        acaoAbrir={abrirChamadoDaEmpresa}
        tokenCsrf={tokenCsrf}
        formatosAceitos="PDF, JPG ou PNG"
        tamanhoMaximo={tamanhoLegivel(config.documentoTamanhoMaximoBytes)}
      />
    </div>,
  );
}
