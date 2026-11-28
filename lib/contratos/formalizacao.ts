/**
 * Formalização do contrato (tarefa 3.14b, seções 5.4 e 6.4).
 *
 * `conversao.ts` cria o contrato `RASCUNHO` com a versão 1 aberta; este módulo
 * é o que acontece **depois**: congelar a versão, gerar o documento imutável no
 * armazenamento privado, registrar que ele foi apresentado e registrar o aceite
 * que leva o contrato a `ATIVO` com início de vigência.
 *
 * ---------------------------------------------------------------------------
 * `ATIVO` não libera o produto
 * ---------------------------------------------------------------------------
 * A regra inegociável da seção 2 é que o acesso ao sistema de leilões depende
 * de aprovação comercial, contrato formalizado **e** provisionamento. Este
 * módulo entrega o segundo e só o segundo: nenhuma escrita em `organizations`,
 * em `leads`, em acesso ao produto ou em cobrança — e há teste para cada
 * ausência. Quem libera acesso é a tarefa 4.14, que lê três condições
 * independentes, e uma delas é implantação liberada.
 *
 * ---------------------------------------------------------------------------
 * O estado do contrato é consequência da evidência
 * ---------------------------------------------------------------------------
 * `trg_contratos_status_exige_evidencia` (D-226) recusa `ENVIADO` sem versão
 * atual enviada, `AGUARDANDO_ACEITE` sem envio pendente de aceite, e `ATIVO`
 * sem aceite registrado e sem início de vigência. Então a ordem de escrita é
 * sempre a mesma: **primeiro a evidência, depois o status**. Invertida, o
 * gatilho derruba a transação — e é de propósito que derrube.
 *
 * ---------------------------------------------------------------------------
 * Uma transição por ato
 * ---------------------------------------------------------------------------
 * Enviar move o contrato **uma** vez: para `AGUARDANDO_ACEITE` quando a versão
 * exige aceite — o caso de todo instrumento original (D-231) — e para `ENVIADO`
 * quando não exige, que é o aditivo sem mudança de obrigação da tarefa 4.11.
 * Passar por `ENVIADO` e em seguida por `AGUARDANDO_ACEITE` no mesmo ato daria
 * duas transições com a mesma evidência, e `status_em` teria de inventar a
 * diferença entre elas. O estado diz o que se espera agora, e o que se espera
 * depois do envio de um original é o aceite.
 *
 * Registrar o aceite também move uma vez, para `ATIVO`: o aceite é linha de
 * `aceites`, não estado do contrato.
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirTodas } from '../auth/rbac.ts';
import { registrarAlteracao, registrarEvento } from '../auditoria.ts';
import { novoId } from '../dominio/id.ts';
import { dataDoDia } from '../dominio/formato.ts';
import { LIMITE_DECLARACAO_ACEITE } from '../dominio/contrato.ts';
import {
  itensDaVersao,
  propostaDaEquipe,
  totaisDeItens,
  type ContextoMontagem,
  type ItemMontado,
  type TotaisDaVersao,
  type VersaoBruta,
} from '../propostas/montagem.ts';
import { instanteDoAto } from '../propostas/ciclo.ts';
import { efeitoDoAceiteNoContrato } from './vigencia.ts';
import {
  chaveDaVersaoDeContrato,
  portaArmazenamento,
  type PortaArmazenamento,
} from '../integracoes/armazenamento/index.ts';
import {
  documentoDoContrato,
  impressaoDoContrato,
  type VersaoContratoBruta,
} from './documento-contrato.ts';

/** Verbos da trilha, no padrão `entidade.acao` da auditoria. */
export const ACAO_FORMALIZACAO = {
  enviado: 'contrato.enviado',
  aceiteRegistrado: 'contrato.aceite.registrado',
  ativado: 'contrato.ativado',
} as const;

/**
 * Permissões de quem formaliza.
 *
 * `contrato.editar` é o ato; `contrato.ler` porque o fluxo lê o contrato antes
 * de escrevê-lo; `proposta.ler` e `preco.ler` porque o documento **imprime os
 * itens e os dois totais** da versão de proposta de origem (o contrato não
 * guarda valor, D-224). Quem não pode ver preço não pode gerar o instrumento
 * que o publica — mesma regra de `converterPropostaEmContrato` (D-209).
 */
const PERMISSOES_FORMALIZAR = [
  'contrato.editar',
  'contrato.ler',
  'proposta.ler',
  'preco.ler',
] as const;

/**
 * A declaração padrão do aceite registrado pelo Painel.
 *
 * `aceites.declaracao` guarda **o texto que a pessoa confirmou**, e não um
 * rótulo: é ele que uma auditoria futura lê para saber a que a empresa disse
 * sim. Pelo Painel o aceite é a transcrição de um fato externo — contrato
 * assinado em papel, aceite por e-mail —, e a declaração tem de dizer isso em
 * vez de imitar a frase da tela da Central, que é a da tarefa 4.12.
 */
export const DECLARACAO_ACEITE_PAINEL =
  'Aceite registrado pela equipe da Flex Auction, a partir de confirmação ' +
  'recebida da empresa fora da plataforma. O responsável pelo registro e a ' +
  'data e hora deste lançamento constam nesta evidência.';

/** Teto do texto da declaração, quando a equipe descreve o aceite recebido. */
export const LIMITE_DECLARACAO = LIMITE_DECLARACAO_ACEITE;

export type MotivoFalhaFormalizacao =
  | 'contrato_inexistente'
  | 'versao_inexistente'
  | 'versao_congelada'
  | 'contrato_nao_rascunho'
  | 'proposta_inexistente'
  | 'sem_itens'
  | 'contrato_mudou'
  | 'versao_nao_enviada'
  | 'contrato_nao_aguarda_aceite'
  | 'aceite_existente'
  | 'aceite_dispensado'
  | 'aceitante_invalido'
  | 'aceitante_sem_poder'
  | 'autoria_invalida'
  | 'origem_invalida'
  | 'declaracao_longa'
  | 'vigencia_invalida'
  | 'vigencia_futura';

export type ResultadoFormalizacao =
  | {
      ok: true;
      contratoId: string;
      versaoId: string;
      status: string;
      aceiteId?: string;
      /** O ato levou o contrato a vigorar? Falso no aceite de aditivo (4.11). */
      ativou?: boolean;
    }
  | { ok: false; motivo: MotivoFalhaFormalizacao; campo?: string };

/** O contexto do ato mais a porta de armazenamento, que só o envio usa. */
export type ContextoFormalizacao = ContextoMontagem & { armazenamento?: PortaArmazenamento };

export type ContratoBruto = {
  id: string;
  organization_id: string;
  proposta_id: string | null;
  codigo: string;
  titulo: string;
  status: string;
  status_em: string;
  vigencia_inicio_em: string | null;
  vigencia_fim_em: string | null;
  // As duas colunas da rescisão (014): a tela da 3.14c as lê para dizer, no
  // painel da vigência, quando e por que o contrato terminou.
  rescindido_em: string | null;
  rescisao_motivo: string | null;
  responsavel_user_id: string | null;
  criado_por_user_id: string | null;
  criado_em: string;
  atualizado_em: string;
  excluido_em: string | null;
};

/**
 * Quem assina o ato, **lido da sessão** e não do ator que veio junto.
 *
 * O ator de auditoria é um objeto montado por quem chama: ele aceita `userId`
 * nulo (há atores de sistema no projeto) e um `nome` qualquer. Nas duas
 * escritas deste módulo isso era buraco de evidência — `registrado_por_nome`
 * passava a aceitar "Fulano que não existe" quando o id vinha nulo, porque
 * `trg_aceites_registrado_por_equipe` só dispara com id preenchido, e a versão
 * congelava sem autor, para sempre, porque depois do congelamento a coluna é
 * imutável (bloqueante 2 da revisão da 3.14b).
 *
 * Aqui a autoria vem de `ctx.userId`, que nasce da sessão, e o nome vem do
 * cadastro — nunca da entrada. O ator continua sendo usado na trilha, e é por
 * isso que ele também tem de **concordar** com a sessão: trilha que nomeia uma
 * pessoa e evidência que nomeia outra, no mesmo ato, é pior que uma só.
 */
export function autoriaDaSessao(
  db: Banco,
  ctx: Contexto,
  contexto: ContextoMontagem,
): { userId: string; nome: string } | null {
  if (!contexto.ator.userId || contexto.ator.userId !== ctx.userId) return null;
  const usuario = db.one<{ nome: string }>(
    `SELECT nome FROM users
      WHERE id = ? AND escopo = 'FLEX' AND ativo = 1 AND excluido_em IS NULL`,
    [ctx.userId],
  );
  if (!usuario) return null;
  return { userId: ctx.userId, nome: usuario.nome };
}

/** O contrato da empresa, pela leitura do repositório (exclusão lógica fora). */
export function contratoDaEquipe(
  db: Banco,
  ctx: Contexto,
  contratoId: string,
  organizacao: string | null,
): ContratoBruto | null {
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, ['contrato.ler']);
  const orgId = escopoDeDados(ctx, organizacao);
  return repositorio(db, ctx).um<ContratoBruto>('contratos', contratoId, { organizacao: orgId });
}

/**
 * A versão atual do contrato. `atual = 1` é único por contrato, por índice.
 *
 * `preco.ler` junto com `contrato.ler`: a linha devolvida traz as condições
 * herdadas inteiras — prazo, fidelidade, dia de vencimento, condições de
 * pagamento, índice de reajuste e escopo. São as mesmas colunas que
 * `definirCondicoes` só grava com `preco.ler` e que a ficha do cliente recorta
 * por `preco.ler` na trilha: a guarda da função não pode ser mais fraca que o
 * dado que ela entrega (D-248).
 */
export function versaoAtualDoContrato(
  db: Banco,
  ctx: Contexto,
  contratoId: string,
  organizacao: string | null,
): VersaoContratoBruta | null {
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, ['contrato.ler', 'preco.ler']);
  const orgId = escopoDeDados(ctx, organizacao);
  const linhas = repositorio(db, ctx).lista<VersaoContratoBruta>('contrato_versoes', {
    organizacao: orgId,
    onde: `contrato_id = ? AND atual = 1
           AND EXISTS (SELECT 1 FROM contratos c
                        WHERE c.id = contrato_versoes.contrato_id
                          AND c.organization_id = contrato_versoes.organization_id
                          AND c.excluido_em IS NULL)`,
    parametros: [contratoId],
    limite: 1,
  });
  return linhas[0] ?? null;
}

/**
 * Quem é a empresa, para o cabeçalho do documento.
 *
 * Mesma leitura de `identidadeDaEmpresa`, em `ciclo.ts`, com a mesma razão de
 * escolher a razão social: é como o contratante se identifica num documento. O
 * CNPJ sai do cadastro de origem da proposta e, na falta dele, da própria
 * organização. Nada do representante: CPF e documento pessoal não têm papel no
 * que este arquivo prova.
 */
function identidadeDaEmpresa(
  db: Banco,
  orgId: string,
  leadId: string | null,
): { empresaNome: string; empresaCnpj: string | null } {
  const empresa = db.one<{
    razao_social: string;
    nome_fantasia: string | null;
    cnpj: string | null;
  }>(
    `SELECT razao_social, nome_fantasia, cnpj
       FROM organizations WHERE id = ? AND excluido_em IS NULL`,
    [orgId],
  );
  const lead = leadId
    ? db.one<{ cnpj: string | null }>(
        `SELECT cnpj FROM leads WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
        [leadId, orgId],
      )
    : null;
  const fantasia = empresa?.nome_fantasia?.trim();
  const razao = empresa?.razao_social?.trim();
  const nome = razao
    ? fantasia && fantasia !== razao
      ? `${razao} (${fantasia})`
      : razao
    : 'Empresa sem cadastro ativo';
  return { empresaNome: nome, empresaCnpj: lead?.cnpj ?? empresa?.cnpj ?? null };
}

/**
 * Tudo o que o documento do contrato mostra, lido de uma vez.
 *
 * Os itens e os totais vêm da **versão de proposta** apontada pela versão do
 * contrato, porque é lá que o preço vive (D-224). A versão de proposta é lida
 * pelo repositório com o filtro de organização, como qualquer outra leitura: o
 * gatilho de 014 já garante que ela é da mesma empresa, mas garantia de banco
 * não substitui o filtro no servidor que a seção 8 exige.
 */
function dadosDoDocumento(
  db: Banco,
  ctx: Contexto,
  contrato: ContratoBruto,
  versao: VersaoContratoBruta,
  orgId: string,
):
  | {
      ok: true;
      dados: {
        codigo: string;
        titulo: string;
        empresaNome: string;
        empresaCnpj: string | null;
        versao: VersaoContratoBruta;
        propostaCodigo: string | null;
        propostaVersaoNumero: number | null;
        itens: readonly ItemMontado[];
        totais: TotaisDaVersao;
      };
    }
  | { ok: false; motivo: MotivoFalhaFormalizacao } {
  const repo = repositorio(db, ctx);
  const propostaVersao = repo.um<VersaoBruta>('proposta_versoes', versao.proposta_versao_id, {
    organizacao: orgId,
  });
  if (!propostaVersao) return { ok: false, motivo: 'proposta_inexistente' };

  const proposta = contrato.proposta_id
    ? propostaDaEquipe(db, ctx, contrato.proposta_id, orgId)
    : null;
  const itens = itensDaVersao(db, ctx, propostaVersao.id, orgId);
  // Documento de contrato sem item nenhum não diz o que a empresa paga. A
  // versão de proposta não chega a congelar sem item (`pendenciasDe`), então
  // isto é defesa em profundidade contra linha montada por fora.
  if (itens.length === 0) return { ok: false, motivo: 'sem_itens' };

  return {
    ok: true,
    dados: {
      codigo: contrato.codigo,
      titulo: contrato.titulo,
      ...identidadeDaEmpresa(db, orgId, proposta?.lead_id ?? null),
      versao,
      propostaCodigo: proposta?.codigo ?? null,
      propostaVersaoNumero: propostaVersao.numero,
      itens,
      totais: totaisDeItens(itens),
    },
  };
}

// ---------------------------------------------------------------------------
// Envio: congelar a versão, gerar o documento e apresentar o instrumento
// ---------------------------------------------------------------------------

export type EntradaEnvioContrato = {
  organizacao: string | null;
  contratoId: string;
};

/**
 * Que estados admitem apresentar a versão atual (tarefa 4.11).
 *
 * `RASCUNHO` é o instrumento original indo pela primeira vez. `ATIVO` é o
 * aditivo: `abrirVersaoDoContrato` abriu a versão seguinte de um contrato que
 * vigora, e apresentá-la não suspende o que vale hoje — o contrato segue
 * `ATIVO`, e quem fica pendente é a versão. Os outros três estão fora: contrato
 * `ENVIADO` dispensou aceite e sua versão já foi apresentada, e `EXPIRADO` e
 * `RESCINDIDO` não voltam a vigorar (gatilho da 014).
 *
 * O motivo da recusa continua sendo `contrato_nao_rascunho`, com o nome que
 * nasceu na 3.14b: ele é lido por `mensagemRecusaContrato`, e a frase que a
 * tela mostra é "este contrato não está em rascunho" — verdadeira nos três
 * casos que sobram.
 */
function eApresentavel(status: string): boolean {
  return status === 'RASCUNHO' || status === 'ATIVO';
}

/**
 * Congela a versão atual, grava o documento imutável e apresenta o contrato.
 *
 * **Não manda e-mail.** O envio registrado aqui é o ato: a versão passa a ser o
 * instrumento apresentado, com autor, data e `sha256`. Quem entrega o arquivo à
 * empresa é o adaptador de e-mail transacional, fornecedor em aberto (pendência
 * humana), e a leitura pela Central é a tarefa 4.10.
 *
 * **A ordem é a de `enviarProposta`**: o objeto é gravado no armazenamento
 * **antes** da transação, porque a porta é assíncrona e a transação é síncrona.
 * A janela entre as duas é fechada por conferência — a transação recompara
 * `impressaoDoContrato` e recusa com `contrato_mudou` se o título, a empresa ou
 * uma condição mudaram no meio. O custo de recusar é um objeto órfão, que
 * nenhuma tela alcança; o custo de não conferir seria uma versão congelada cujo
 * documento diz outra coisa.
 */
export async function enviarContrato(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaEnvioContrato,
  contexto: ContextoFormalizacao,
): Promise<ResultadoFormalizacao> {
  // `exigirEscopo` antes das permissões: formalizar é ato da Flex. Hoje nenhum
  // papel de cliente tem `contrato.editar`, mas a regra não deve depender de
  // qual permissão um papel futuro receba.
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, PERMISSOES_FORMALIZAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const relogio = contexto.agora ?? new Date();

  // A autoria vem da sessão, e é conferida **antes** de gerar o documento: o
  // nome de quem apresenta sai impresso nele, e a coluna que o guarda é
  // imutável depois do congelamento.
  const autoria = autoriaDaSessao(db, ctx, contexto);
  if (!autoria) return { ok: false, motivo: 'autoria_invalida' };

  // --- passo 1: a prévia, que só existe para gerar o documento --------------
  const contratoPrevio = contratoDaEquipe(db, ctx, entrada.contratoId, organizacao);
  if (!contratoPrevio) return { ok: false, motivo: 'contrato_inexistente' };
  if (!eApresentavel(contratoPrevio.status)) return { ok: false, motivo: 'contrato_nao_rascunho' };
  const versaoPrevia = versaoAtualDoContrato(db, ctx, entrada.contratoId, organizacao);
  if (!versaoPrevia) return { ok: false, motivo: 'versao_inexistente' };
  if (versaoPrevia.congelada_em) return { ok: false, motivo: 'versao_congelada' };

  const previa = dadosDoDocumento(db, ctx, contratoPrevio, versaoPrevia, organizacao);
  if (!previa.ok) return previa;

  // O instante do ato vale para tudo — `congelada_em`, `enviada_em`,
  // `documento_gerado_em`, `status_em` e a hora da trilha. Duas marcas de tempo
  // diferentes no mesmo ato fazem a evidência duvidar de si.
  const agora = instanteDoAto(contratoPrevio.status_em, relogio);
  const iso = agora.toISOString();

  const impressao = impressaoDoContrato(previa.dados);
  const documento = documentoDoContrato(
    { ...previa.dados, apresentadoPor: autoria.nome },
    agora,
  );

  const chave = chaveDaVersaoDeContrato({
    organizationId: organizacao,
    contratoId: contratoPrevio.id,
    numero: versaoPrevia.numero,
    tipoMime: documento.tipoMime,
    sha256: documento.sha256,
  });
  const armazenamento = contexto.armazenamento ?? portaArmazenamento();
  const gravado = await armazenamento.gravar({
    chave,
    conteudo: documento.conteudo,
    tipoMime: documento.tipoMime,
  });
  // Divergência aqui é adaptador transformando conteúdo: levantar é melhor que
  // registrar prova de um arquivo que não é este.
  if (gravado.sha256 !== documento.sha256) {
    throw new Error(
      `Armazenamento devolveu sha256 diferente do documento gerado para a versão ${versaoPrevia.id}`,
    );
  }

  // --- passo 2: leitura e escrita na mesma transação ------------------------
  // Ver `LEITURA_DENTRO_DA_TRANSACAO`, em `montagem.ts`: congelar é
  // irreversível, e a releitura fora da transação deixaria passar a versão que
  // mudou entre a conferência e o congelamento.
  return db.transacao((): ResultadoFormalizacao => {
    const contrato = contratoDaEquipe(db, ctx, entrada.contratoId, organizacao);
    if (!contrato) return { ok: false, motivo: 'contrato_inexistente' };
    if (!eApresentavel(contrato.status)) return { ok: false, motivo: 'contrato_nao_rascunho' };
    const versao = versaoAtualDoContrato(db, ctx, entrada.contratoId, organizacao);
    if (!versao) return { ok: false, motivo: 'versao_inexistente' };
    if (versao.congelada_em) return { ok: false, motivo: 'versao_congelada' };

    const agoraDados = dadosDoDocumento(db, ctx, contrato, versao, organizacao);
    if (!agoraDados.ok) return agoraDados;
    if (
      versao.id !== versaoPrevia.id ||
      contrato.status_em !== contratoPrevio.status_em ||
      impressaoDoContrato(agoraDados.dados) !== impressao
    ) {
      return { ok: false, motivo: 'contrato_mudou' };
    }

    const repo = repositorio(db, ctx);
    // A versão exige aceite? Então o que se espera agora é o aceite. **Mas o
    // contrato que já vigora não muda de estado** (tarefa 4.11): apresentar um
    // aditivo não suspende o contrato vigente, e levá-lo de volta a
    // `AGUARDANDO_ACEITE` pararia a cobrança da fase 5 por causa de uma
    // alteração que a empresa ainda pode recusar. Quem passa a esperar aceite é
    // a versão, e é ela que `aceitePendenteDoContrato` nomeia.
    const status =
      contrato.status === 'ATIVO'
        ? 'ATIVO'
        : versao.exige_aceite === 1
          ? 'AGUARDANDO_ACEITE'
          : 'ENVIADO';
    const mudaStatus = status !== contrato.status;

    // A trilha vem **antes** das escritas, e é o único lugar em que a ordem se
    // inverte: `contrato_versoes.auditoria_id` existe para a versão apontar o
    // evento que a congelou, e a coluna só aceita escrita neste UPDATE — depois
    // dele o gatilho de imutabilidade recusa. Mesmo desenho de `enviarProposta`.
    const auditoriaId = registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_FORMALIZACAO.enviado,
        entidade: 'contrato_versoes',
        entidadeId: versao.id,
        detalhe: {
          // `numeroContrato` e não `codigo`: o redator de segredos apaga todo
          // campo cujo nome contenha "codigo", e aqui o número é justamente o
          // que responde "qual contrato era este" (mesma escolha de 3.14).
          numeroContrato: contrato.codigo,
          numeroVersao: versao.numero,
          tipo: versao.tipo,
          contratoId: contrato.id,
          propostaVersaoId: versao.proposta_versao_id,
          numeroProposta: agoraDados.dados.propostaCodigo,
          exigeAceite: versao.exige_aceite === 1,
          statusNovo: status,
          // Só o começo do hash, e nunca a chave: hexadecimal longo e campos
          // chamados "chave" são redigidos pelo filtro de segredos. O hash
          // inteiro está na coluna e no par de valores da alteração.
          documentoSha256Inicio: documento.sha256.slice(0, 12),
          documentoTipo: documento.tipoMime,
        },
      },
      agora,
    );

    exigirUmaLinha(
      repo.atualizar(
        'contrato_versoes',
        versao.id,
        {
          congelada_em: iso,
          enviada_em: iso,
          enviada_por_user_id: autoria.userId,
          // O nome fica **copiado** na versão, e não só o id: é a evidência de
          // quem apresentou, e ela continua legível depois de a pessoa sair da
          // Flex — `ON DELETE SET NULL` apaga o vínculo, não o fato.
          enviada_por_nome: autoria.nome,
          auditoria_id: auditoriaId,
          documento_storage_chave: gravado.chave,
          documento_storage_adaptador: gravado.adaptador,
          documento_sha256: gravado.sha256,
          documento_tipo_mime: documento.tipoMime,
          documento_gerado_em: documento.geradoEm,
          atualizado_em: iso,
        },
        organizacao,
      ),
      'contrato_versoes',
      versao.id,
    );

    exigirUmaLinha(
      repo.atualizar(
        'contratos',
        contrato.id,
        mudaStatus ? { status, status_em: iso, atualizado_em: iso } : { atualizado_em: iso },
        organizacao,
      ),
      'contratos',
      contrato.id,
    );

    // A alteração de estado só é registrada quando houve estado novo: no
    // aditivo, um par `ATIVO → ATIVO` na trilha afirmaria uma transição que não
    // aconteceu. O que aconteceu está no evento acima e na alteração da versão,
    // logo abaixo.
    if (mudaStatus) {
      registrarAlteracao(
        db,
        {
          ator: contexto.ator,
          origem: contexto.origem,
          organizationId: organizacao,
          acao: ACAO_FORMALIZACAO.enviado,
          entidade: 'contratos',
          entidadeId: contrato.id,
          antes: { status: contrato.status },
          depois: { status },
          campos: ['status'],
        },
        agora,
      );
    }
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_FORMALIZACAO.enviado,
        entidade: 'contrato_versoes',
        entidadeId: versao.id,
        antes: {
          congelada_em: versao.congelada_em,
          enviada_em: versao.enviada_em,
          enviada_por_nome: versao.enviada_por_nome,
          documento_sha256: null,
          documento_storage_adaptador: null,
          documento_gerado_em: null,
        },
        depois: {
          congelada_em: iso,
          enviada_em: iso,
          // O autor entra no par de valores porque é o campo que a seção 2
          // nomeia primeiro, e porque depois deste UPDATE a coluna é imutável:
          // se ela estiver errada, a trilha é o único lugar que diz o que foi
          // gravado (achado 4 da revisão).
          enviada_por_nome: autoria.nome,
          documento_sha256: documento.sha256,
          documento_storage_adaptador: gravado.adaptador,
          documento_gerado_em: documento.geradoEm,
        },
        // `documento_storage_chave` fica fora: o filtro de segredos redige todo
        // campo chamado "chave", então o par sairia vazio na trilha. Ela vive
        // na coluna, e o adaptador mais o hash identificam o objeto.
        campos: [
          'congelada_em',
          'enviada_em',
          'enviada_por_nome',
          'documento_sha256',
          'documento_storage_adaptador',
          'documento_gerado_em',
        ],
      },
      agora,
    );

    return { ok: true, contratoId: contrato.id, versaoId: versao.id, status };
  });
}

// ---------------------------------------------------------------------------
// Aceite e vigência
// ---------------------------------------------------------------------------

/**
 * O fim da vigência mora em `vigencia.ts` desde a tarefa 4.11, com o efeito do
 * aceite no contrato, e é reexportado aqui porque era público por este módulo
 * desde a 3.14b. O motivo da mudança está no cabeçalho de lá: `aditivo.ts`
 * precisa das mesmas contas e já lê este arquivo.
 */
export { fimDaVigencia } from './vigencia.ts';

export type EntradaAceite = {
  organizacao: string | null;
  contratoId: string;
  /** Quem da empresa aceitou. Precisa de vínculo ativo nela. */
  aceitanteUserId: string;
  /** O texto confirmado. Ausente, vale `DECLARACAO_ACEITE_PAINEL`. */
  declaracao?: string | null;
  /**
   * Início da vigência, `AAAA-MM-DD`. Ausente, é o dia do registro. Existe
   * porque o aceite registrado pelo Painel transcreve um fato anterior — o
   * contrato assinado em papel na semana passada começou a valer lá, não hoje.
   */
  vigenciaInicioEm?: string | null;
};

function limpar(valor: string | null | undefined): string | null {
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  return texto === '' ? null : texto;
}

/** `AAAA-MM-DD` que existe no calendário. Mesma conferência do `date()` da 014. */
function eDataDeCalendario(valor: string): boolean {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor);
  if (!partes) return false;
  const ano = Number(partes[1]);
  const mes = Number(partes[2]);
  const dia = Number(partes[3]);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  return (
    data.getUTCFullYear() === ano && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia
  );
}

/** Mesma guarda de `ciclo.ts`: escrita que não achou a linha perdeu a corrida. */
function exigirUmaLinha(alteradas: number, tabela: string, id: string): void {
  if (alteradas !== 1) {
    throw new Error(
      `Escrita em ${tabela} não alcançou a linha ${id}: ela foi alterada ou apagada ` +
        'entre a leitura e a escrita. Releia e refaça.',
    );
  }
}

/**
 * Registra, pelo Painel, o aceite da empresa e leva o contrato a `ATIVO`.
 *
 * **Origem `PAINEL`, e dita como tal.** O caminho normal é a pessoa da empresa
 * aceitar na própria conta (`CENTRAL`, tarefa 4.12, com IP e agente). Este é o
 * outro caminho: a equipe transcreve um aceite recebido fora da plataforma. A
 * coluna `origem` separa os dois para sempre, e `registrado_por_*` diz quem
 * transcreveu — `trg_aceites_registrado_por_equipe` cobra que seja usuário da
 * Flex com o nome igual ao dele, e `trg_aceites_usuario_da_empresa` cobra que o
 * aceitante tenha vínculo ativo na empresa, com nome e e-mail iguais aos dele.
 * Nenhum aceite anônimo e nenhum aceite fabricado em nome de quem não existe.
 *
 * **A evidência vem antes do estado.** O INSERT em `aceites` precede o UPDATE
 * do contrato porque `trg_contratos_status_exige_evidencia` só aceita `ATIVO`
 * com aceite da versão atual e início de vigência — e o `documento_sha256` do
 * aceite tem de ser o da versão enviada, o que `trg_aceites_versao_apresentada`
 * confere. Aceite de documento que ninguém apresentou não existe.
 *
 * **`ATIVO` não libera o produto**: ver o cabeçalho deste arquivo.
 */
export function registrarAceitePeloPainel(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaAceite,
  contexto: ContextoMontagem,
): ResultadoFormalizacao {
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, ['contrato.editar', 'contrato.ler']);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const relogio = contexto.agora ?? new Date();

  // Esta função **é** o caminho do Painel: a coluna `origem` existe para
  // separar os dois caminhos para sempre, e uma trilha que diz `CENTRAL` ao
  // lado de uma evidência que diz `PAINEL` desfaz essa separação (achado 3 da
  // revisão). O aceite da Central é a tarefa 4.12, com IP e agente de quem
  // aceitou.
  if (contexto.origem.area !== 'PAINEL') {
    return { ok: false, motivo: 'origem_invalida' };
  }
  const autoria = autoriaDaSessao(db, ctx, contexto);
  if (!autoria) return { ok: false, motivo: 'autoria_invalida' };

  const declaracao = limpar(entrada.declaracao) ?? DECLARACAO_ACEITE_PAINEL;
  if (declaracao.length > LIMITE_DECLARACAO) {
    return { ok: false, motivo: 'declaracao_longa', campo: 'declaracao' };
  }
  const inicioPedido = limpar(entrada.vigenciaInicioEm);
  // Forma **e** calendário: `2026-02-31` passa pela expressão e morre no
  // `CHECK` da 014 como erro de banco cru, quebrando a promessa
  // `{ ok: false, motivo }` (achado 1 da revisão). A conferência é remontar a
  // data em UTC e exigir que ela volte igual.
  if (inicioPedido !== null && !eDataDeCalendario(inicioPedido)) {
    return { ok: false, motivo: 'vigencia_invalida', campo: 'vigenciaInicioEm' };
  }
  // E vigência não começa no futuro. O campo existe para o aceite retroativo —
  // contrato assinado em papel na semana passada —, e `ATIVO` é o que a fase 5
  // lê para cobrar e a 4.14 lê como status válido: um ano digitado errado
  // produziria contrato vigente fora de qualquer realidade (achado 2).
  if (inicioPedido !== null && inicioPedido > dataDoDia(contexto.agora ?? new Date())) {
    return { ok: false, motivo: 'vigencia_futura', campo: 'vigenciaInicioEm' };
  }

  const aceiteId = novoId('ace');

  return db.transacao((): ResultadoFormalizacao => {
    const contrato = contratoDaEquipe(db, ctx, entrada.contratoId, organizacao);
    if (!contrato) return { ok: false, motivo: 'contrato_inexistente' };
    // Contrato apresentado e aguardando aceite, **ou** contrato vigente com
    // aditivo apresentado esperando o aceite novo (tarefa 4.11): as três
    // conferências da versão, logo abaixo, é que separam o segundo caso do
    // contrato ativo que não tem nada pendente. `ENVIADO` fica fora porque ele
    // é, por construção, o instrumento que **dispensa** aceite (ver o
    // cabeçalho); `EXPIRADO` e `RESCINDIDO` já passaram deste ponto e não
    // voltam a vigorar.
    if (contrato.status !== 'AGUARDANDO_ACEITE' && contrato.status !== 'ATIVO') {
      return {
        ok: false,
        motivo: contrato.status === 'ENVIADO' ? 'aceite_dispensado' : 'contrato_nao_aguarda_aceite',
      };
    }
    // Vigência retroativa é do aceite que **começa** a vigência. No aditivo o
    // contrato já vigora desde uma data que está gravada, e aceitar o aditivo
    // com outra data de início reescreveria o começo do contrato — ignorar o
    // campo em silêncio seria pior: a equipe acharia que gravou o que digitou.
    if (contrato.status === 'ATIVO' && inicioPedido !== null) {
      return { ok: false, motivo: 'vigencia_invalida', campo: 'vigenciaInicioEm' };
    }

    const versao = versaoAtualDoContrato(db, ctx, entrada.contratoId, organizacao);
    if (!versao) return { ok: false, motivo: 'versao_inexistente' };
    if (!versao.enviada_em || !versao.documento_sha256) {
      return { ok: false, motivo: 'versao_nao_enviada' };
    }
    if (versao.exige_aceite !== 1) return { ok: false, motivo: 'aceite_dispensado' };

    const repo = repositorio(db, ctx);
    const jaAceita = repo.contar('aceites', {
      organizacao,
      onde: 'versao_id = ?',
      parametros: [versao.id],
    });
    if (jaAceita > 0) return { ok: false, motivo: 'aceite_existente' };

    // O aceitante é pessoa **desta empresa**, com vínculo ativo: a mesma regra
    // que `trg_aceites_usuario_da_empresa` cobra, conferida aqui para que a
    // recusa saia como motivo legível em vez de erro de banco cru. O nome e o
    // e-mail são copiados do cadastro, não recebidos da entrada — evidência
    // com nome digitado por terceiro não prova nada.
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
      [entrada.aceitanteUserId, organizacao],
    );
    if (!aceitante) {
      return { ok: false, motivo: 'aceitante_invalido', campo: 'aceitanteUserId' };
    }
    // **Vínculo não é poder.** A seção 5.4 pede aceite "por usuário
    // autorizado", e a 5.3 põe a aprovação de contrato no representante legal:
    // no catálogo de `001_base.sql`, `contrato.aceitar` é de `rol_cli_legal` e
    // de mais ninguém — o comentário do próprio seed diz que o administrador da
    // empresa tem tudo "menos aceitar contrato". Sem esta conferência, o perfil
    // de consulta aparecia na evidência como quem aceitou e o contrato ia a
    // `ATIVO` (bloqueante 1 da revisão da 3.14b). O motivo é próprio para
    // separar "não é desta empresa" de "é, mas não pode aceitar".
    if (aceitante.pode !== 1) {
      return { ok: false, motivo: 'aceitante_sem_poder', campo: 'aceitanteUserId' };
    }

    const agora = instanteDoAto(contrato.status_em, relogio);
    const iso = agora.toISOString();
    // O que este aceite faz com o contrato: ativar o original, ou nada além de
    // prorrogar a vigência quando o aditivo é renovação (tarefa 4.11).
    const efeito = efeitoDoAceiteNoContrato(contrato, versao, { inicioPedido, agora, iso });
    const inicio = efeito.vigenciaInicioEm;
    const fim = efeito.vigenciaFimEm;

    const auditoriaId = registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_FORMALIZACAO.aceiteRegistrado,
        entidade: 'aceites',
        entidadeId: aceiteId,
        detalhe: {
          numeroContrato: contrato.codigo,
          contratoId: contrato.id,
          versaoId: versao.id,
          numeroVersao: versao.numero,
          origem: 'PAINEL',
          aceitanteUserId: aceitante.id,
          aceitanteNome: aceitante.nome,
          vigenciaInicioEm: inicio,
          vigenciaFimEm: fim,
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
        declaracao,
        origem: 'PAINEL',
        registrado_por_user_id: autoria.userId,
        registrado_por_nome: autoria.nome,
        // `ip` e `user_agent` ficam nulos de propósito: eles são a evidência
        // técnica de **quem aceitou**, e aqui quem está no navegador é a equipe
        // da Flex. Gravar o IP do Painel como se fosse o da empresa seria
        // evidência falsa — por isso 014 só os exige na origem `CENTRAL`.
        ip: null,
        user_agent: null,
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
      status: efeito.ativou ? 'ATIVO' : contrato.status,
      aceiteId,
      ativou: efeito.ativou,
    };
  });
}
