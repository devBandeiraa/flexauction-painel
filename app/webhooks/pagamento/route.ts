/**
 * Rota do webhook do gateway de pagamento (seções 5.5 e 8; tarefa 5.6).
 *
 * É o único endereço público desta aplicação que escreve dinheiro, e por isso
 * ele é curto: lê os bytes, normaliza cabeçalhos, chama
 * `receberEventoDoGateway` e traduz o retorno em código HTTP. Nenhuma regra
 * vive aqui.
 *
 * ---------------------------------------------------------------------------
 * Por que não há sessão nem CSRF nesta rota
 * ---------------------------------------------------------------------------
 * Quem chama é o servidor do fornecedor, que não tem cookie nem tela. A
 * credencial é a **assinatura HMAC** do próprio evento, conferida na porta
 * antes de o corpo ser interpretado. CSRF é defesa contra o navegador de um
 * usuário autenticado ser usado contra ele; aqui não há usuário autenticado, e
 * exigir token de formulário tornaria a rota inútil sem acrescentar segurança.
 *
 * `/webhooks` fica fora de `/admin` e de `/central` de propósito: não é área de
 * ninguém, e `rotaExigeSessao` não deve tropeçar nela.
 *
 * O que **substitui** sessão e CSRF, além da assinatura, é o limite por origem
 * (`api.mutacao`). Ele é a única defesa que se aplica a quem não tem
 * credencial nenhuma, e sem ele esta rota aceitaria escrita ilimitada na trilha
 * e um HMAC de 64 KiB por requisição de graça — achado da revisão desta tarefa
 * (seções 8 e 11). O limite é consumido **antes** de ler o corpo.
 *
 * ---------------------------------------------------------------------------
 * Os códigos de resposta, e o que cada um pede ao fornecedor
 * ---------------------------------------------------------------------------
 * Gateway lê o código para decidir se reenvia. Então:
 *
 *   * **200** — tratado, ignorado ou duplicado. Pare de insistir;
 *   * **400** — assinatura válida e corpo ilegível. Insistir não resolve;
 *   * **401** — assinatura ausente, inválida ou fora da janela. Também não
 *     resolve, e a resposta não diz **qual** das três foi: a diferença entre
 *     "formato certo, assinatura errada" e "assinatura certa, instante velho"
 *     é informação útil para quem está tentando forjar evento;
 *   * **413** — corpo acima do teto. Nenhum evento legítimo chega perto;
 *   * **429** — limite de taxa por origem. Reenvie mais devagar;
 *   * **500** — chegou, não pôde ser aplicado, ficou registrado para
 *     reprocessar. **Reenvie**, que é exatamente o que se quer quando dinheiro
 *     confirmado não entrou no banco.
 *
 * O corpo da resposta é mínimo e nunca ecoa o que chegou: eco de entrada em
 * resposta pública é ferramenta de sondagem.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { banco } from '@/lib/db/driver';
import { ipDaRequisicao } from '@/lib/seguranca/requisicao';
import { consumirLimite } from '@/lib/seguranca/limite';
import { alertarFalhaDeCobranca } from '@/lib/financeiro/alertas';
import { receberEventoDoGateway } from '@/lib/financeiro/webhook';

export const dynamic = 'force-dynamic';
/** Node, e não borda: a validação é HMAC de `node:crypto` e escreve no banco. */
export const runtime = 'nodejs';

/**
 * Teto do corpo, em bytes. Evento de gateway é um punhado de campos; 64 KiB é
 * dez vezes o maior que qualquer um dos candidatos manda. O teto existe porque
 * calcular HMAC de um corpo de megabytes é trabalho que um desconhecido não
 * pode pedir de graça.
 */
const TETO_CORPO = 64 * 1024;

/**
 * Cabeçalhos que interessam, em minúsculas.
 *
 * Lista fechada: só o que a porta lê. Repassar o `Headers` inteiro levaria
 * cookie e `authorization` de quem chamou para dentro da regra de negócio, sem
 * nenhuma necessidade.
 */
const CABECALHOS_LIDOS = ['x-flex-assinatura', 'x-flex-timestamp'] as const;

export async function POST(requisicao: NextRequest): Promise<NextResponse> {
  const ip = ipDaRequisicao(requisicao.headers, requisicao.ip ?? null);

  // O limite vem primeiro, antes de ler o corpo e antes de qualquer HMAC: é o
  // trabalho que um desconhecido não deve conseguir pedir de graça.
  const limite = consumirLimite(banco(), { acao: 'api.mutacao', ip });
  if (!limite.ok) {
    return NextResponse.json(
      { situacao: 'MUITAS_REQUISICOES' },
      {
        status: 429,
        headers: {
          'retry-after': String(
            Math.max(1, Math.ceil((limite.liberaEm.getTime() - Date.now()) / 1000)),
          ),
        },
      },
    );
  }

  const declarado = Number.parseInt(requisicao.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declarado) && declarado > TETO_CORPO) {
    return NextResponse.json({ situacao: 'CORPO_GRANDE' }, { status: 413 });
  }

  // Bruto, e sem `json()`: a assinatura é dos bytes que chegaram. Converter e
  // reconverter muda os bytes e invalida a conferência.
  const corpo = await requisicao.text();
  // Bytes, não caracteres: `length` é unidade UTF-16, e um corpo multibyte
  // passaria três vezes o teto medido assim (achado da revisão desta tarefa).
  if (Buffer.byteLength(corpo, 'utf8') > TETO_CORPO) {
    // O `content-length` pode faltar ou mentir; o tamanho real decide.
    return NextResponse.json({ situacao: 'CORPO_GRANDE' }, { status: 413 });
  }

  const cabecalhos: Record<string, string> = {};
  for (const nome of CABECALHOS_LIDOS) {
    const valor = requisicao.headers.get(nome);
    if (valor !== null) cabecalhos[nome] = valor;
  }

  const resultado = receberEventoDoGateway(
    banco(),
    { corpo, cabecalhos },
    {
      origem: {
        area: 'API',
        ip,
        userAgent: requisicao.headers.get('user-agent'),
      },
    },
  );

  if (resultado.ok) {
    // Cobrança recusada avisa o cliente (tarefa 5.8). Aqui e não dentro de
    // `receberEventoDoGateway`, que é síncrona de propósito: o envio é rede, e
    // ele acontece depois de o evento estar gravado. O envio não lança, então
    // um aviso que falhe não transforma um evento aplicado em erro 500 — o
    // gateway reenviaria um evento que já surtiu efeito.
    if (resultado.situacao === 'APLICADO' && resultado.alertaDeFalha) {
      await alertarFalhaDeCobranca(banco(), resultado.alertaDeFalha);
    }
    return NextResponse.json({ situacao: resultado.situacao }, { status: 200 });
  }

  if (resultado.motivo === 'erro_ao_aplicar') {
    return NextResponse.json({ situacao: 'ERRO' }, { status: 500 });
  }
  if (resultado.motivo === 'corpo_ilegivel') {
    return NextResponse.json({ situacao: 'CORPO_ILEGIVEL' }, { status: 400 });
  }
  // Assinatura ausente, inválida, expirada ou segredo não configurado. Uma
  // resposta só para as quatro.
  return NextResponse.json({ situacao: 'NAO_AUTORIZADO' }, { status: 401 });
}

/**
 * Nenhum outro método. Gateway algum faz `GET` aqui, e responder a `GET` daria
 * um endereço para alguém sondar.
 */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ situacao: 'METODO_NAO_PERMITIDO' }, { status: 405 });
}
