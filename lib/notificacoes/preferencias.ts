/**
 * Preferências de notificação por tipo e por canal (seção 6.10; tarefa 7.7).
 *
 * A preferência é **da pessoa**, não da empresa: cada usuário escolhe o que
 * quer receber por e-mail e por WhatsApp. A guarda, por isso, é a mesma da
 * caixa de entrada — você lê e escreve a sua, e só a sua (D-250). Não existe
 * função exportada aqui que **escreva** a partir de um `userId` recebido: ele vem
 * do contexto, senão bastaria trocar um campo escondido do formulário para
 * desligar o aviso de vencimento de outra pessoa. `canalLigado` recebe o id
 * porque é consultada pelo despacho, que roda sem sessão e já resolveu de quem
 * é a notificação — ela só lê, e não decide acesso.
 *
 * Ausência de linha é padrão, não opt-out: a tabela guarda só a escolha
 * explícita, e o padrão mora no catálogo (ver o cabeçalho de `catalogo.ts`).
 *
 * E-mail de tipo essencial não se desliga. A tentativa não quebra a tela: a
 * escolha é ignorada e a caixa volta marcada e travada, com o motivo escrito ao
 * lado. Vencimento de fatura e pedido de aceite de contrato têm consequência
 * contratual, e "não fui avisado" não pode ser verdade por uma caixa
 * desmarcada.
 *
 * Mudança de preferência **é** alteração relevante e vai para a trilha, na
 * mesma transação da escrita (seção 8): quem desligou o aviso de fatura vencida
 * é pergunta que aparece no dia em que alguém disser que não foi avisado.
 */
import { registrarAlteracao, type Ator, type Origem } from '../auditoria.ts';
import type { Banco } from '../db/driver.ts';
import { eContextoDeCliente, type Contexto } from '../tenant/contexto.ts';
import {
  CANAIS_EXTERNOS,
  CATALOGO_NOTIFICACOES,
  aceitaOptOut,
  descricaoDoTipo,
  eTipoConhecido,
  gruposDaArea,
  tiposDaArea,
  type CanalExterno,
  type TipoNotificacao,
} from './catalogo.ts';
import { areaDaSessao, SemCaixaDeEntradaError } from './notificacoes.ts';

export const ACAO_PREFERENCIA = 'notificacao.preferencia.alterada';
export const ENTIDADE_PREFERENCIA = 'notificacao_preferencia';

export type Escrita = { ator: Ator; origem: Origem };

/** Guarda das preferências: a mesma da caixa de entrada, e por conta própria. */
function exigirCaixa(ctx: Contexto): void {
  if (ctx.papel === 'SEM_VINCULO') {
    throw new SemCaixaDeEntradaError('a sessão não tem vínculo ativo');
  }
  if (ctx.escopo === 'CLIENTE' && !eContextoDeCliente(ctx)) {
    throw new SemCaixaDeEntradaError('sessão de cliente sem empresa');
  }
}

/** As escolhas explícitas desta pessoa, como mapa `tipo:canal` → ligado. */
function escolhasGravadas(db: Banco, userId: string): Map<string, boolean> {
  const mapa = new Map<string, boolean>();
  for (const linha of db.query<{ tipo: string; canal: string; ativo: number }>(
    'SELECT tipo, canal, ativo FROM notificacao_preferencias WHERE user_id = ?',
    [userId],
  )) {
    mapa.set(`${linha.tipo}:${linha.canal}`, linha.ativo === 1);
  }
  return mapa;
}

/**
 * O canal está ligado para esta pessoa e este tipo?
 *
 * É a função que o despacho consulta, e a ordem das três regras é a regra:
 * tipo essencial por e-mail está sempre ligado; depois vale a escolha
 * explícita; e, sem escolha, vale o padrão do catálogo.
 */
export function canalLigado(
  db: Banco,
  userId: string,
  tipo: TipoNotificacao,
  canal: CanalExterno,
): boolean {
  if (!aceitaOptOut(tipo, canal)) return true;
  const linha = db.one<{ ativo: number }>(
    'SELECT ativo FROM notificacao_preferencias WHERE user_id = ? AND tipo = ? AND canal = ?',
    [userId, tipo, canal],
  );
  if (linha) return linha.ativo === 1;
  return descricaoDoTipo(tipo).padrao[canal];
}

export type LinhaPreferencia = {
  tipo: TipoNotificacao;
  rotulo: string;
  quando: string;
  grupo: string;
  canais: {
    canal: CanalExterno;
    ligado: boolean;
    /** `false` = caixa travada; `motivo` diz por quê. */
    editavel: boolean;
    motivo: string | null;
  }[];
};

export type PainelDePreferencias = {
  grupos: { grupo: string; linhas: LinhaPreferencia[] }[];
  /** O canal de WhatsApp está configurado no ambiente? */
  whatsappDisponivel: boolean;
};

const MOTIVO_ESSENCIAL =
  'Aviso com consequência contratual: o e-mail deste tipo não pode ser desligado.';

/**
 * As preferências desta sessão, já agrupadas para a tela.
 *
 * `whatsappAtivo` entra como dado, não como filtro: a linha do WhatsApp
 * aparece mesmo com o canal desligado no ambiente, porque a escolha da pessoa
 * continua valendo para quando a Flex contratar o fornecedor. O que a tela faz
 * é dizer, uma vez, que o canal ainda não está disponível — em vez de esconder
 * a coluna e deixar a pessoa achando que desligou algo que nunca existiu.
 */
export function preferenciasDaSessao(
  db: Banco,
  ctx: Contexto,
  whatsappDisponivel: boolean,
): PainelDePreferencias {
  exigirCaixa(ctx);

  const area = areaDaSessao(ctx);
  const gravadas = escolhasGravadas(db, ctx.userId);

  const linhas = tiposDaArea(area).map((tipo): LinhaPreferencia => {
    const d = CATALOGO_NOTIFICACOES[tipo];
    return {
      tipo,
      rotulo: d.rotulo,
      quando: d.quando,
      grupo: d.grupo,
      canais: CANAIS_EXTERNOS.map((canal) => {
        const editavel = aceitaOptOut(tipo, canal);
        const explicita = gravadas.get(`${tipo}:${canal}`);
        return {
          canal,
          ligado: editavel ? (explicita ?? d.padrao[canal]) : true,
          editavel,
          motivo: editavel ? null : MOTIVO_ESSENCIAL,
        };
      }),
    };
  });

  return {
    grupos: gruposDaArea(area)
      .map((grupo) => ({ grupo, linhas: linhas.filter((l) => l.grupo === grupo) }))
      .filter((g) => g.linhas.length > 0),
    whatsappDisponivel,
  };
}

export type EscolhaDeCanal = { tipo: string; canal: string; ativo: boolean };

export type ResultadoPreferencias = {
  /** Quantas escolhas mudaram de valor. Zero = nada a gravar. */
  alteradas: number;
  /** Escolhas recusadas: tipo fora da área da sessão, ou e-mail essencial. */
  ignoradas: number;
};

/**
 * Grava as escolhas desta sessão.
 *
 * Recusa em silêncio, contando: tipo fora do catálogo, tipo de outra área
 * (sessão da Central mexendo em aviso do Painel) e e-mail de tipo essencial. A
 * tela redesenha com o estado real, e a pessoa vê a caixa como ela ficou — é
 * mais honesto que um erro de formulário para uma caixa que nem devia estar
 * clicável.
 *
 * A trilha entra na mesma transação da gravação: ou as duas acontecem, ou
 * nenhuma.
 */
export function salvarPreferencias(
  db: Banco,
  ctx: Contexto,
  escolhas: readonly EscolhaDeCanal[],
  escrita: Escrita,
  agora = new Date(),
): ResultadoPreferencias {
  exigirCaixa(ctx);

  const area = areaDaSessao(ctx);
  const aceitas: { tipo: TipoNotificacao; canal: CanalExterno; ativo: boolean }[] = [];
  let ignoradas = 0;

  for (const escolha of escolhas) {
    const canal = CANAIS_EXTERNOS.find((c) => c === escolha.canal);
    if (
      !canal ||
      !eTipoConhecido(escolha.tipo) ||
      CATALOGO_NOTIFICACOES[escolha.tipo].area !== area ||
      !aceitaOptOut(escolha.tipo, canal)
    ) {
      ignoradas += 1;
      continue;
    }
    aceitas.push({ tipo: escolha.tipo, canal, ativo: escolha.ativo });
  }

  return db.transacao(() => {
    const gravadas = escolhasGravadas(db, ctx.userId);
    const antes: Record<string, unknown> = {};
    const depois: Record<string, unknown> = {};

    for (const { tipo, canal, ativo } of aceitas) {
      const chave = `${tipo}:${canal}`;
      const atual = gravadas.get(chave) ?? descricaoDoTipo(tipo).padrao[canal];
      if (atual === ativo) continue;

      db.run(
        `INSERT INTO notificacao_preferencias (user_id, tipo, canal, ativo, atualizado_em)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id, tipo, canal)
           DO UPDATE SET ativo = excluded.ativo, atualizado_em = excluded.atualizado_em`,
        [ctx.userId, tipo, canal, ativo ? 1 : 0, agora.toISOString()],
      );

      antes[chave] = atual ? 'ligado' : 'desligado';
      depois[chave] = ativo ? 'ligado' : 'desligado';
    }

    const campos = Object.keys(depois);
    if (campos.length > 0) {
      registrarAlteracao(
        db,
        {
          ator: escrita.ator,
          origem: escrita.origem,
          // A preferência é da pessoa; a empresa entra para que o recorte da
          // trilha do cliente a alcance.
          organizationId: eContextoDeCliente(ctx) ? ctx.organizationId : null,
          acao: ACAO_PREFERENCIA,
          entidade: ENTIDADE_PREFERENCIA,
          entidadeId: ctx.userId,
          antes,
          depois,
          campos,
        },
        agora,
      );
    }

    return { alteradas: campos.length, ignoradas };
  });
}
