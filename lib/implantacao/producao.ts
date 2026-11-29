/**
 * A conferência que autoriza a entrada em produção (seções 6.8 e 7; tarefa
 * 6.15).
 *
 * Módulo separado de `implantacao.ts` por uma razão de desenho, e não de
 * tamanho: quem lê esta pergunta é a liberação do acesso ao produto
 * (`lib/produto/acesso-produto.ts`), e quem escreve estado de implantação
 * precisa, no sentido inverso, derrubar uma liberação que deixou de valer. Com
 * a conferência aqui — um módulo folha, que não importa nada de `produto` — as
 * duas pontas se ligam sem ciclo de importação:
 *
 *   produto/acesso-produto  ->  implantacao/producao
 *   implantacao/implantacao ->  produto/acesso-produto  ->  implantacao/producao
 *
 * A guarda é própria, e não emprestada de quem chama (D-250, D-252): ela
 * exige escopo `FLEX` e `infra.ler` como qualquer outra leitura de `lib/`.
 * O argumento de que "o chamador já autorizou" é exatamente o desenho que a
 * varredura da tarefa 4.0 veio desfazer — uma função exportada que devolve o
 * estado da implantação de qualquer empresa sem conferir nada é um buraco,
 * mesmo quando os chamadores de hoje se comportam.
 *
 * O recorte por empresa é obrigatório e não tem valor padrão.
 */
import type { Banco } from '../db/driver.ts';
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { PERMISSAO_LEITURA_PRODUCAO } from './permissoes.ts';
import {
  ESTADO_QUE_AUTORIZA_PRODUCAO,
  ROTULO_ESTADO,
  eEstadoImplantacao,
  type EstadoImplantacao,
} from './estados.ts';


export type ConferenciaDeProducao = {
  /** `true` só quando o estado é `CONCLUIDA` e nada obrigatório está pendente. */
  autorizada: boolean;
  /** `null` quando a empresa não tem implantação nenhuma. */
  implantacaoId: string | null;
  estado: EstadoImplantacao | null;
  /** Itens obrigatórios ainda abertos, em ordem de checklist. */
  pendentes: string[];
  /** Frase única para a recusa e para o aviso da tela. */
  motivo: string | null;
};

/**
 * Responde "esta empresa pode receber acesso ao produto?".
 *
 * Lê o estado e os itens obrigatórios pendentes numa consulta por empresa. Não
 * Exige escopo `FLEX` e `infra.ler` por conta própria, e **exige** a empresa:
 * `organizacaoId` vazio não cai num "sem implantação, logo liberado", e sim num
 * `autorizada: false`, porque a resposta segura para uma pergunta malformada
 * sobre liberar acesso é "não".
 */
export function conferirEntradaEmProducao(
  db: Banco,
  ctx: Contexto,
  organizacaoId: string,
): ConferenciaDeProducao {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LEITURA_PRODUCAO);

  const orgId = (organizacaoId ?? '').trim();
  if (orgId === '') {
    return {
      autorizada: false,
      implantacaoId: null,
      estado: null,
      pendentes: [],
      motivo: 'Sem empresa, não há implantação para conferir.',
    };
  }

  const linha = db.one<{ id: string; estado: string }>(
    `SELECT id, estado FROM implantacoes
      WHERE organization_id = ? AND excluido_em IS NULL
      LIMIT 1`,
    [orgId],
  );

  if (!linha) {
    return {
      autorizada: false,
      implantacaoId: null,
      estado: null,
      pendentes: [],
      motivo:
        'Esta empresa não tem implantação registrada. Abra a implantação, conclua o checklist obrigatório e volte.',
    };
  }

  const estado = eEstadoImplantacao(linha.estado) ? linha.estado : null;

  const pendentes = db
    .query<{ titulo: string }>(
      `SELECT titulo FROM implantacao_itens
        WHERE implantacao_id = ? AND organization_id = ? AND excluido_em IS NULL
          AND obrigatorio = 1 AND concluido_em IS NULL
        ORDER BY ordem, criado_em`,
      [linha.id, orgId],
    )
    .map((l) => String(l.titulo));

  // Checklist obrigatório vazio não autoriza nada. Implantação marcada
  // "concluída" sem um único item obrigatório é checklist que ninguém montou, e
  // tratar isso como "nada pendente, logo autorizado" transformaria a trava em
  // formalidade que se burla apagando a lista.
  const obrigatorios = db.one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM implantacao_itens
      WHERE implantacao_id = ? AND organization_id = ? AND excluido_em IS NULL
        AND obrigatorio = 1`,
    [linha.id, orgId],
  );
  const semChecklist = (obrigatorios?.n ?? 0) === 0;

  const estadoOk = estado === ESTADO_QUE_AUTORIZA_PRODUCAO;
  const autorizada = estadoOk && pendentes.length === 0 && !semChecklist;

  let motivo: string | null = null;
  if (!autorizada) {
    if (semChecklist) {
      motivo =
        'O checklist desta implantação não tem nenhum item obrigatório. Monte o checklist de entrada em produção antes de liberar o acesso.';
    } else if (pendentes.length > 0) {
      motivo =
        pendentes.length === 1
          ? `Falta concluir um item obrigatório do checklist: ${pendentes[0]}.`
          : `Faltam ${pendentes.length} itens obrigatórios do checklist: ${pendentes.join('; ')}.`;
    } else {
      motivo = `A implantação está em "${
        estado ? ROTULO_ESTADO[estado] : linha.estado
      }". O acesso ao produto só é liberado com a implantação concluída.`;
    }
  }

  return { autorizada, implantacaoId: linha.id, estado, pendentes, motivo };
}

