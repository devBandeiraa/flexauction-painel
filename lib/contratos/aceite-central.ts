/**
 * O aceite dado pela própria empresa, na Central (seção 5.4; tarefa 4.10).
 *
 * ---------------------------------------------------------------------------
 * Por que não é `registrarAceitePeloPainel` com outro `origem`
 * ---------------------------------------------------------------------------
 * São dois atos diferentes, e a diferença é toda em quem decide o quê:
 *
 *  * no Painel, a equipe **transcreve** um aceite recebido fora da plataforma.
 *    Ela escolhe quem aceitou, escreve a declaração e pode datar a vigência no
 *    passado, porque o fato aconteceu antes. `ip` e `user_agent` ficam nulos:
 *    quem está no navegador é a Flex;
 *  * aqui, a pessoa da empresa **pratica** o ato. Ela não escolhe nada disso:
 *    quem aceitou é quem está na sessão, a declaração é a frase que estava na
 *    tela ao lado da caixa, e a vigência começa hoje. `ip` e `user_agent` são
 *    obrigatórios — eles são a evidência técnica que a seção 5.4 pede, e um
 *    aceite em tela sem eles não é evidência de nada.
 *
 * Juntar os dois em uma função só significaria aceitar, do lado da Central,
 * parâmetros que a Central não pode ter: `aceitanteUserId` vindo do formulário
 * seria uma pessoa da empresa aceitando em nome de outra, e `vigenciaInicioEm`
 * seria a empresa escolhendo quando o contrato passou a valer.
 *
 * ---------------------------------------------------------------------------
 * O que o aceite não é
 * ---------------------------------------------------------------------------
 * **Não é assinatura eletrônica.** É aceite explícito em tela, com evidência
 * técnica, e a seção 5.4 é expressa: um checkbox não equivale a assinatura
 * qualificada ou avançada. `AVISO_ACEITE_NAO_E_ASSINATURA` é o texto que a tela
 * mostra, e ele entra na declaração gravada — a evidência diz, com as palavras
 * que a pessoa leu, o que ela confirmou e o que isso não é.
 *
 * **Não libera o sistema de leilões.** `ATIVO` é status contratual; o acesso
 * depende também de implantação liberada e de permissão individual (seção 5.7,
 * tarefa 4.13). A regra da seção 2 é que aceite não é provisionamento.
 */
import { registrarAlteracao, registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import { exigirEscopo, exigirTodas } from '../auth/rbac.ts';
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { AVISO_ACEITE_NAO_E_ASSINATURA, type StatusContrato } from '../dominio/contrato.ts';
import { novoId } from '../dominio/id.ts';
import { instanteDoAto } from '../propostas/ciclo.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import { ACAO_FORMALIZACAO, type ContratoBruto } from './formalizacao.ts';
import { efeitoDoAceiteNoContrato } from './vigencia.ts';

/** Verbo próprio da trilha: o aceite da Central é ato da empresa, não da Flex. */
export const ACAO_ACEITE_CENTRAL = 'contrato.aceite.confirmado';

/**
 * A frase que a pessoa confirma, palavra por palavra — e que fica gravada em
 * `aceites.declaracao`.
 *
 * Ela é a evidência de **o que** estava escrito ao lado da caixa, e por isso
 * mora ao lado da regra, não no componente: texto de tela muda com o tempo, e a
 * evidência não pode depender de um arquivo de interface para ser entendida
 * depois. A tela mostra esta mesma constante, nunca uma cópia.
 */
export const DECLARACAO_ACEITE_CENTRAL =
  'Declaro que li o contrato na íntegra, que tenho poderes para aceitá-lo em ' +
  'nome da empresa e que concordo com as suas condições. ' +
  AVISO_ACEITE_NAO_E_ASSINATURA;

export type MotivoFalhaAceiteCentral =
  | 'contrato_inexistente'
  | 'versao_inexistente'
  | 'versao_nao_enviada'
  | 'versao_mudou'
  | 'contrato_nao_aguarda_aceite'
  | 'aceite_existente'
  | 'aceite_dispensado'
  | 'aceite_nao_confirmado'
  | 'aceitante_invalido'
  | 'aceitante_sem_poder'
  | 'evidencia_ausente'
  | 'origem_invalida';

export type ResultadoAceiteCentral =
  | {
      ok: true;
      contratoId: string;
      versaoId: string;
      aceiteId: string;
      status: StatusContrato;
      /** O ato levou o contrato a vigorar? Falso no aceite de aditivo (4.11). */
      ativou: boolean;
    }
  | { ok: false; motivo: MotivoFalhaAceiteCentral; campo?: string };

export type EntradaAceiteCentral = {
  contratoId: string;
  /**
   * A versão que a tela mostrou, vinda do formulário.
   *
   * Sem ela, o aceite gravava a versão que fosse `atual` no instante do POST:
   * a Flex retirava o aditivo e apresentava outro enquanto a página estava
   * aberta, e o clique assinava um documento que ninguém leu — com a
   * declaração "li o contrato na íntegra" por cima. Quando ela não bate com a
   * versão atual, o aceite é recusado com `versao_mudou` e a pessoa relê
   * (bloqueante do portão da fase 4).
   */
  versaoId?: string;
  /**
   * A caixa de confirmação veio marcada? A seção 5.4 pede "ação afirmativa", e
   * requisição sem o campo é formulário reenviado ou montado à mão — nos dois
   * casos ninguém marcou nada.
   */
  confirmado: boolean;
};

export type ContextoAceiteCentral = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

/** Mesma guarda de `formalizacao.ts`: escrita que não achou a linha perdeu a corrida. */
function exigirUmaLinha(alteradas: number, tabela: string, id: string): void {
  if (alteradas !== 1) {
    throw new Error(
      `Escrita em ${tabela} não alcançou a linha ${id}: ela foi alterada ou apagada ` +
        'entre a leitura e a escrita. Releia e refaça.',
    );
  }
}

type VersaoParaAceite = {
  id: string;
  numero: number;
  tipo: string;
  exige_aceite: number;
  enviada_em: string | null;
  documento_sha256: string | null;
  prazo_meses: number | null;
};

/**
 * Registra o aceite da empresa e leva o contrato a `ATIVO`.
 *
 * **Nada do ato vem da requisição além do id do contrato e da confirmação.** A
 * empresa é a da sessão (`orgIdObrigatorio`), o aceitante é o usuário da
 * sessão, a declaração é a constante deste módulo, a vigência começa no dia do
 * ato e a evidência técnica vem dos cabeçalhos da requisição. Trocar o id do
 * contrato no navegador só alcança contrato da própria empresa, porque o
 * recorte está no `WHERE`.
 *
 * **A evidência vem antes do estado**, como no Painel: `aceites` é inserido
 * primeiro porque `trg_contratos_status_exige_evidencia` só admite `ATIVO` com
 * aceite da versão atual, e `trg_aceites_versao_apresentada` confere que o
 * `documento_sha256` do aceite é o da versão apresentada. Aceite de documento
 * que ninguém apresentou não existe.
 */
export function registrarAceitePelaCentral(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaAceiteCentral,
  contexto: ContextoAceiteCentral,
): ResultadoAceiteCentral {
  // Escopo e as duas permissões: ler o instrumento e aceitá-lo. `contrato.ler`
  // entra porque este ato publica, na resposta, o estado de um contrato — e
  // porque quem aceita sem poder ler aceitou o que não leu.
  exigirEscopo(ctx, 'CLIENTE');
  exigirTodas(ctx, ['contrato.ler', 'contrato.aceitar']);
  const organizacao = orgIdObrigatorio(ctx);
  const relogio = contexto.agora ?? new Date();

  // Esta função **é** o caminho da Central, e a coluna `origem` separa os dois
  // caminhos para sempre. Mesma conferência que o lado do Painel faz ao
  // contrário, e pelo mesmo motivo: trilha que diz uma coisa ao lado de
  // evidência que diz outra desfaz a separação.
  if (contexto.origem.area !== 'CENTRAL') {
    return { ok: false, motivo: 'origem_invalida' };
  }

  // Ação afirmativa, antes de qualquer leitura: sem a caixa marcada não houve
  // ato, e não há por que ir ao banco.
  if (entrada.confirmado !== true) {
    return { ok: false, motivo: 'aceite_nao_confirmado', campo: 'confirmacao' };
  }

  // A evidência técnica é condição do ato, não enfeite: `014_contratos.sql`
  // exige `ip` e `user_agent` em aceite de origem `CENTRAL`, e a recusa sai
  // como motivo legível em vez de erro de banco cru.
  const ip = typeof contexto.origem.ip === 'string' ? contexto.origem.ip.trim() : '';
  const userAgent =
    typeof contexto.origem.userAgent === 'string' ? contexto.origem.userAgent.trim() : '';
  if (ip === '' || userAgent === '') {
    return { ok: false, motivo: 'evidencia_ausente' };
  }

  const aceiteId = novoId('ace');

  return db.transacao((): ResultadoAceiteCentral => {
    const repo = repositorio(db, ctx);

    const contrato = repo.um<ContratoBruto>('contratos', entrada.contratoId, { organizacao });
    // Rascunho da Flex é tratado como inexistente: ele não foi apresentado a
    // ninguém, e dizer "este contrato não aguarda aceite" revelaria que existe
    // um instrumento em preparação (D-104).
    if (!contrato || contrato.status === 'RASCUNHO') {
      return { ok: false, motivo: 'contrato_inexistente' };
    }
    // Instrumento aguardando aceite, **ou** contrato vigente com aditivo
    // apresentado esperando o aceite novo (tarefa 4.11): o que separa o segundo
    // caso do contrato ativo sem nada pendente são as três conferências da
    // versão, logo abaixo. `ENVIADO` dispensou aceite por construção, e
    // `EXPIRADO` e `RESCINDIDO` não voltam a vigorar.
    if (contrato.status !== 'AGUARDANDO_ACEITE' && contrato.status !== 'ATIVO') {
      return {
        ok: false,
        motivo: contrato.status === 'ENVIADO' ? 'aceite_dispensado' : 'contrato_nao_aguarda_aceite',
      };
    }

    const versao = db.one<VersaoParaAceite>(
      `SELECT id, numero, tipo, exige_aceite, enviada_em, documento_sha256, prazo_meses
         FROM contrato_versoes
        WHERE contrato_id = ? AND organization_id = ? AND atual = 1`,
      [contrato.id, organizacao],
    );
    if (!versao) return { ok: false, motivo: 'versao_inexistente' };
    // A versão que a tela mostrou tem de ser a que está sendo aceita. A
    // comparação é aqui dentro, com a leitura da transação: entre o render e o
    // clique a Flex pode ter retirado a versão e apresentado outra, e aceitar
    // "a atual" assinaria um documento que a pessoa não viu.
    if (entrada.versaoId && entrada.versaoId !== versao.id) {
      return { ok: false, motivo: 'versao_mudou' };
    }
    if (!versao.enviada_em || !versao.documento_sha256) {
      return { ok: false, motivo: 'versao_nao_enviada' };
    }
    if (versao.exige_aceite !== 1) return { ok: false, motivo: 'aceite_dispensado' };

    // Qualquer aceite da versão encerra a questão, inclusive o de outra pessoa
    // da empresa e o transcrito pelo Painel: o instrumento foi aceito uma vez.
    // A contagem é relida **dentro** da transação, que é o que impede dois
    // cliques simultâneos de gravarem duas evidências do mesmo ato.
    const jaAceita = repo.contar('aceites', {
      organizacao,
      onde: 'versao_id = ?',
      parametros: [versao.id],
    });
    if (jaAceita > 0) return { ok: false, motivo: 'aceite_existente' };

    // Quem aceita é quem está na sessão, e o nome e o e-mail da evidência são
    // **copiados do cadastro**, nunca recebidos da entrada. A consulta repete,
    // de propósito, as condições que `trg_aceites_usuario_da_empresa` cobra:
    // vínculo ativo nesta empresa, conta ativa, escopo `CLIENTE`. E repete a
    // conferência de `contrato.aceitar` no banco, em vez de confiar só no
    // contexto da sessão — a permissão pode ter sido retirada depois de o
    // formulário abrir, e a sessão em memória não sabe disso.
    const aceitante = db.one<{ id: string; nome: string; email: string; pode: number }>(
      `SELECT u.id, u.nome, u.email,
              EXISTS (SELECT 1
                        FROM role_permissions rp
                        JOIN permissions p ON p.id = rp.permission_id
                       WHERE rp.role_id = m.role_id AND p.chave = 'contrato.aceitar') AS pode
         FROM users u
         JOIN memberships m ON m.user_id = u.id
        WHERE u.id = ? AND u.escopo = 'CLIENTE' AND u.ativo = 1 AND u.excluido_em IS NULL
          AND m.organization_id = ? AND m.revogado_em IS NULL`,
      [ctx.userId, organizacao],
    );
    if (!aceitante) return { ok: false, motivo: 'aceitante_invalido' };
    if (aceitante.pode !== 1) return { ok: false, motivo: 'aceitante_sem_poder' };

    const agora = instanteDoAto(contrato.status_em, relogio);
    const iso = agora.toISOString();
    // O que este aceite faz com o contrato: ativar o instrumento original, ou —
    // no aditivo de contrato vigente — nada além de prorrogar a vigência quando
    // a versão é renovação (tarefa 4.11). A Central nunca manda data: a
    // vigência do original começa hoje.
    const efeito = efeitoDoAceiteNoContrato(contrato, versao, { agora, iso });
    const inicio = efeito.vigenciaInicioEm;
    const fim = efeito.vigenciaFimEm;

    const auditoriaId = registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_ACEITE_CENTRAL,
        entidade: 'aceites',
        entidadeId: aceiteId,
        detalhe: {
          // `numeroContrato`, nunca `codigo`: o redator de segredos apaga todo
          // campo cujo nome contenha "codigo" (mesma escolha de 3.14).
          numeroContrato: contrato.codigo,
          contratoId: contrato.id,
          versaoId: versao.id,
          numeroVersao: versao.numero,
          origem: 'CENTRAL',
          aceitanteUserId: aceitante.id,
          aceitanteNome: aceitante.nome,
          vigenciaInicioEm: inicio,
          vigenciaFimEm: fim,
          // Só o começo do hash: hexadecimal longo é redigido pelo filtro de
          // segredos. O hash inteiro está na coluna do aceite.
          documentoSha256Inicio: versao.documento_sha256.slice(0, 12),
        },
      },
      agora,
    );

    repo.inserir(
      'aceites',
      {
        id: aceiteId,
        contrato_id: contrato.id,
        versao_id: versao.id,
        user_id: aceitante.id,
        usuario_nome: aceitante.nome,
        usuario_email: aceitante.email,
        aceito_em: iso,
        declaracao: DECLARACAO_ACEITE_CENTRAL,
        origem: 'CENTRAL',
        // Ninguém transcreveu: o ato foi praticado na própria conta. As duas
        // colunas existem para o caminho do Painel, e preenchê-las aqui diria
        // que houve um intermediário que não houve.
        registrado_por_user_id: null,
        registrado_por_nome: null,
        ip,
        user_agent: userAgent,
        documento_sha256: versao.documento_sha256,
        auditoria_id: auditoriaId,
        criado_em: iso,
      },
      organizacao,
    );

    exigirUmaLinha(
      repo.atualizar('contratos', contrato.id, efeito.campos, organizacao),
      'contratos',
      contrato.id,
    );

    // A alteração registra **o que mudou**: no original, estado e vigência; no
    // aditivo, só a vigência, e só quando a renovação a prorrogou. Par
    // `ATIVO → ATIVO` seria a trilha afirmando uma transição que não houve.
    // `atualizado_em` e `status_em` ficam fora do par de valores: o
    // primeiro é carimbo de linha, o segundo é a hora da transição — e a hora do
    // ato já é a da própria linha de trilha. O que a seção 8 cobra é o valor que
    // mudou, e repetir o relógio em três lugares é ruído.
    const IGNORADOS = new Set(['atualizado_em', 'status_em']);
    const camposMudados = Object.keys(efeito.campos).filter((campo) => !IGNORADOS.has(campo));
    if (camposMudados.length > 0) {
      registrarAlteracao(
        db,
        {
          ator: contexto.ator,
          origem: contexto.origem,
          organizationId: organizacao,
          acao: ACAO_FORMALIZACAO.ativado,
          entidade: 'contratos',
          entidadeId: contrato.id,
          antes: Object.fromEntries(
            camposMudados.map((campo) => [
              campo,
              (contrato as unknown as Record<string, string | null>)[campo] ?? null,
            ]),
          ),
          depois: Object.fromEntries(camposMudados.map((campo) => [campo, efeito.campos[campo]])),
          campos: camposMudados,
        },
        agora,
      );
    }

    return {
      ok: true,
      contratoId: contrato.id,
      versaoId: versao.id,
      aceiteId,
      status: efeito.ativou ? 'ATIVO' : (contrato.status as StatusContrato),
      ativou: efeito.ativou,
    };
  });
}
