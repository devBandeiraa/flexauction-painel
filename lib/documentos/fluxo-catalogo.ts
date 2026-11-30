/**
 * Borda de servidor da configuração do catálogo de documentos (tarefa 3.7b).
 *
 * A regra já existe em `catalogo.ts`, com 53 testes. Daqui saem só a costura e a
 * tradução: sessão do Painel e par cookie/campo de CSRF vêm de
 * `lib/painel/porteiro.ts`, a permissão é conferida com a frase desta tela, os
 * campos do formulário viram a entrada da regra, e o resultado vira o que a tela
 * mostra.
 *
 * ---------------------------------------------------------------------------
 * Três diferenças em relação às bordas da ficha do interessado
 * ---------------------------------------------------------------------------
 * **não há lead nem organização no caminho.** Configurar exigência documental é
 * ato sobre a plataforma inteira: não existe cadastro dono da decisão, e por
 * isso esta borda usa o porteiro cru em vez de `borda-painel.ts`. A permissão é
 * `catalogo_documento.gerenciar`, que a migração `010` reserva ao administrador
 * master.
 *
 * **o tamanho viaja em MiB.** A regra fala bytes, porque é o que o envio
 * confere; a tela fala MiB, porque é o que a pessoa escreve. A conversão mora
 * aqui, num lugar só, e a recusa do teto global é reescrita em MiB — a frase
 * canônica fala em bytes, e "15728640 bytes" numa tela de configuração é jargão
 * que ninguém confere de cabeça.
 *
 * **ativar e desativar é ação própria.** Mesmo verbo de trilha da edição
 * (`tipo_documento.alterado`, porque é a mesma linha mudando), mas formulário
 * separado: um botão numa lista, sem o formulário inteiro aberto. Toda recusa
 * dela volta como mensagem geral, porque o único campo que ela tem é o botão.
 */
import { pode } from '../auth/rbac.ts';
import { config } from '../config/ambiente.ts';
import { abrirPorteiroDoPainel } from '../painel/porteiro.ts';
import {
  criarTipoDocumento,
  editarTipoDocumento,
  mensagemRecusaCatalogo,
  PERMISSAO_CATALOGO,
  type CamposTipo,
  type ResultadoCatalogo,
} from './catalogo.ts';
import { CAIXA_MARCADA, CAMPO_CATALOGO, type EstadoCatalogo } from './estados-catalogo.ts';

export type { EstadoCatalogo } from './estados-catalogo.ts';

export const MENSAGEM_SEM_PERMISSAO_CATALOGO =
  'Seu perfil não inclui a permissão de configurar os documentos exigidos. Fale com um ' +
  'administrador master.';

const BYTES_POR_MIB = 1024 * 1024;

/** Campo da regra → campo do formulário, para a mensagem cair no lugar certo. */
const DO_CAMPO_DA_REGRA: Record<string, string> = {
  chave: CAMPO_CATALOGO.chave,
  nome: CAMPO_CATALOGO.nome,
  descricao: CAMPO_CATALOGO.descricao,
  obrigatoriedade: CAMPO_CATALOGO.obrigatoriedade,
  condicao: CAMPO_CATALOGO.condicao,
  escopo: CAMPO_CATALOGO.escopo,
  formatosMime: CAMPO_CATALOGO.formatos,
  tamanhoMaximoBytes: CAMPO_CATALOGO.tamanho,
  validadeMeses: CAMPO_CATALOGO.validade,
  ordem: CAMPO_CATALOGO.ordem,
  multiplos: CAMPO_CATALOGO.multiplos,
  sensivel: CAMPO_CATALOGO.sensivel,
  ativo: CAMPO_CATALOGO.ativo,
};

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor.trim() : '';
}

/** Caixa marcada envia o valor; desmarcada não envia campo nenhum. */
function caixa(dados: FormData, nome: string): boolean {
  return dados.getAll(nome).includes(CAIXA_MARCADA);
}

function lista(dados: FormData, nome: string): string[] {
  return dados.getAll(nome).filter((v): v is string => typeof v === 'string');
}

type LeituraNumero = { ok: true; valor: number | null } | { ok: false; mensagem: string };

/**
 * Tamanho em MB → bytes. Vazio significa "sem teto próprio" (vale o global).
 *
 * Vírgula vale como separador decimal: num campo que a equipe brasileira
 * preenche, recusar "2,5" seria erro de teclado tratado como erro de operação.
 * É por isso que o campo da tela é de texto e não `type="number"`: o navegador
 * sanitiza para string vazia tudo o que ele mesmo não sabe ler, e string vazia
 * aqui significa "apague o teto" — a digitação recusada viraria **aumento**
 * silencioso do limite. Achado na revisão independente.
 */
function tamanhoEmBytes(bruto: string): LeituraNumero {
  if (bruto === '') return { ok: true, valor: null };
  const numero = Number(bruto.replace(',', '.'));
  if (!Number.isFinite(numero) || numero <= 0) {
    return {
      ok: false,
      mensagem: 'Informe o tamanho em MB, com número maior que zero — por exemplo 5 ou 2,5.',
    };
  }
  const bytes = Math.round(numero * BYTES_POR_MIB);
  if (bytes <= 0) {
    return { ok: false, mensagem: 'O tamanho informado é menor que um byte.' };
  }
  return { ok: true, valor: bytes };
}

/**
 * Prazo de validade em meses. Vazio significa "não vence", e é esse vazio que
 * apaga o prazo gravado — por isso o campo da tela é de texto: em
 * `type="number"` o navegador sanitiza "12 meses" para string vazia, e a
 * digitação recusada viraria **remoção** silenciosa do prazo. Mesmo motivo do
 * campo de tamanho.
 */
function validadeLida(bruto: string): LeituraNumero {
  if (bruto === '') return { ok: true, valor: null };
  const recusa = {
    ok: false as const,
    mensagem:
      'Informe o prazo de validade em meses inteiros — por exemplo 12. Deixe em branco se o documento não vence.',
  };
  if (!/^[0-9]{1,4}$/.test(bruto)) return recusa;
  const numero = Number(bruto);
  if (!Number.isInteger(numero) || numero <= 0) return recusa;
  return { ok: true, valor: numero };
}

function ordemLida(bruto: string): LeituraNumero {
  if (bruto === '') return { ok: true, valor: null };
  const numero = Number(bruto);
  if (!Number.isInteger(numero)) {
    return { ok: false, mensagem: 'A ordem é um número inteiro, sem casas decimais.' };
  }
  return { ok: true, valor: numero };
}

/**
 * O teto global em MB, para a frase da recusa.
 *
 * Arredondado **para baixo**: para cima, um teto global fora da grade de MB
 * (ele é configurável) faria a mensagem anunciar um limite que o próprio
 * servidor recusaria no envio seguinte. Vírgula como separador, igual ao resto
 * da tela. Achado na revisão independente.
 */
function tetoGlobalEmMiB(): string {
  const mib = Math.floor((config.documentoTamanhoMaximoBytes / BYTES_POR_MIB) * 100) / 100;
  return String(mib).replace('.', ',');
}

/**
 * Resultado da regra → estado da tela.
 *
 * `campoAusente` lista os campos que **este** formulário não tem. A recusa que
 * aponta para um deles vira mensagem geral: aviso pendurado num campo que não
 * está na tela é aviso que ninguém vê.
 */
function responder(
  resultado: ResultadoCatalogo,
  tentativa: number,
  opcoes: { criacao?: boolean; camposAusentes?: readonly string[] } = {},
): EstadoCatalogo {
  if (!resultado.ok) {
    // As duas recusas de tamanho falam bytes na frase canônica, porque bytes é
    // o que o envio confere. Num campo rotulado "em MB", "15728640" é jargão
    // que ninguém verifica de cabeça — então as duas são reescritas aqui.
    const mensagem =
      resultado.motivo === 'tamanho_acima_do_global'
        ? `O tamanho máximo não pode passar do limite da plataforma (${tetoGlobalEmMiB()} MB).`
        : resultado.motivo === 'tamanho_invalido'
          ? 'Informe o tamanho em MB, com número maior que zero — por exemplo 5 ou 2,5.'
          : mensagemRecusaCatalogo(resultado.motivo, resultado.detalhe);

    const campo = resultado.campo ? DO_CAMPO_DA_REGRA[resultado.campo] : undefined;
    const ausente = campo ? (opcoes.camposAusentes ?? []).includes(campo) : true;
    const pedeConfirmacao = resultado.motivo === 'declassificacao_nao_confirmada';

    if (!campo || ausente) {
      return { erro: mensagem, ...(pedeConfirmacao ? { pedeConfirmacao: true } : {}), tentativa };
    }
    return {
      campos: { [campo]: mensagem },
      ...(pedeConfirmacao ? { pedeConfirmacao: true } : {}),
      tentativa,
    };
  }

  if (!resultado.alterou) {
    // Reenviar os mesmos valores não grava nem gera linha de trilha. Dizer
    // "salvo" ali faria a pessoa procurar na auditoria um evento que não
    // existe — mesma distinção dos controles da ficha do interessado.
    return { semMudanca: true, tentativa };
  }

  return {
    salvo: true,
    ...(opcoes.criacao ? { criado: resultado.tipoId } : {}),
    tentativa,
  };
}

type Aberto = {
  porteiro: Extract<ReturnType<typeof abrirPorteiroDoPainel>, { ok: true }>;
};

/** Sessão, CSRF e a permissão desta tela. */
function abrir(dados: FormData, tentativa: number): Aberto | { estado: EstadoCatalogo } {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { estado: { erro: porteiro.erro, tentativa } };

  // Conferida aqui para a tela dizer o que falta, e **de novo** dentro de
  // `catalogo.ts`, que é onde a garantia mora.
  if (!pode(porteiro.ctx, PERMISSAO_CATALOGO)) {
    return { estado: { erro: MENSAGEM_SEM_PERMISSAO_CATALOGO, tentativa } };
  }

  return { porteiro };
}

function eEstado(valor: Aberto | { estado: EstadoCatalogo }): valor is { estado: EstadoCatalogo } {
  return 'estado' in valor;
}

/**
 * Campos comuns aos dois formulários.
 *
 * Todos são enviados sempre, inclusive em branco: branco significa "sem
 * descrição", "sem condição", "sem teto próprio" — e é isso que apaga o valor
 * anterior. A regra distingue ausente de vazio justamente para isso.
 */
function camposDoFormulario(
  dados: FormData,
  tentativa: number,
): { campos: CamposTipo } | { estado: EstadoCatalogo } {
  // Campo **ausente** preserva o teto gravado; campo presente e vazio apaga.
  // A tela não envia o campo quando o valor digitado é igual ao que foi
  // desenhado: MB tem duas casas e byte não, então reenviar "12,35" para um
  // teto de 12.944.671 bytes gravaria 12.949.914 e anunciaria "alterações
  // gravadas" numa tela em que ninguém mexeu. Achado na revisão independente.
  const enviouTamanho = dados.has(CAMPO_CATALOGO.tamanho);
  const tamanho = tamanhoEmBytes(texto(dados, CAMPO_CATALOGO.tamanho));
  if (!tamanho.ok) {
    return { estado: { campos: { [CAMPO_CATALOGO.tamanho]: tamanho.mensagem }, tentativa } };
  }

  // Campo **ausente** preserva o prazo gravado; presente e vazio apaga. A tela
  // envia sempre, porque meses não têm arredondamento e o reenvio do mesmo
  // número não muda nada.
  const enviouValidade = dados.has(CAMPO_CATALOGO.validade);
  const validade = validadeLida(texto(dados, CAMPO_CATALOGO.validade));
  if (!validade.ok) {
    return { estado: { campos: { [CAMPO_CATALOGO.validade]: validade.mensagem }, tentativa } };
  }

  const ordem = ordemLida(texto(dados, CAMPO_CATALOGO.ordem));
  if (!ordem.ok) {
    return { estado: { campos: { [CAMPO_CATALOGO.ordem]: ordem.mensagem }, tentativa } };
  }

  return {
    campos: {
      nome: texto(dados, CAMPO_CATALOGO.nome),
      descricao: texto(dados, CAMPO_CATALOGO.descricao),
      obrigatoriedade: texto(dados, CAMPO_CATALOGO.obrigatoriedade),
      condicao: texto(dados, CAMPO_CATALOGO.condicao),
      escopo: texto(dados, CAMPO_CATALOGO.escopo),
      formatosMime: lista(dados, CAMPO_CATALOGO.formatos),
      ...(enviouTamanho ? { tamanhoMaximoBytes: tamanho.valor } : {}),
      ...(enviouValidade ? { validadeMeses: validade.valor } : {}),
      sensivel: caixa(dados, CAMPO_CATALOGO.sensivel),
      multiplos: caixa(dados, CAMPO_CATALOGO.multiplos),
      ...(ordem.valor === null ? {} : { ordem: ordem.valor }),
    },
  };
}

/** Acrescenta um tipo ao catálogo. */
export async function processarCriacaoDeTipo(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoCatalogo> {
  const aberto = abrir(dados, tentativa);
  if (eEstado(aberto)) return aberto.estado;

  const lidos = camposDoFormulario(dados, tentativa);
  if ('estado' in lidos) return lidos.estado;

  // A ordem do tipo novo é escolhida na tela, que sugere o fim da lista. Em
  // branco ela seria 0 — o tipo nasceria no topo, silenciosamente.
  if (lidos.campos.ordem === undefined) {
    return {
      campos: { [CAMPO_CATALOGO.ordem]: 'Informe em que posição o tipo entra na lista.' },
      tentativa,
    };
  }

  const resultado = criarTipoDocumento(
    aberto.porteiro.db,
    aberto.porteiro.ctx,
    {
      ...lidos.campos,
      chave: texto(dados, CAMPO_CATALOGO.chave),
      nome: lidos.campos.nome ?? '',
      obrigatoriedade: lidos.campos.obrigatoriedade ?? '',
    },
    aberto.porteiro.contexto,
  );

  // O formulário de criação não tem caixa de "ativo": tipo novo nasce ativo.
  return responder(resultado, tentativa, {
    criacao: true,
    camposAusentes: [CAMPO_CATALOGO.ativo],
  });
}

/** Altera um tipo existente. A chave viaja e tem de ser a mesma. */
export async function processarEdicaoDeTipo(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoCatalogo> {
  const aberto = abrir(dados, tentativa);
  if (eEstado(aberto)) return aberto.estado;

  const lidos = camposDoFormulario(dados, tentativa);
  if ('estado' in lidos) return lidos.estado;

  const resultado = editarTipoDocumento(
    aberto.porteiro.db,
    aberto.porteiro.ctx,
    {
      ...lidos.campos,
      tipoId: texto(dados, CAMPO_CATALOGO.tipo),
      chave: texto(dados, CAMPO_CATALOGO.chave),
      confirmarDeclassificacao: caixa(dados, CAMPO_CATALOGO.confirmarDeclassificacao),
    },
    aberto.porteiro.contexto,
  );

  // Ativar e desativar é a outra ação: a recusa de `ativo` não tem campo aqui.
  return responder(resultado, tentativa, { camposAusentes: [CAMPO_CATALOGO.ativo] });
}

/**
 * Desativa ou reativa um tipo.
 *
 * Só `ativo` viaja: todo o resto fica como está, pela convenção de "campo
 * ausente preserva". Desativar é recusado enquanto houver pedido vivo com um
 * interessado ou arquivo esperando decisão — a tela já diz isso antes, e aqui a
 * recusa volta como mensagem geral porque este formulário é um botão.
 */
export async function processarAtivacaoDeTipo(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoCatalogo> {
  const aberto = abrir(dados, tentativa);
  if (eEstado(aberto)) return aberto.estado;

  const pedido = texto(dados, CAMPO_CATALOGO.ativo);
  if (pedido !== '0' && pedido !== '1') {
    return { erro: 'Não entendemos se o pedido era ativar ou desativar o tipo.', tentativa };
  }

  const resultado = editarTipoDocumento(
    aberto.porteiro.db,
    aberto.porteiro.ctx,
    { tipoId: texto(dados, CAMPO_CATALOGO.tipo), ativo: pedido === '1' },
    aberto.porteiro.contexto,
  );

  // Nenhum campo: a recusa é sempre mensagem geral.
  return responder(resultado, tentativa, {
    camposAusentes: Object.values(CAMPO_CATALOGO),
  });
}
