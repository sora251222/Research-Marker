// 開発用の Supabase に実際に接続し、他人のデータを読み書きできないことを確かめる（npm run test:access）
//
// 【開発用プロジェクト専用】本番には使わない。アプリと同じ権限で動くため、試したデータは消せず、
// 「削除済み」の印を付けて残る（1回あたり数行と、数十バイトのファイル1つ）。
//
// 接続情報は、このPCだけに置く .env.test.local に書く（Git に含めない）：
//   SUPABASE_TEST_URL               プロジェクトの住所（https://….supabase.co）
//   SUPABASE_TEST_PUBLISHABLE_KEY   sb_publishable_ で始まる鍵（secret の鍵は使わない）
//   TEST_USER_A_EMAIL / TEST_USER_A_PASSWORD   テスト用の利用者1人目
//   TEST_USER_B_EMAIL / TEST_USER_B_PASSWORD   テスト用の利用者2人目

import { createHash, randomUUID } from 'node:crypto';

const env = Object.fromEntries(
  ['SUPABASE_TEST_URL', 'SUPABASE_TEST_PUBLISHABLE_KEY', 'TEST_USER_A_EMAIL', 'TEST_USER_A_PASSWORD', 'TEST_USER_B_EMAIL', 'TEST_USER_B_PASSWORD'].map(
    (name) => {
      if (!process.env[name]) stop(`.env.test.local に ${name} がありません。`);
      return [name, process.env[name]];
    }
  )
);
const baseUrl = env.SUPABASE_TEST_URL.replace(/\/+$/, '');
const publicKey = env.SUPABASE_TEST_PUBLISHABLE_KEY;
if (!publicKey.startsWith('sb_publishable_')) {
  stop('SUPABASE_TEST_PUBLISHABLE_KEY には、sb_publishable_ で始まる鍵を入れてください。secret の鍵は制限を素通りするため、使えません。');
}

const TABLES = ['profiles', 'papers', 'source_files', 'pages', 'highlights', 'paper_states'];
let failures = 0;
let count = 0;

function stop(message) {
  console.error(message);
  process.exit(1);
}

function check(name, passed, detail = '') {
  count += 1;
  if (!passed) failures += 1;
  console.log(`${passed ? 'OK' : 'NG'}  ${name}${passed ? '' : `（${detail}）`}`);
}

/** Supabase に問い合わせる。user がなければ、未ログインとして送る */
async function request(user, method, path, body, headers = {}) {
  const isFile = body instanceof Uint8Array;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    signal: AbortSignal.timeout(15000),
    headers: {
      apikey: publicKey,
      ...(user ? { Authorization: `Bearer ${user.token}` } : {}),
      ...(body && !isFile ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined || isFile ? body : JSON.stringify(body),
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  let data = null;
  try {
    data = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    // ファイルの中身など、JSON ではない応答
  }
  return { status: response.status, ok: response.ok, code: data?.code, data, bytes };
}

const select = (user, table, query = '') => request(user, 'GET', `/rest/v1/${table}?select=*${query}`);
const insert = (user, table, row) => request(user, 'POST', `/rest/v1/${table}`, row);
const update = (user, table, query, changes) =>
  request(user, 'PATCH', `/rest/v1/${table}?${query}`, changes, { Prefer: 'return=representation' });
const upload = (user, path, bytes, method = 'POST') =>
  request(user, method, `/storage/v1/object/paper-files/${path}`, bytes, { 'Content-Type': 'application/pdf' });
const download = (user, path) => request(user, 'GET', `/storage/v1/object/authenticated/paper-files/${path}`);

const describe = (result) => `${result.status} ${result.code ?? ''}`;
/** 権限がない（42501）として断られたか。別の理由の失敗を、合格と取り違えないため番号まで見る */
const denied = (result) => !result.ok && result.code === '42501';

async function signIn(email, password) {
  const result = await request(null, 'POST', '/auth/v1/token?grant_type=password', { email, password });
  if (!result.ok) stop(`テスト用の利用者でログインできませんでした（${result.status} ${result.data?.error_code ?? ''}）。`);
  return { id: result.data.user.id, token: result.data.access_token };
}

/** 論文1件分のデータを作る */
function sampleRows(owner) {
  const paper = { id: randomUUID(), owner_id: owner.id, source_kind: 'pdf', display_name: 'アクセス制限のテスト.pdf' };
  const bytes = new TextEncoder().encode(`%PDF-1.4 access test ${paper.id}`);
  const file = {
    id: randomUUID(), owner_id: owner.id, paper_id: paper.id, mime_type: 'application/pdf',
    original_name: 'アクセス制限のテスト.pdf', size_bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
  const page = {
    id: randomUUID(), owner_id: owner.id, paper_id: paper.id, source_file_id: file.id,
    order_index: 0, text_status: 'has-text', width: 595, height: 842,
  };
  const highlight = {
    id: randomUUID(), owner_id: owner.id, paper_id: paper.id, page_id: page.id, color: 'yellow',
    quads: [[[0.1, 0.1], [0.2, 0.1], [0.2, 0.2], [0.1, 0.2]]], text_source: 'pdf-text', quote_text: '原文', memo: 'メモ',
  };
  const state = { paper_id: paper.id, owner_id: owner.id, note: '論文全体のメモ' };
  return { paper, file, page, highlight, state, bytes, path: `${owner.id}/${file.id}` };
}

// ---------- 準備 ----------
const settings = await request(null, 'GET', '/auth/v1/settings');
check('新規登録が無効になっている', settings.data?.disable_signup === true, `disable_signup：${settings.data?.disable_signup}`);

const userA = await signIn(env.TEST_USER_A_EMAIL, env.TEST_USER_A_PASSWORD);
const userB = await signIn(env.TEST_USER_B_EMAIL, env.TEST_USER_B_PASSWORD);
if (userA.id === userB.id) stop('テスト用の利用者には、別々の2人を指定してください。');

// ---------- 本人は使える ----------
const a = sampleRows(userA);
if ((await select(userA, 'profiles')).data?.length === 0) await insert(userA, 'profiles', { id: userA.id });
for (const [table, row] of [['papers', a.paper], ['source_files', a.file], ['pages', a.page], ['highlights', a.highlight], ['paper_states', a.state]]) {
  const result = await insert(userA, table, row);
  check(`本人：${table} に追加できる`, result.ok, describe(result));
}
const uploaded = await upload(userA, a.path, a.bytes);
check('本人：ファイルを保管庫に追加できる', uploaded.ok, describe(uploaded));
for (const table of TABLES) {
  const result = await select(userA, table);
  check(`本人：${table} を読める`, result.ok && result.data.length > 0, describe(result));
}
const own = await download(userA, a.path);
check('本人：保管庫のファイルが、元と同じ中身で読める', own.ok && Buffer.compare(own.bytes, a.bytes) === 0, describe(own));
const memo = await update(userA, 'highlights', `id=eq.${a.highlight.id}`, { memo: '書き換えたメモ' });
check('本人：メモを書き換えられる', memo.ok && memo.data[0]?.memo === '書き換えたメモ', describe(memo));

// ---------- 他人には見えない・触れない ----------
const ownerFilter = (table) => `${table === 'profiles' ? 'id' : 'owner_id'}=eq.${userA.id}`;
const harmlessChange = {
  profiles: { display_name: '他人' }, papers: { title: '他人' }, source_files: { order_index: 9 },
  pages: { order_index: 9 }, highlights: { memo: '他人' }, paper_states: { note: '他人' },
};
for (const table of TABLES) {
  const read = await select(userB, table, `&${ownerFilter(table)}`);
  check(`他人：${table} が見えない`, read.ok && read.data.length === 0, describe(read));
  const write = await update(userB, table, ownerFilter(table), harmlessChange[table]);
  check(`他人：${table} を書き換えられない`, write.ok && write.data.length === 0, describe(write));
}
const b = sampleRows(userB);
const impersonated = await insert(userB, 'papers', { ...b.paper, owner_id: userA.id });
check('他人：本人になりすまして論文を追加できない', denied(impersonated), describe(impersonated));
const linked = await insert(userB, 'source_files', { ...b.file, paper_id: a.paper.id });
check('他人：本人の論文に、自分のファイルをつなげられない', linked.code === '23503', describe(linked));
const linkedState = await insert(userB, 'paper_states', { ...b.state, paper_id: a.paper.id });
check('他人：本人の論文に、自分の読書状態をつなげられない', ['23503', '23505'].includes(linkedState.code), describe(linkedState));
const stolen = await download(userB, a.path);
check('他人：保管庫のファイルを読めない', !stolen.ok && stolen.status < 500, describe(stolen));
const intruded = await upload(userB, `${userA.id}/${randomUUID()}`, b.bytes);
check('他人：本人のフォルダにファイルを置けない', !intruded.ok && intruded.status < 500, describe(intruded));

// ---------- 未ログイン ----------
for (const table of TABLES) {
  const result = await select(null, table);
  check(`未ログイン：${table} を読めない`, denied(result), describe(result));
}
const anonymousFile = await download(null, a.path);
check('未ログイン：保管庫のファイルを読めない', !anonymousFile.ok && anonymousFile.status < 500, describe(anonymousFile));
const publicFile = await request(null, 'GET', `/storage/v1/object/public/paper-files/${a.path}`);
check('未ログイン：公開用の住所からもファイルを読めない', !publicFile.ok && publicFile.status < 500, describe(publicFile));

// ---------- 本人でも、消せない・原本を変えられない ----------
for (const table of TABLES) {
  const result = await request(userA, 'DELETE', `/rest/v1/${table}?${ownerFilter(table)}`);
  check(`本人でも：${table} の行を消せない`, denied(result), describe(result));
}
const quote = await update(userA, 'highlights', `id=eq.${a.highlight.id}`, { quote_text: '改変' });
check('本人でも：マーカーした原文を書き換えられない', denied(quote), describe(quote));
const hash = await update(userA, 'source_files', `id=eq.${a.file.id}`, { sha256: '0'.repeat(64) });
check('本人でも：元ファイルの SHA-256 を書き換えられない', denied(hash), describe(hash));
await upload(userA, a.path, b.bytes, 'PUT');
await request(userA, 'DELETE', `/storage/v1/object/paper-files/${a.path}`);
const kept = await download(userA, a.path);
check('本人でも：保管庫の原本は、上書きも削除もできない', kept.ok && Buffer.compare(kept.bytes, a.bytes) === 0, describe(kept));

// ---------- 重複の防止と、削除済みの印 ----------
const second = sampleRows(userA);
await insert(userA, 'papers', second.paper);
const sameFile = await insert(userA, 'source_files', { ...second.file, sha256: a.file.sha256 });
check('同じファイルを二重に登録できない', sameFile.code === '23505', describe(sameFile));
const deletedAt = new Date().toISOString();
for (const id of [a.paper.id, second.paper.id]) {
  const result = await update(userA, 'papers', `id=eq.${id}`, { deleted_at: deletedAt });
  check('論文に「削除済み」の印を付けられる', result.ok && Boolean(result.data[0]?.deleted_at), describe(result));
}
const fileRow = await select(userA, 'source_files', `&id=eq.${a.file.id}`);
check('論文を削除すると、元ファイルにも印が付く（行は残る）', Boolean(fileRow.data?.[0]?.deleted_at), describe(fileRow));

console.log(`\n${failures === 0 ? '合格' : '失敗'}：OK ${count - failures}件、NG ${failures}件`);
process.exitCode = failures === 0 ? 0 : 1;
