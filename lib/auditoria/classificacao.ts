/**
 * Classificação dos eventos da trilha (seção 6.10; tarefa 7.5).
 *
 * ---------------------------------------------------------------------------
 * O problema
 * ---------------------------------------------------------------------------
 * A seção 6.10 pede a trilha filtrável por **tipo de ação**, e nomeia nove:
 * login, criação, edição, exclusão, alteração de preço, contrato, pagamento,
 * permissões e infraestrutura. A trilha, por outro lado, guarda o verbo que
 * cada módulo escreveu — `contrato.ativado`, `pagamento.estornado`,
 * `lead.etapa.alterada` —, hoje perto de duzentos nomes distintos. Não existe
 * coluna de categoria, e criar uma significaria reescrever a trilha antiga e
 * confiar em cada escrita futura preencher o campo certo.
 *
 * Então a categoria é **derivada** do verbo, por regras ordenadas, em um só
 * lugar: aqui. E a mesma regra tem de valer em dois mundos — no JavaScript, que
 * desenha o rótulo de cada linha, e no SQL, que filtra e **pagina** no servidor.
 * Classificar em JavaScript depois de paginar daria página de 25 linhas com 3
 * do tipo pedido; filtrar em SQL com uma regra escrita à mão daria tela e
 * filtro discordando. Daí o desenho: um padrão só, convertido para regex de um
 * lado e para `GLOB` do outro, e um teste que prova que os dois concordam.
 *
 * ---------------------------------------------------------------------------
 * Primeira regra que casa, vence — e o domínio vence o verbo
 * ---------------------------------------------------------------------------
 * Um evento tem uma categoria só. A ordem põe os domínios (preço, pagamento,
 * contrato, infraestrutura) **antes** dos verbos genéricos (criação, edição,
 * exclusão), porque quem filtra "contrato" quer todo o ciclo do contrato,
 * inclusive o evento de criação; quem filtra "criação" quer o que não tem
 * domínio próprio — lead, documento, cadastro, chamado.
 *
 * Fora das nove, `OUTROS`: é melhor dizer "este evento não é nenhuma das nove"
 * do que empurrá-lo para uma categoria e fazer o filtro mentir.
 */

/** As nove da seção 6.10, mais o resto. */
export const CATEGORIAS_AUDITORIA = [
  'AUTENTICACAO',
  'PERMISSAO',
  'PRECO',
  'PAGAMENTO',
  'CONTRATO',
  'INFRAESTRUTURA',
  'EXCLUSAO',
  'CRIACAO',
  'EDICAO',
  'OUTROS',
] as const;

export type CategoriaAuditoria = (typeof CATEGORIAS_AUDITORIA)[number];

export const ROTULO_CATEGORIA: Record<CategoriaAuditoria, string> = {
  AUTENTICACAO: 'Login e sessão',
  PERMISSAO: 'Permissões e usuários',
  PRECO: 'Alteração de preço',
  PAGAMENTO: 'Pagamento e cobrança',
  CONTRATO: 'Contrato e proposta',
  INFRAESTRUTURA: 'Infraestrutura',
  EXCLUSAO: 'Exclusão',
  CRIACAO: 'Criação',
  EDICAO: 'Edição',
  OUTROS: 'Outros eventos',
};

type Regra = {
  categoria: CategoriaAuditoria;
  /** Padrões contra `acao`. `*` é o único curinga. */
  acoes: readonly string[];
  /** Padrões contra `campo`. Serve a preço: o verbo é de edição, o campo diz o quê. */
  campos?: readonly string[];
};

/**
 * As regras, na ordem em que são testadas.
 *
 * Decisões que valem explicação:
 *
 *  - **`assinatura.*` é contrato**, não pagamento: neste sistema a assinatura é
 *    a eletrônica do contrato (`assinatura.envelope.*`), e não a assinatura
 *    recorrente do plano — essa aparece como `fatura.*` e `cobranca.*`;
 *  - **preço casa por campo.** A alteração de valor chega como
 *    `proposta.atualizada` com `campo = 'valor_mensal'`. Classificar só pelo
 *    verbo deixaria a categoria que a seção 6.10 nomeia explicitamente quase
 *    vazia;
 *  - **implantação é infraestrutura.** É o projeto de entrada em produção de um
 *    ambiente, e quem audita "o que foi feito no ambiente deste cliente"
 *    espera encontrar os dois juntos;
 *  - **`*.salvo` é edição.** O verbo serve a criar e a alterar, e a trilha de
 *    criação verdadeira grava `*.criado`. Chamar de criação o que também é
 *    alteração faria o filtro de criação mentir mais do que o de edição.
 */
const REGRAS: readonly Regra[] = [
  {
    categoria: 'AUTENTICACAO',
    acoes: ['login.*', 'logout', 'logout.*', 'senha.*', 'mfa.*', 'sessao.*'],
  },
  {
    categoria: 'PERMISSAO',
    acoes: ['permissao.*', 'central.usuario.*', 'convite.*', 'acesso_produto.*'],
  },
  {
    categoria: 'PRECO',
    acoes: ['preco.*', 'proposta.item.*', 'proposta.condicoes.*'],
    campos: [
      'valor*',
      '*_valor',
      'preco*',
      '*_preco',
      '*mensalidade*',
      'desconto*',
      '*_desconto',
      '*reajuste*',
    ],
  },
  {
    categoria: 'PAGAMENTO',
    acoes: [
      'pagamento.*',
      'fatura.*',
      'fatura_avulsa.*',
      'cobranca.*',
      'financeiro.*',
      'politica_inadimplencia.*',
    ],
  },
  { categoria: 'CONTRATO', acoes: ['contrato.*', 'assinatura.*', 'proposta.*'] },
  {
    categoria: 'INFRAESTRUTURA',
    acoes: [
      'infraestrutura.*',
      'ambiente.*',
      'release.*',
      'cloud.*',
      'implantacao.*',
      'provisionamento.*',
    ],
  },
  {
    categoria: 'EXCLUSAO',
    acoes: [
      '*.removido',
      '*.removida',
      '*.excluido',
      '*.excluida',
      '*.descartado',
      '*.descartada',
      '*.cancelado',
      '*.cancelada',
      '*.retirada',
      '*.revogada',
      '*.desativado',
      '*.desativada',
    ],
  },
  {
    categoria: 'CRIACAO',
    acoes: [
      '*.criado',
      '*.criada',
      '*.aberto',
      '*.aberta',
      '*.registrado',
      '*.registrada',
      '*.enviado',
      '*.enviada',
      '*.emitido',
      '*.emitida',
      '*.pedida',
      '*.solicitada',
      '*.solicitado',
      '*.convidado',
      '*.adicionado',
    ],
  },
  {
    categoria: 'EDICAO',
    acoes: [
      '*.alterado',
      '*.alterada',
      '*.editado',
      '*.editada',
      '*.mudou',
      '*.atualizado',
      '*.atualizada',
      '*.salvo',
      '*.salva',
      '*.definida',
      '*.definidas',
      '*.trocado',
      '*.confirmado',
      '*.confirmada',
      '*.aceito',
      '*.aceita',
      '*.recusado',
      '*.recusada',
      '*.aprovada',
      '*.bloqueado',
      '*.liberado',
      '*.reativado',
      '*.resolvida',
      '*.respondida',
      '*.validada',
      '*.publicada',
      '*.limpada',
    ],
  },
];

function paraRegex(padrao: string): RegExp {
  const corpo = padrao
    .split('*')
    .map((parte) => parte.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${corpo}$`);
}

/** Cache: a mesma dúzia de padrões é testada por linha de uma página inteira. */
const REGEX = new Map<string, RegExp>();

function casa(padrao: string, valor: string): boolean {
  let re = REGEX.get(padrao);
  if (!re) {
    re = paraRegex(padrao);
    REGEX.set(padrao, re);
  }
  return re.test(valor);
}

function regraCasa(regra: Regra, acao: string, campo: string | null): boolean {
  if (regra.acoes.some((p) => casa(p, acao))) return true;
  if (campo && regra.campos?.some((p) => casa(p, campo))) return true;
  return false;
}

/** A categoria de um evento. Primeira regra que casa; `OUTROS` se nenhuma. */
export function categoriaDoEvento(acao: string, campo: string | null): CategoriaAuditoria {
  for (const regra of REGRAS) {
    if (regraCasa(regra, acao, campo)) return regra.categoria;
  }
  return 'OUTROS';
}

export type Predicado = { sql: string; parametros: string[] };

function predicadoDaRegra(regra: Regra): Predicado {
  const partes: string[] = [];
  const parametros: string[] = [];
  for (const p of regra.acoes) {
    partes.push('acao GLOB ?');
    parametros.push(p);
  }
  for (const p of regra.campos ?? []) {
    // `campo IS NOT NULL` explícito: `NULL GLOB ?` é NULL, e NULL dentro de um
    // `NOT (...)` de exclusão das regras anteriores não é falso — é NULL, e a
    // linha desapareceria dos dois lados do filtro.
    partes.push('(campo IS NOT NULL AND campo GLOB ?)');
    parametros.push(p);
  }
  return { sql: `(${partes.join(' OR ')})`, parametros };
}

/**
 * O `WHERE` de uma categoria: casa a regra dela e **não** casa nenhuma das
 * anteriores. Sem a segunda metade, "edição" devolveria também a edição de
 * contrato e a de preço, e as categorias somariam mais que o total.
 */
export function predicadoDaCategoria(categoria: CategoriaAuditoria): Predicado {
  const indice = REGRAS.findIndex((r) => r.categoria === categoria);
  const anteriores = (indice === -1 ? REGRAS : REGRAS.slice(0, indice)).map(predicadoDaRegra);
  const negativa = anteriores.length ? `NOT (${anteriores.map((p) => p.sql).join(' OR ')})` : null;
  const parametrosAnteriores = anteriores.flatMap((p) => p.parametros);

  if (indice === -1) {
    // `OUTROS`: nenhuma regra casa.
    return { sql: negativa ?? '1 = 1', parametros: parametrosAnteriores };
  }

  const regra = REGRAS[indice];
  if (!regra) return { sql: negativa ?? '1 = 1', parametros: parametrosAnteriores };
  const propria = predicadoDaRegra(regra);
  return negativa
    ? {
        sql: `(${propria.sql} AND ${negativa})`,
        parametros: [...propria.parametros, ...parametrosAnteriores],
      }
    : propria;
}

// ---------------------------------------------------------------------------
// Resultado do evento
// ---------------------------------------------------------------------------

/**
 * O "status" que a seção 6.10 pede no filtro.
 *
 * A trilha não tem coluna de status: ela tem o verbo, e o verbo diz se a coisa
 * aconteceu ou foi barrada. `login.falha`, `documento.envio_recusado` e
 * `permissao.negada` são a trilha de *tentativa*, e é exatamente o que uma
 * auditoria procura primeiro. Daí dois valores, derivados do mesmo jeito que a
 * categoria.
 */
export const RESULTADOS_AUDITORIA = ['CONCLUIDO', 'RECUSADO'] as const;
export type ResultadoAuditoria = (typeof RESULTADOS_AUDITORIA)[number];

export const ROTULO_RESULTADO: Record<ResultadoAuditoria, string> = {
  CONCLUIDO: 'Concluído',
  RECUSADO: 'Recusado ou falhou',
};

const PADROES_RECUSA: readonly string[] = [
  '*.falha',
  '*.falhou',
  '*.recusado',
  '*.recusada',
  '*.negada',
  '*.negado',
  '*.bloqueado',
  '*.invalida',
  '*.ignorado',
  '*.limitada',
  '*.indisponivel',
  '*.inexistente',
  '*.ilegivel',
  '*.em_uso',
  '*_recusado',
  '*_recusada',
  '*_falhou',
  '*_invalida',
  '*_perdida',
  '*_abandonada',
  '*.duplicado',
  '*.retido',
];

export function resultadoDoEvento(acao: string): ResultadoAuditoria {
  return PADROES_RECUSA.some((p) => casa(p, acao)) ? 'RECUSADO' : 'CONCLUIDO';
}

export function predicadoDoResultado(resultado: ResultadoAuditoria): Predicado {
  const partes = PADROES_RECUSA.map(() => 'acao GLOB ?').join(' OR ');
  const positivo = `(${partes})`;
  return resultado === 'RECUSADO'
    ? { sql: positivo, parametros: [...PADROES_RECUSA] }
    : { sql: `NOT ${positivo}`, parametros: [...PADROES_RECUSA] };
}

export function eCategoriaAuditoria(valor: string): valor is CategoriaAuditoria {
  return (CATEGORIAS_AUDITORIA as readonly string[]).includes(valor);
}

export function eResultadoAuditoria(valor: string): valor is ResultadoAuditoria {
  return (RESULTADOS_AUDITORIA as readonly string[]).includes(valor);
}
