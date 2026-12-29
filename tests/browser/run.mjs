// ブラウザでの動作確認をまとめて実行する（npm run test:browser）
//
//   npm run test:browser              … 起動・取り込み・マーカー・参考文献・OCR
//   npm run test:browser -- metadata  … 書誌情報の自動取得（外部のAPIに実際に問い合わせるので、必要なときだけ）
//
// 専用の番号（5199）と一時的なプロフィールで Edge を動かすため、普段のブラウザに保存した論文には影響しない。
// 素材は tests/private/ にある（Git に含めない）ため、このPCでだけ実行できる。

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PORT = 5199;
const TIMEOUT_MS = 60000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const names = process.argv.length > 2 ? process.argv.slice(2) : ['startup', 'import', 'marker', 'citation', 'ocr'];
const browser = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((file) => existsSync(file));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 成功するまで繰り返す（起動待ち用） */
async function retry(action, message) {
  for (let i = 0; i < 80; i += 1) {
    try {
      const value = await action();
      if (value) return value;
    } catch {
      // まだ起動していないだけなので、少し待ってやり直す
    }
    await wait(250);
  }
  throw new Error(message);
}

/** 確認ページを1つ開き、終わるまで待って結果の文字を返す */
async function runPage(name, index) {
  const profile = mkdtempSync(path.join(tmpdir(), 'research-marker-check-'));
  const debugPort = 9400 + index;
  const url = `http://localhost:${PORT}/tests/browser/${name}.html`;
  const child = spawn(browser, [
    '--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--window-size=1900,1200',
    '--disable-extensions', '--disable-sync', // 拡張機能の案内ページなどが前に出て、確認が止まるのを防ぐ
    url,
  ], { stdio: 'ignore' });
  const exited = new Promise((resolve) => child.once('exit', resolve));

  try {
    const target = await retry(async () => {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
      return list.find((item) => item.type === 'page' && item.url === url);
    }, 'ブラウザを起動できませんでした');

    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let lastId = 0;
    const waiting = new Map();
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      waiting.get(message.id)?.(message.result);
      waiting.delete(message.id);
    };
    const send = (method, params = {}) => new Promise((resolve) => {
      lastId += 1;
      waiting.set(lastId, resolve);
      setTimeout(resolve, 5000); // 応答がなくても、止まったままにしない
      socket.send(JSON.stringify({ id: lastId, method, params }));
    });
    // 確認ページが裏に回ると、ブラウザが描画を止めて正しく確認できない。常に前面にあるものとして扱わせる
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    // 外部のAPIに問い合わせるのは metadata のときだけ（不要な問い合わせをしない。結果も安定する）
    if (name !== 'metadata') {
      await send('Network.enable');
      await send('Network.setBlockedURLs', { urls: [`http://localhost:${PORT}/api/*`] });
    }

    let text = '';
    const start = Date.now();
    while (Date.now() - start < TIMEOUT_MS && !/DONE\s*$/.test(text)) {
      await wait(300);
      await send('Page.bringToFront');
      const answer = await send('Runtime.evaluate', {
        expression: "document.getElementById('results')?.textContent ?? ''",
      });
      text = answer?.result?.value ?? '';
    }
    send('Browser.close');
    await Promise.race([exited, wait(5000)]);
    return text;
  } finally {
    child.kill();
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // 一時フォルダが使用中で消せなくても、確認結果には影響しない
    }
  }
}

if (!browser) throw new Error('Edge または Chrome が見つかりません');
if (!existsSync(path.join(root, 'tests/private'))) throw new Error('テスト用の素材（tests/private/）がありません');
for (const name of names) {
  if (!existsSync(path.join(root, 'tests/browser', `${name}.html`))) throw new Error(`確認ページがありません: ${name}`);
}

const server = spawn(process.execPath,
  [path.join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort'],
  { cwd: root, stdio: 'ignore' });
let failed = false;
try {
  await retry(async () => {
    if (server.exitCode !== null) return false;
    return (await fetch(`http://localhost:${PORT}/`)).ok;
  }, '確認用サーバーを起動できませんでした');

  const results = await Promise.allSettled(names.map(runPage));
  results.forEach((result, index) => {
    const text = result.value ?? '';
    const lines = text.split('\n');
    const passed = lines.filter((line) => line.startsWith('OK')).length;
    const problems = lines.filter((line) => /^(NG|EXCEPTION)/.test(line)); // 途中で例外が起きて残りが実行されなかった場合も失敗にする
    const finished = /DONE\s*$/.test(text);
    const ok = finished && passed > 0 && problems.length === 0;
    if (!ok) failed = true;
    console.log(`${ok ? '合格' : '失敗'}  ${names[index]}：OK ${passed}件、NG ${problems.length}件${finished ? '' : '（最後まで終わらず）'}`);
    problems.forEach((line) => console.log(`      ${line}`));
    if (result.reason) console.log(`      ${result.reason.message}`);
    else if (!finished) console.log(`      ${lines.slice(-4).join(' / ')}`);
  });
} finally {
  server.kill();
}
process.exit(failed ? 1 : 0);
