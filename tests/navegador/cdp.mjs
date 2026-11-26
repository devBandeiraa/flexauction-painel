/**
 * Driver mínimo de Chrome DevTools Protocol para a verificação no navegador.
 *
 * Usa o Chromium que já existe na máquina (`CHROMIUM_BIN`) e o WebSocket
 * embutido do Node 24: nenhuma dependência nova entra no projeto (D-213).
 *
 * Veio de `var/cdp.mjs`, que é pasta de dados local e **não versionada** — os
 * verificadores que viviam lá morriam com a iteração que os escreveu. A partir
 * da tarefa 3.11b o driver e os fluxos ficam aqui, no repositório, para que a
 * tarefa seguinte que tocar uma tela rode o fluxo dela de novo em vez de
 * reescrevê-lo.
 *
 * O que ele entrega, e é o que a verificação de tela precisa: tamanho de
 * viewport (desktop, celular e 320 px), cookie de sessão, navegação, avaliação
 * no documento, captura em arquivo, e as duas listas que fazem a verificação
 * falhar — `console` e `falhas`.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROMIUM = process.env.CHROMIUM_BIN;

export async function abrirNavegador(porta = 9333) {
  const perfil = mkdtempSync(join(tmpdir(), 'flex-cdp-'));
  const proc = spawn(
    CHROMIUM,
    [
      '--headless=new',
      `--remote-debugging-port=${porta}`,
      `--user-data-dir=${perfil}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
    ],
    { stdio: 'ignore' },
  );
  let alvo = null;
  for (let i = 0; i < 60 && !alvo; i += 1) {
    await new Promise((r) => setTimeout(r, 300));
    try {
      const versao = await fetch(`http://127.0.0.1:${porta}/json/version`).then((r) => r.json());
      alvo = versao.webSocketDebuggerUrl;
    } catch {}
  }
  if (!alvo) throw new Error('Chromium não subiu na porta de depuração');
  return { proc, porta, alvo };
}

export async function novaAba(nav) {
  const alvo = await fetch(`http://127.0.0.1:${nav.porta}/json/new?about:blank`, {
    method: 'PUT',
  }).then((r) => r.json());
  const ws = new WebSocket(alvo.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });

  let proximo = 1;
  const pendentes = new Map();
  const console_ = [];
  const falhas = [];

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pendentes.has(msg.id)) {
      const { resolve, reject } = pendentes.get(msg.id);
      pendentes.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.consoleAPICalled') {
      console_.push({
        tipo: msg.params.type,
        texto: msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '),
      });
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      falhas.push(msg.params.exceptionDetails.text ?? 'exceção');
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      falhas.push(msg.params.entry.text);
    }
  };

  const enviar = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = proximo++;
      pendentes.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await enviar('Runtime.enable');
  await enviar('Log.enable');
  await enviar('Page.enable');
  await enviar('Network.enable');

  const aba = {
    enviar,
    console: console_,
    falhas,
    async tamanho(width, height, mobile = false) {
      await enviar('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile,
      });
    },
    async cookie(nome, valor, caminho = '/') {
      await enviar('Network.setCookie', {
        name: nome,
        value: valor,
        domain: 'localhost',
        path: caminho,
        httpOnly: true,
        secure: false,
      });
    },
    async ir(url, esperaMs = 1200) {
      await enviar('Page.navigate', { url });
      await new Promise((r) => setTimeout(r, esperaMs));
    },
    async avaliar(expressao) {
      const r = await enviar('Runtime.evaluate', {
        expression: expressao,
        returnByValue: true,
        awaitPromise: true,
      });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
      return r.result.value;
    },
    async capturar(caminho, completa = true) {
      mkdirSync(dirname(caminho), { recursive: true });
      const r = await enviar('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: completa,
      });
      writeFileSync(caminho, Buffer.from(r.data, 'base64'));
      return caminho;
    },
    fechar: () => ws.close(),
  };
  return aba;
}
