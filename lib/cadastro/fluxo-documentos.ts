/**
 * Fluxo do passo de documentos (seção 4.4) do lado do servidor.
 *
 * É a borda entre o formulário e `enviarDocumento`: lê a parte de arquivo do
 * `FormData`, confere o porteiro de mutação e devolve o estado que a tela
 * desenha. Nenhuma regra de documento mora aqui — formato, tamanho, assinatura
 * do conteúdo, varredura e versionamento são do serviço.
 *
 * Duas conferências acontecem **antes** de ler o arquivo para a memória:
 *
 *  * parte de arquivo ausente ou vazia. Formulário enviado sem escolher nada é
 *    o erro mais comum, e ele não precisa de leitura nenhuma para ser dito;
 *  * tamanho declarado acima do teto global. `File.size` já vem do navegador,
 *    então recusar aqui evita carregar 300 MB na memória do servidor para
 *    descobrir, no fim, que passou do limite. O teto por tipo continua sendo do
 *    serviço, que é quem conhece o catálogo.
 *
 * A chave do tipo (`CARTAO_CNPJ`) é o que vem do formulário — nunca um id de
 * linha. Id de catálogo no corpo da requisição é o caminho mais curto para
 * gravar documento com tipo que a tela não mostrou.
 */
import { banco } from '../db/driver.ts';
import { config } from '../config/ambiente.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { enviarDocumento, mensagemRecusaEnvio } from '../documentos/upload.ts';
import { nomeExibivel } from '../documentos/arquivo.ts';
import { tamanhoLegivel } from '../dominio/formato.ts';
import { marcarEnvioComoResposta } from './complementacao.ts';
import { cadastroMaisRecente } from './dados-empresa.ts';
import type { EstadoDocumentos } from './estados.ts';

export type { EstadoDocumentos } from './estados.ts';

/** Nome das partes do formulário. Uma constante, lida pela tela e pelo teste. */
export const CAMPOS_DOCUMENTO = {
  tipo: 'chaveTipo',
  titulo: 'titulo',
  documento: 'documentoId',
  arquivo: 'arquivo',
} as const;

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/** Parte de arquivo do formulário, ou `null` quando não veio arquivo nenhum. */
function arquivoDoFormulario(dados: FormData): File | null {
  const valor = dados.get(CAMPOS_DOCUMENTO.arquivo);
  // `instanceof File` e não "tem `arrayBuffer`": campo de texto com o mesmo
  // nome não passa por aqui disfarçado de arquivo.
  if (!(valor instanceof File)) return null;
  if (valor.size === 0 && valor.name === '') return null;
  return valor;
}

export async function processarDocumento(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoDocumentos> {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();
  const chaveTipo = texto(dados, CAMPOS_DOCUMENTO.tipo);
  const titulo = texto(dados, CAMPOS_DOCUMENTO.titulo);
  // Qual dossiê a versão substitui, quando a tela o nomeia. O serviço confere
  // o id contra a organização e o tipo: aqui ele só atravessa.
  const documentoId = texto(dados, CAMPOS_DOCUMENTO.documento);
  const base = { chaveTipo, titulo, tentativa };

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) {
    return {
      ...base,
      erro: 'Sua sessão expirou. Entre de novo e escolha o arquivo outra vez.',
    };
  }

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'CENTRAL',
      acao: 'api.mutacao',
      identidade: leitura.ctx.userId,
      sessaoId: leitura.sessao.id,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) return { ...base, erro: mensagemRecusa(protecao) };

  const arquivo = arquivoDoFormulario(dados);
  if (!arquivo) {
    return { ...base, erro: 'Escolha um arquivo para enviar.' };
  }
  if (arquivo.size === 0) {
    return { ...base, erro: mensagemRecusaEnvio('vazio') };
  }
  if (arquivo.size > config.documentoTamanhoMaximoBytes) {
    return {
      ...base,
      erro: `O arquivo tem ${tamanhoLegivel(arquivo.size)} e o limite é ${tamanhoLegivel(
        config.documentoTamanhoMaximoBytes,
      )}.`,
    };
  }

  const contexto = {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
  };

  const resultado = await enviarDocumento(
    db,
    leitura.ctx,
    {
      chaveTipo,
      titulo,
      documentoId,
      arquivo: {
        nomeOriginal: arquivo.name,
        tipoMime: arquivo.type,
        conteudo: new Uint8Array(await arquivo.arrayBuffer()),
      },
    },
    contexto,
  );

  if (!resultado.ok) {
    const mensagem = mensagemRecusaEnvio(resultado.motivo, resultado.detalhe);
    // Erro de nome volta no campo de nome, não na faixa geral: é lá que a
    // correção acontece.
    if (resultado.motivo === 'titulo_obrigatorio' || resultado.motivo === 'titulo_nao_aceito') {
      return { ...base, erroTitulo: mensagem };
    }
    return { ...base, erro: mensagem };
  }

  // Versão nova de documento que a equipe recusou responde ao pedido que a
  // recusa abriu: a bola passa a ser da Flex. Sem isto, a Central continuaria
  // pedindo o arquivo que acabou de ser anexado.
  const cadastro = cadastroMaisRecente(db, leitura.ctx);
  if (cadastro) {
    marcarEnvioComoResposta(
      db,
      leitura.ctx,
      { leadId: cadastro.id, chaveTipo, mensagem: `Documento reenviado: ${nomeExibivel(arquivo.name)}` },
      contexto,
    );
  }

  return {
    ...base,
    // Nome em branco depois do envio: o campo de nome do próximo documento
    // começa vazio, em vez de repetir o anterior.
    titulo: '',
    enviado: { nome: nomeExibivel(arquivo.name), numero: resultado.numero },
  };
}
