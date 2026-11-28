/**
 * Rota que entrega o documento do contrato, em módulo próprio.
 *
 * Mora separada de `entrega-contrato.ts` pelo mesmo motivo que
 * `ROTA_DOCUMENTOS_CENTRAL` mora em `lib/documentos/acesso.ts`: o componente da
 * ficha é `'use client'` e precisa do endereço, e importar o módulo de entrega
 * arrastaria `node:crypto`, o repositório e a porta de armazenamento para
 * dentro do pacote do navegador (D-111).
 */
export const ROTA_ARQUIVO_CONTRATO = '/central/contrato-arquivo';
