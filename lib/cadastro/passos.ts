/**
 * Os quatro passos do cadastro público e em qual deles a pessoa está.
 *
 * O estado de cada passo é **derivado do dado**, não guardado em paralelo: o
 * passo da empresa está concluído quando o lead tem os campos obrigatórios da
 * seção 4.3, e não quando alguém marcou uma caixa "empresa: ok". Duas fontes
 * para o mesmo fato divergem no primeiro defeito.
 *
 * Passo que ainda não existe na aplicação entra aqui como `rota: null`: a tela
 * mostra o nome sem link. É o que mantém a trilha honesta enquanto as tarefas
 * 2.11, 2.13 e 2.14 não chegam.
 */
import type { Passo } from '../../components/cadastro/PassosCadastro.tsx';
import { empresaCompleta, type LeadDoCadastro } from './dados-empresa.ts';

export const ROTA_EMPRESA = '/central/cadastro/empresa';

export type ChavePasso = 'empresa' | 'documentos' | 'questionario' | 'envio';

export const PASSOS: readonly { chave: ChavePasso; rotulo: string; rota: string | null }[] = [
  { chave: 'empresa', rotulo: 'Dados da empresa', rota: ROTA_EMPRESA },
  { chave: 'documentos', rotulo: 'Documentos', rota: null },
  { chave: 'questionario', rotulo: 'Questionário', rota: null },
  { chave: 'envio', rotulo: 'Revisão e envio', rota: null },
];

export type Conclusoes = Partial<Record<ChavePasso, boolean>>;

/** Quais passos já estão completos, lidos do próprio cadastro. */
export function conclusoesDoLead(lead: LeadDoCadastro | null): Conclusoes {
  return {
    empresa: empresaCompleta(lead),
    // Documentos, questionário e envio ganham sua regra junto com a tela que
    // os implementa. Até lá, dizer "concluído" seria falso.
    documentos: false,
    questionario: false,
    envio: lead !== null && lead.status !== 'RASCUNHO',
  };
}

/** Trilha de passos para a tela, com o passo atual marcado. */
export function trilha(atual: ChavePasso, conclusoes: Conclusoes): Passo[] {
  return PASSOS.map((passo) => ({
    chave: passo.chave,
    rotulo: passo.rotulo,
    estado:
      passo.chave === atual ? 'atual' : conclusoes[passo.chave] ? 'concluido' : 'futuro',
    ...(passo.rota ? { rota: passo.rota } : {}),
  }));
}

/** Primeiro passo não concluído: é onde `/central/cadastro` deposita a pessoa. */
export function passoAtual(conclusoes: Conclusoes): ChavePasso {
  for (const passo of PASSOS) {
    if (!conclusoes[passo.chave] && passo.rota) return passo.chave;
  }
  return 'empresa';
}
