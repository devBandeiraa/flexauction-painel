/**
 * Limites de texto dos campos da empresa.
 *
 * Módulo **sem nenhum import**, pelo mesmo motivo de `estados.ts` e de
 * `estados-cliente.ts`: o componente de formulário é `'use client'` e precisa
 * dos mesmos números que o servidor cobra. Enquanto estes valores moravam em
 * `dados-empresa.ts`, importá-los de um componente arrastava `dominio/id.ts` e
 * `node:crypto` para o pacote do navegador, e o build quebrava com
 * `UnhandledSchemeError` — o defeito D-111, de novo, em outro caminho.
 *
 * `dados-empresa.ts` passou a ler daqui e a reexportar: o número continua um
 * só, e quem já importava de lá não mudou.
 */
export const LIMITE_EMPRESA = {
  razaoSocial: 200,
  nomeFantasia: 200,
  inscricao: 30,
  logradouro: 160,
  numero: 20,
  complemento: 80,
  bairro: 80,
  cidade: 80,
  site: 200,
  email: 254,
  nome: 120,
  cargo: 80,
  poderes: 600,
} as const;
