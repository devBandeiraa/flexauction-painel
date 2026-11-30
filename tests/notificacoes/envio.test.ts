/**
 * Despacho e histórico de envio das notificações (seção 6.10; tarefa 7.7).
 *
 * O que estes testes protegem:
 *
 *  1. **o opt-out é respeitado no envio**, e não só na tela;
 *  2. **o histórico conta a verdade**: `ENFILEIRADO` antes da chamada,
 *     `ENVIADO` com instante, `FALHOU` com motivo;
 *  3. **idempotência**: despachar duas vezes não manda o aviso duas vezes;
 *  4. **nada lança**: fornecedor que recusa não derruba quem chamou;
 *  5. **canal indisponível e pessoa sem acesso** não geram envio;
 *  6. **o histórico respeita o recorte** da caixa de quem o lê.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  criarPortaEmailDev,
  definirPortaEmail,
  type PortaEmail,
} from '../../lib/integracoes/email/index.ts';
import {
  criarPortaWhatsAppDev,
  definirPortaWhatsApp,
} from '../../lib/integracoes/whatsapp/index.ts';
import { despacharNotificacao } from '../../lib/notificacoes/envio.ts';
import {
  filtroDasNotificacoes,
  minhasNotificacoes,
  notificar,
} from '../../lib/notificacoes/notificacoes.ts';
import { salvarPreferencias, type Escrita } from '../../lib/notificacoes/preferencias.ts';
import { ATOR_SISTEMA, ORIGEM_SISTEMA } from '../../lib/auditoria.ts';
import { cenarioDuasEmpresas, T0, type Cenario } from '../ajuda/cenario.ts';

const ESCRITA: Escrita = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA };
const FILTRO = filtroDasNotificacoes({});

type CaixaDev = ReturnType<typeof criarPortaEmailDev>;

let email: CaixaDev;

beforeEach(() => {
  email = criarPortaEmailDev();
  definirPortaEmail(email);
  // WhatsApp desligado é o estado real do ambiente hoje: sem fornecedor
  // contratado, o canal não existe.
  definirPortaWhatsApp(criarPortaWhatsAppDev({ ativo: false }));
});

afterEach(() => {
  definirPortaEmail(null);
  definirPortaWhatsApp(null);
});

/** Porta que recusa todo envio, para o caminho de falha. */
function portaQueRecusa(motivo: string): PortaEmail {
  return {
    adaptador: 'teste',
    realizaOperacaoReal: false,
    async enviar() {
      throw new Error(motivo);
    },
  };
}

function aviso(c: Cenario, org = c.orgA, userId = 'usr_a') {
  return notificar(
    c.db,
    {
      tipo: 'fatura.vencida',
      organizationId: org,
      destinatarioUserId: userId,
      titulo: 'Fatura 2026-11 vencida',
      corpo: 'A fatura de novembro venceu ontem e segue em aberto.',
      caminho: '/central/cobranca',
    },
    T0,
  );
}

function envios(c: Cenario, notificacaoId: string) {
  return c.db.query<{
    canal: string;
    status: string;
    destino: string;
    motivo_falha: string | null;
    enviado_em: string | null;
    adaptador: string | null;
    etiqueta: string;
  }>(
    `SELECT canal, status, destino, motivo_falha, enviado_em, adaptador, etiqueta
       FROM notificacao_envios WHERE notificacao_id = ? ORDER BY canal`,
    [notificacaoId],
  );
}

describe('envio por e-mail', () => {
  it('manda, registra ENVIADO com instante e guarda a etiqueta do tipo', async () => {
    const c = cenarioDuasEmpresas();
    const { id } = aviso(c);

    const despacho = await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);
    assert.equal(despacho.porCanal.EMAIL, 'enviado');

    const linhas = envios(c, id);
    assert.equal(linhas.length, 1, 'só o canal que foi usado deixa linha');
    assert.equal(linhas[0]?.canal, 'EMAIL');
    assert.equal(linhas[0]?.status, 'ENVIADO');
    assert.equal(linhas[0]?.destino, 'ana@alfa.test');
    assert.equal(linhas[0]?.etiqueta, 'notificacao.fatura.vencida');
    assert.ok(linhas[0]?.enviado_em, 'ENVIADO sem instante não é conferível');
    assert.equal(linhas[0]?.adaptador, 'dev');

    const enviado = email.ultimoPara('ana@alfa.test');
    assert.equal(enviado?.mensagem.assunto, 'Fatura 2026-11 vencida');
    assert.match(enviado?.mensagem.texto ?? '', /\/central\/cobranca/);
  });

  it('o corpo não leva token nem endereço de outra empresa', async () => {
    const c = cenarioDuasEmpresas();
    const { id } = aviso(c);
    await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);

    const texto = email.ultimoPara('ana@alfa.test')?.mensagem.texto ?? '';
    assert.ok(!texto.includes(c.orgB));
    assert.ok(!/token/i.test(texto));
  });
});

describe('opt-out', () => {
  it('canal desligado pela pessoa não gera envio nem linha de histórico', async () => {
    const c = cenarioDuasEmpresas();
    salvarPreferencias(
      c.db,
      c.ctxClienteA,
      [{ tipo: 'pagamento.confirmado', canal: 'EMAIL', ativo: false }],
      ESCRITA,
      T0,
    );
    const { id } = notificar(
      c.db,
      {
        tipo: 'pagamento.confirmado',
        organizationId: c.orgA,
        destinatarioUserId: 'usr_a',
        titulo: 'Pagamento confirmado',
        corpo: 'Recebemos o pagamento da fatura de novembro.',
      },
      T0,
    );

    const despacho = await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);
    assert.equal(despacho.porCanal.EMAIL, 'opt_out');
    assert.equal(envios(c, id).length, 0);
    assert.equal(email.caixaDeSaida().length, 0);
  });

  it('tipo essencial sai mesmo com a preferência tentando desligar', async () => {
    const c = cenarioDuasEmpresas();
    // A gravação é recusada pelo serviço; o despacho confere de novo.
    salvarPreferencias(
      c.db,
      c.ctxClienteA,
      [{ tipo: 'fatura.vencida', canal: 'EMAIL', ativo: false }],
      ESCRITA,
      T0,
    );
    const { id } = aviso(c);

    const despacho = await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);
    assert.equal(despacho.porCanal.EMAIL, 'enviado');
  });

  it('canal desligado no ambiente não vira falha: é indisponibilidade', async () => {
    const c = cenarioDuasEmpresas();
    salvarPreferencias(
      c.db,
      c.ctxClienteA,
      [{ tipo: 'fatura.vencida', canal: 'WHATSAPP', ativo: true }],
      ESCRITA,
      T0,
    );
    const { id } = aviso(c);

    const despacho = await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);
    assert.equal(despacho.porCanal.WHATSAPP, 'canal_indisponivel');
    assert.equal(
      envios(c, id).filter((l) => l.canal === 'WHATSAPP').length,
      0,
      'canal que não existe não deixa tentativa no histórico',
    );
  });
});

describe('WhatsApp com o canal ligado', () => {
  /** Liga o canal e dá telefone e opt-in à pessoa. */
  function comWhatsApp(c: Cenario) {
    const porta = criarPortaWhatsAppDev({ ativo: true });
    definirPortaWhatsApp(porta);
    c.db.run('UPDATE users SET telefone = ? WHERE id = ?', ['5541999990000', 'usr_a']);
    salvarPreferencias(
      c.db,
      c.ctxClienteA,
      [{ tipo: 'fatura.vencida', canal: 'WHATSAPP', ativo: true }],
      ESCRITA,
      T0,
    );
    return porta;
  }

  it('o corpo longo é resumido dentro do limite do parâmetro do modelo', async () => {
    const c = cenarioDuasEmpresas();
    const porta = comWhatsApp(c);
    // O corpo vai a 2.000 caracteres na coluna, e o parâmetro de modelo aceita
    // 200: o resumo é o que mantém o caso normal enviável. Este teste existe
    // porque o limite estava em 300 e **todo** aviso com corpo acima de 200
    // virava uma linha `FALHOU`.
    const { id } = notificar(
      c.db,
      {
        tipo: 'fatura.vencida',
        organizationId: c.orgA,
        destinatarioUserId: 'usr_a',
        titulo: 'Fatura 2026-11 vencida',
        corpo: 'A fatura de novembro venceu. '.repeat(20),
        caminho: '/central/cobranca',
      },
      T0,
    );

    const despacho = await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);
    assert.equal(despacho.porCanal.WHATSAPP, 'enviado');

    const enviada = porta.caixaDeSaida().at(-1);
    assert.equal(enviada?.mensagem.modelo, 'flex_notificacao');
    assert.equal(enviada?.mensagem.parametros.length, 2);
    for (const parametro of enviada?.mensagem.parametros ?? []) {
      assert.ok(parametro.length <= 200, `parâmetro com ${parametro.length} caracteres`);
      assert.ok(!/[\r\n\t]/.test(parametro), 'parâmetro de modelo não aceita quebra de linha');
    }

    const linha = envios(c, id).find((l) => l.canal === 'WHATSAPP');
    assert.equal(linha?.status, 'ENVIADO');
    assert.equal(linha?.destino, '5541999990000');
  });

  it('sem telefone no cadastro, o canal fica sem destino em vez de falhar', async () => {
    const c = cenarioDuasEmpresas();
    comWhatsApp(c);
    c.db.run('UPDATE users SET telefone = NULL WHERE id = ?', ['usr_a']);
    const { id } = aviso(c);

    const despacho = await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);
    assert.equal(despacho.porCanal.WHATSAPP, 'sem_destino');
    assert.equal(envios(c, id).filter((l) => l.canal === 'WHATSAPP').length, 0);
  });
});

describe('o despacho leva o recorte por empresa', () => {
  it('a empresa errada no alvo não despacha nada', async () => {
    const c = cenarioDuasEmpresas();
    const { id } = aviso(c, c.orgA, 'usr_a');

    const despacho = await despacharNotificacao(c.db, { id, organizationId: c.orgB }, T0);
    assert.equal(despacho.porCanal.EMAIL, 'sem_destino');
    assert.equal(email.caixaDeSaida().length, 0, 'nenhum e-mail saiu');
    assert.equal(envios(c, id).length, 0, 'nenhuma linha de histórico');
  });

  it('aviso de cliente não é despachado como aviso interno da Flex', async () => {
    const c = cenarioDuasEmpresas();
    const { id } = aviso(c, c.orgA, 'usr_a');

    const despacho = await despacharNotificacao(c.db, { id, organizationId: null }, T0);
    assert.equal(despacho.porCanal.EMAIL, 'sem_destino');
    assert.equal(email.caixaDeSaida().length, 0);
  });
});

describe('falha e idempotência', () => {
  it('fornecedor que recusa deixa FALHOU com motivo, e nada lança', async () => {
    const c = cenarioDuasEmpresas();
    definirPortaEmail(portaQueRecusa('provedor fora do ar'));
    const { id } = aviso(c);

    const despacho = await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);
    assert.equal(despacho.porCanal.EMAIL, 'falhou');

    const linha = envios(c, id)[0];
    assert.equal(linha?.status, 'FALHOU');
    assert.equal(linha?.motivo_falha, 'provedor fora do ar');
    assert.equal(linha?.enviado_em, null, 'não saiu, então não tem instante de envio');
  });

  it('despachar duas vezes não manda o aviso duas vezes', async () => {
    const c = cenarioDuasEmpresas();
    const { id } = aviso(c);

    const primeiro = await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);
    const segundo = await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);

    assert.equal(primeiro.porCanal.EMAIL, 'enviado');
    assert.equal(segundo.porCanal.EMAIL, 'repetido');
    assert.equal(email.caixaDeSaida().length, 1);
    assert.equal(envios(c, id).length, 1);
  });

  it('a falha também não é repetida automaticamente: a tentativa fica registrada', async () => {
    const c = cenarioDuasEmpresas();
    definirPortaEmail(portaQueRecusa('recusado'));
    const { id } = aviso(c);

    await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);
    const segundo = await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);

    assert.equal(segundo.porCanal.EMAIL, 'repetido');
    assert.equal(envios(c, id).length, 1, 'uma linha, com o motivo da falha');
  });

  it('notificação inexistente não lança', async () => {
    const c = cenarioDuasEmpresas();
    const despacho = await despacharNotificacao(c.db, { id: 'ntf_nao_existe', organizationId: c.orgA }, T0);
    assert.equal(despacho.porCanal.EMAIL, 'sem_destino');
  });
});

describe('quem perdeu o acesso não recebe aviso externo', () => {
  it('usuário bloqueado fica com o aviso só na caixa', async () => {
    const c = cenarioDuasEmpresas();
    c.db.run('UPDATE users SET bloqueado_em = ? WHERE id = ?', [T0.toISOString(), 'usr_a']);
    const { id } = aviso(c);

    const despacho = await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);
    assert.equal(despacho.porCanal.EMAIL, 'sem_destino');
    assert.equal(email.caixaDeSaida().length, 0);
    assert.equal(
      minhasNotificacoes(c.db, c.ctxClienteA, FILTRO).itens.length,
      1,
      'o aviso interno continua lá',
    );
  });

  it('usuário desativado também não recebe', async () => {
    const c = cenarioDuasEmpresas();
    c.db.run('UPDATE users SET ativo = 0 WHERE id = ?', ['usr_a']);
    const { id } = aviso(c);

    assert.equal((await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0)).porCanal.EMAIL, 'sem_destino');
  });
});

describe('o histórico aparece na caixa de quem é dono dele', () => {
  it('a linha da notificação traz o envio, com canal e status', async () => {
    const c = cenarioDuasEmpresas();
    const { id } = aviso(c);
    await despacharNotificacao(c.db, { id, organizationId: c.orgA }, T0);

    const pagina = minhasNotificacoes(c.db, c.ctxClienteA, FILTRO);
    assert.equal(pagina.itens[0]?.envios.length, 1);
    assert.equal(pagina.itens[0]?.envios[0]?.canal, 'EMAIL');
    assert.equal(pagina.itens[0]?.envios[0]?.status, 'ENVIADO');
  });

  it('o histórico de outra empresa não vaza pela caixa', async () => {
    const c = cenarioDuasEmpresas();
    const daBeta = aviso(c, c.orgB, 'usr_b');
    await despacharNotificacao(c.db, { id: daBeta.id, organizationId: c.orgB }, T0);

    const pagina = minhasNotificacoes(c.db, c.ctxClienteA, FILTRO);
    assert.equal(pagina.itens.length, 0);

    // E o envio da Beta continua registrado, na caixa dela.
    const daBetaPagina = minhasNotificacoes(c.db, c.ctxClienteB, FILTRO);
    assert.equal(daBetaPagina.itens[0]?.envios[0]?.destino, 'bia@beta.test');
  });
});
