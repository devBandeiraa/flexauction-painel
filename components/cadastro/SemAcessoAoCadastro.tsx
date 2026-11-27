import Link from 'next/link';
import { MolduraCadastro } from '@/components/cadastro/MolduraCadastro';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';

/**
 * Tela de quem está autenticado mas não tem a permissão do cadastro.
 *
 * A biblioteca recusa a leitura por conta própria (D-278), e sem esta tela a
 * recusa chegaria à pessoa como erro de servidor. Aqui ela chega como texto
 * que diz o que falta e quem resolve — o mesmo tratamento que o Painel dá a
 * quem abre o funil sem `lead.ler`.
 */
export function SemAcessoAoCadastro({ papel }: { papel?: string | null }) {
  return (
    <MolduraCadastro>
      <div className="space-y-6">
        <CabecalhoTarefa
          titulo="Você não tem acesso ao cadastro"
          apoio="A sua conta está ativa, mas este passo não faz parte do seu perfil."
        />
        <Aviso tom="informacao">
          O seu perfil{papel ? ` (${papel})` : ''} não inclui a permissão de ver o cadastro da
          empresa. Quem cuida disso é o administrador da sua empresa — peça a ele para concluir o
          cadastro ou para ajustar o seu perfil.
        </Aviso>
        <Link href="/central" className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}>
          Ir para a Central
        </Link>
      </div>
    </MolduraCadastro>
  );
}
