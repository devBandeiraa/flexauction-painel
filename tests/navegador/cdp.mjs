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
 *
 * **Todo comando tem tempo-limite** (D-265). No portão da fase 3 a primeira
 * chamada depois de `novaAba` não respondeu, e como `enviar` esperava para
 * sempre os quatro fluxos ficaram pendurados sem falhar nem capturar: dez
 * minutos de nada, e o diagnóstico custou três execuções. Agora cada comando
 * falha com o nome do método na mensagem, e o WebSocket fechado derruba o que
 * estiver pendente.
 *
 * E a causa do travamento, medida com o tempo-limite na mão (D-266): o
 * Chromium **engole o primeiro comando do domínio `Network`** quando o serviço
 * de rede ainda não está pronto — em cerca de uma execução em três, sem
 * resposta nem erro. O comando seguinte responde normalmente, e
 * `Runtime.evaluate` nunca falhou. Daí o desenho: `tentar` repete comandos
 * idempotentes, e o aquecimento da aba (navegação a `about:blank`, uma
 * avaliação e uma leitura de cookies) gasta essa primeira perda antes de o
 * fluxo começar. O travamento era só isso, e nenhuma tela tinha defeito.
 *
 * Duas armadilhas que custaram diagnóstico e ficam escritas aqui:
 *  - **um fluxo por vez.** Cada script apaga e recria a própria massa, e dois
 *    rodando juntos derrubam a massa um do outro — a tela abre no "não abre";
 *  - **servidor de pé desde antes das mudanças** serve `.next` velho e enche o
 *    console de 404, que o fluxo então acusa como erro de tela. Reinicie o
 *    `npm run dev` antes de verificar.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROMIUM = process.env.CHROMIUM_BIN;

/**
 * Tempo-limite de cada comando do CDP, em milissegundos. Generoso de propósito:
 * ele não existe para medir desempenho, e sim para transformar um travamento em
 * falha legível. `CDP_TIMEOUT_MS` ajusta em máquina lenta.
 */
const TEMPO_LIMITE_MS = Number(process.env.CDP_TIMEOUT_MS ?? 20000);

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
  // O fluxo mata o Chromium no fim, mas o fim só chega no caminho feliz: quando
  // a verificação falha, o processo sai pela exceção e o navegador fica órfão,
  // escutando a porta de depuração que a próxima execução vai querer. Daí a
  // garantia na saída do Node.
  process.once('exit', () => {
    try {
      proc.kill();
    } catch {}
  });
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

  // Um comando pendente só se resolve pela resposta do navegador. Se o
  // WebSocket cair antes dela, quem esperava fica esperando para sempre: daí a
  // derrubada explícita dos pendentes.
  let encerrado = null;
  const derrubarPendentes = (motivo) => {
    encerrado = motivo;
    for (const [id, pendente] of [...pendentes]) {
      pendentes.delete(id);
      pendente.reject(new Error(`CDP: ${motivo}`));
    }
  };
  ws.onclose = () => derrubarPendentes('o WebSocket fechou');
  ws.onerror = () => derrubarPendentes('o WebSocket falhou');

  const enviar = (method, params = {}, tempoLimiteMs = TEMPO_LIMITE_MS) =>
    new Promise((resolve, reject) => {
      if (encerrado) {
        reject(new Error(`CDP ${method}: ${encerrado}`));
        return;
      }
      const id = proximo++;
      const temporizador = setTimeout(() => {
        pendentes.delete(id);
        reject(new Error(`CDP ${method} não respondeu em ${tempoLimiteMs} ms`));
      }, tempoLimiteMs);
      pendentes.set(id, {
        resolve: (r) => {
          clearTimeout(temporizador);
          resolve(r);
        },
        reject: (erro) => {
          clearTimeout(temporizador);
          reject(erro);
        },
      });
      ws.send(JSON.stringify({ id, method, params }));
    });

  /**
   * `enviar` com re-tentativa, para comandos **idempotentes** — repetir
   * `Network.setCookie` ou `Emulation.setDeviceMetricsOverride` escreve o mesmo
   * estado de novo, e é exatamente o que salva a execução quando o Chromium
   * engole o primeiro comando de rede.
   */
  const tentar = async (method, params = {}, tentativas = 4, porTentativaMs = 5000) => {
    let ultima = null;
    for (let i = 0; i < tentativas; i += 1) {
      try {
        return await enviar(method, params, porTentativaMs);
      } catch (erro) {
        if (encerrado) throw erro;
        ultima = erro;
      }
    }
    throw new Error(`CDP ${method} não respondeu em ${tentativas} tentativas: ${ultima?.message}`);
  };

  await tentar('Runtime.enable');
  await tentar('Log.enable');
  await tentar('Page.enable');
  await tentar('Network.enable');

  // Aquecimento. Três comandos idempotentes, na ordem em que o estado fica
  // pronto: a aba ganha um alvo navegável, o renderer responde, e a primeira
  // perda do domínio `Network` acontece aqui, e não no meio do fluxo.
  await tentar('Page.navigate', { url: 'about:blank' });
  await tentar('Runtime.evaluate', { expression: '1', returnByValue: true });
  await tentar('Network.getAllCookies');

  const aba = {
    enviar,
    tentar,
    console: console_,
    falhas,
    async tamanho(width, height, mobile = false) {
      await tentar('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile,
      });
    },
    async cookie(nome, valor, caminho = '/') {
      await tentar('Network.setCookie', {
        name: nome,
        value: valor,
        domain: 'localhost',
        path: caminho,
        httpOnly: true,
        secure: false,
      });
    },
    async ir(url, esperaMs = 1200) {
      await tentar('Page.navigate', { url });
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
    /**
     * Uma tecla pelo caminho real do navegador (`Input.dispatchKeyEvent`), e
     * não um `KeyboardEvent` sintético por `Runtime.evaluate`: o evento
     * fabricado não é confiável e handlers que dependem do foco corrente se
     * comportam diferente. Hoje só o que as medições usam: teclas nomeadas.
     */
    async tecla(nome) {
      const codigos = { Escape: 27, Enter: 13, Tab: 9 };
      const codigo = codigos[nome];
      if (codigo === undefined) throw new Error(`tecla não mapeada: ${nome}`);
      for (const type of ['keyDown', 'keyUp']) {
        await tentar('Input.dispatchKeyEvent', {
          type,
          key: nome,
          code: nome,
          windowsVirtualKeyCode: codigo,
          nativeVirtualKeyCode: codigo,
        });
      }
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
    fechar: () => {
      derrubarPendentes('a aba foi fechada');
      ws.close();
    },
  };
  return aba;
}
