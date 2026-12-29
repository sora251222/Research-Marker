// 「Evernoteに貼る」画面（論文の見出しの横のボタンから開く）
//   1. 内容の確認：貼り付ける文章をそのまま見せる
//   2. 貼り付け　：コピーして、指定したノートを開く。Ctrl + V は利用者が行う
//   3. 完了　　　：「貼り付けた」と答えたものだけを貼り付け済みにする（押し間違えたら取り消せる）
// 貼り付けられたかはアプリから分からないため、必ず利用者に答えてもらう。
// 2回目からは、まだ貼り付けていないマーカーだけを対象にする（二重の転記を防ぐ）。

import { onViewerEvent, getReferences } from './viewer.js';
import { flushMemo, onMarkersChanged } from './markerPanel.js';
import { getCitationSettings } from './bibliographyPanel.js';
import { getPaperBundle } from '../storage/paperRepository.js';
import { listHighlights, markEvernoteExported, restoreEvernoteExported } from '../storage/highlightRepository.js';
import { compareHighlights } from '../highlights/geometry.js';
import { displayQuote } from '../highlights/quote.js';
import { findReferences } from '../citation/references.js';
import { formatVancouver } from '../citation/vancouver.js';
import { buildEvernoteContent, readNoteLink } from '../evernote/format.js';
import { readPreference, writePreference } from '../utils/preferences.js';

const LINK_PREFERENCE = 'evernoteNoteLink';

let elements;
let paperId = null; // 開いている論文
let loadToken = 0; // 読み込みのたびに増やし、古い結果を捨てるための番号
let isBusy = false; // コピーや記録の途中（二重に押せないようにする）
let undoRecord = null; // 「取り消す」で元に戻すための、記録する前の状態
// 「貼り付けた」の答えを待っているコピー（論文ID → { highlightIds, copiedAt }）
const waitingForAnswer = new Map();

export function initEvernotePanel() {
  const byId = (id) => document.getElementById(id);
  elements = {
    openButton: byId('evernote-button'),
    badge: byId('evernote-badge'),
    dialog: byId('evernote-dialog'),
    close: byId('evernote-close'),
    stepList: byId('evernote-steps'),
    steps: { copy: byId('evernote-step-copy'), paste: byId('evernote-step-paste'), done: byId('evernote-step-done') },
    target: byId('evernote-target'),
    linkEdit: byId('evernote-link-edit'),
    linkForm: byId('evernote-link-form'),
    linkInput: byId('evernote-link'),
    linkStatus: byId('evernote-link-status'),
    range: byId('evernote-range'),
    rangeNew: byId('evernote-range-new'),
    rangeAll: byId('evernote-range-all'),
    rangeNewLabel: byId('evernote-range-new-label'),
    rangeAllLabel: byId('evernote-range-all-label'),
    note: byId('evernote-note'),
    preview: byId('evernote-preview'),
    copy: byId('evernote-copy'),
    pasteTitle: byId('evernote-paste-title'),
    pasteGuide: byId('evernote-paste-guide'),
    manual: byId('evernote-manual'),
    openNote: byId('evernote-open'),
    yes: byId('evernote-yes'),
    again: byId('evernote-again'),
    undo: byId('evernote-undo'),
    finish: byId('evernote-finish'),
    status: byId('evernote-status'),
  };

  onViewerEvent('paperOpened', (bundle) => changePaper(bundle.paper.id));
  onViewerEvent('paperClosed', () => changePaper(null));
  onMarkersChanged(refreshBadge);
  // 文献のページを読み終えたら、確認中の内容に引用文献を加える
  onViewerEvent('textUpdated', () => {
    if (elements.dialog.open && !elements.steps.copy.hidden && !isBusy) renderPreview();
  });

  elements.openButton.addEventListener('click', openDialog);
  elements.close.addEventListener('click', () => elements.dialog.close());
  elements.finish.addEventListener('click', () => elements.dialog.close());
  elements.range.addEventListener('change', renderPreview);
  elements.copy.addEventListener('click', copyForEvernote);
  elements.yes.addEventListener('click', recordAsPasted);
  elements.again.addEventListener('click', () => {
    waitingForAnswer.delete(paperId);
    showCopyStep();
  });
  elements.undo.addEventListener('click', undoPasted);
  elements.linkEdit.addEventListener('click', () => {
    elements.linkForm.hidden = !elements.linkForm.hidden;
    if (!elements.linkForm.hidden) elements.linkInput.focus();
  });
  elements.linkForm.addEventListener('submit', (event) => {
    event.preventDefault(); // ページの再読み込みを防ぐ
    saveNoteLink();
  });

  renderTarget();
  refreshBadge();
}

function changePaper(id) {
  paperId = id;
  undoRecord = null;
  if (elements.dialog.open) elements.dialog.close();
  refreshBadge();
}

/** 保存されている最新の論文とマーカーを読み、貼り付けの状況ごとに分ける */
async function loadExportState(id) {
  const [bundle, highlights] = await Promise.all([getPaperBundle(id), listHighlights(id)]);
  if (!bundle) throw new Error('この論文は見つかりません');
  highlights.sort(compareHighlights);
  return {
    ...bundle,
    highlights,
    unsent: highlights.filter((highlight) => !highlight.evernoteExportedAt),
    changed: highlights.filter(
      (highlight) => highlight.evernoteExportedAt && highlight.updatedAt > highlight.evernoteExportedAt
    ),
    isFirst: !bundle.paper.evernoteExportedAt,
  };
}

/** 見出しの横のボタンに、まだ貼り付けていないマーカーの件数を出す */
async function refreshBadge() {
  loadToken += 1;
  const token = loadToken;
  elements.openButton.hidden = !paperId;
  if (!paperId) return;
  let count = 0;
  try {
    count = (await loadExportState(paperId)).unsent.length;
  } catch {
    // 件数が出ないだけにとどめる。理由は、ボタンを押したときに表示する
  }
  if (token !== loadToken) return; // 読み込み中に別の論文に移った
  elements.badge.hidden = count === 0;
  elements.badge.textContent = String(count);
  elements.openButton.setAttribute('aria-label', count > 0 ? `Evernoteに貼る（新しいマーカー${count}件）` : 'Evernoteに貼る');
}

// ---------- 画面の段階 ----------

async function openDialog() {
  if (!paperId || isBusy) return;
  elements.rangeNew.checked = true;
  elements.linkForm.hidden = true;
  setLinkStatus('');
  renderTarget();
  elements.dialog.showModal();
  // コピーしたあとに画面を閉じていたら、貼り付けの続きから始める
  if (waitingForAnswer.has(paperId)) {
    showStep('paste');
  } else {
    await showCopyStep();
  }
}

function showStep(name) {
  setStatus('');
  for (const [key, step] of Object.entries(elements.steps)) step.hidden = key !== name;
  for (const item of elements.stepList.children) {
    if (item.dataset.step === name) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  }
}

/** 1. 内容の確認。入力中のメモを先に保存し、保存できた内容だけを見せる */
async function showCopyStep() {
  showStep('copy');
  elements.copy.disabled = true;
  elements.preview.hidden = true;
  if (!(await flushMemo())) {
    setStatus('エラー：入力中のメモを保存できませんでした。この画面を閉じて、メモ欄の表示を確かめてください。', true);
    return;
  }
  await renderPreview();
  if (!elements.copy.disabled) elements.copy.focus(); // 次に押すボタンを選んでおく
}

/** 選んでいる範囲の、貼り付ける文章を作る。貼り付けるものがなければ content は null */
async function prepareContent(id) {
  const state = await loadExportState(id);
  const includeAll = elements.rangeAll.checked;
  const targets = includeAll ? state.highlights : state.unsent;
  const copiedAt = new Date().toISOString();
  const hasContent = includeAll || state.isFirst || targets.length > 0;
  const content = hasContent
    ? buildEvernoteContent({
        paper: state.paper,
        pages: state.pages,
        highlights: targets,
        citation: formatVancouver(state.paper, getCitationSettings()),
        references: getReferences(),
        isAppend: !state.isFirst && !includeAll,
        now: copiedAt,
      })
    : null;
  return { state, targets, copiedAt, content };
}

async function renderPreview() {
  const id = paperId;
  try {
    const { state, targets, content } = await prepareContent(id);
    if (id !== paperId) return;
    const { highlights, unsent, changed } = state;
    elements.rangeNewLabel.textContent = `新しいマーカーだけ（${unsent.length}件）`;
    elements.rangeAllLabel.textContent = `全部（${highlights.length}件）`;
    elements.range.hidden = state.isFirst; // 初めてなら全部が新しいので、選ぶ必要がない

    const notes = [];
    if (state.isFirst && highlights.length === 0) notes.push('マーカーがまだないため、書誌情報だけを貼り付けます。');
    if (!content) notes.push('新しいマーカーはありません。もう一度貼り付けるときは「全部」を選んでください。');
    if (changed.length > 0 && !elements.rangeAll.checked) {
      notes.push(`貼り付けたあとにメモを変えたマーカーが${changed.length}件あります。含めるには「全部」を選んでください。`);
    }
    // まだ読み取っていない引用文献があれば、番号を示して待ってもらう。読み終わると、この画面が自動で新しくなる
    const references = getReferences();
    const missing = references.isComplete ? [] : targets
      .flatMap((highlight) => findReferences(displayQuote(highlight), references))
      .filter(({ text }) => text === null);
    if (missing.length > 0) {
      const numbers = [...new Set(missing.map(({ number }) => `[${number}]`))].join('');
      notes.push(`引用文献 ${numbers} を、まだ読み取っていません。この画面を開いたまま待つと、読み取ったあとに自動で入ります。`);
    }
    renderCopyLabel(missing.length > 0);
    elements.note.textContent = notes.join('');
    elements.note.hidden = notes.length === 0;

    showPreview(content);
    elements.copy.disabled = !content || isBusy;
  } catch (error) {
    if (id !== paperId) return;
    elements.copy.disabled = true;
    setStatus(`エラー：内容を読み込めませんでした（${error?.message ?? '原因不明のエラー'}）。`, true);
  }
}

/** 貼り付ける文章を、枠（iframe）の中に表示する */
function showPreview(content) {
  // 一度閉じた枠を使い回すと、開き直したときに真っ白になるため、毎回新しい枠に取り替える
  const frame = elements.preview.cloneNode(false);
  frame.hidden = !content;
  // sandbox を付けた枠なので、文章に何が書かれていてもプログラムとしては動かない
  frame.srcdoc = content
    ? `<!doctype html><meta charset="utf-8"><style>body{margin:12px;font:15px/1.7 sans-serif;color:#202020;overflow-wrap:anywhere}blockquote{margin:4px 0;padding-left:12px;border-left:3px solid #ccc}</style>${content.html}`
    : '';
  elements.preview.replaceWith(frame);
  elements.preview = frame;
}

/** 2. コピーして、指定したノートを開く */
async function copyForEvernote() {
  if (!paperId || isBusy) return;
  const id = paperId;
  isBusy = true;
  elements.copy.disabled = true;
  try {
    const { targets, copiedAt, content } = await prepareContent(id);
    if (id !== paperId || !content) return;
    const copied = await writeToClipboard(content);
    waitingForAnswer.set(id, { highlightIds: targets.map((highlight) => highlight.id), copiedAt });

    showStep('paste');
    elements.manual.hidden = copied;
    elements.manual.value = copied ? '' : content.text;
    elements.pasteTitle.textContent = copied ? '✓ コピーしました' : '自動でコピーできませんでした';
    elements.pasteGuide.textContent = copied
      ? 'Evernote のノートの末尾をクリックして、Ctrl + V で貼り付けてください。'
      : '下の文章を選択した状態にしたので、Ctrl + C でコピーしてから、Evernote のノートの末尾に貼り付けてください。';
    if (!copied) {
      elements.manual.focus();
      elements.manual.select();
    } else {
      elements.yes.focus();
      if (getNoteLink()) elements.openNote.click(); // 指定したノートを開く
    }
  } catch (error) {
    setStatus(`エラー：コピーできませんでした（${error?.message ?? '原因不明のエラー'}）。`, true);
    elements.copy.disabled = false;
  } finally {
    isBusy = false;
  }
}

/** 書式付きと通常の文字の両方をクリップボードに入れる。できなければ false */
async function writeToClipboard({ html, text }) {
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }),
      }),
    ]);
    return true;
  } catch {
    return false;
  }
}

/** 3. 「貼り付けた」：コピーしたマーカーを貼り付け済みとして記録する */
async function recordAsPasted() {
  const id = paperId;
  const waiting = waitingForAnswer.get(id);
  if (!waiting || isBusy) return;
  isBusy = true;
  try {
    const previous = await markEvernoteExported(id, waiting.highlightIds, waiting.copiedAt);
    waitingForAnswer.delete(id);
    if (id !== paperId) return;
    undoRecord = { id, previous, waiting };
    showStep('done');
    elements.finish.focus();
  } catch (error) {
    setStatus(`エラー：記録できませんでした（${error?.message ?? '原因不明のエラー'}）。`, true);
  } finally {
    isBusy = false;
    await refreshBadge();
  }
}

/** 「貼り付けた」を押し間違えたとき：記録する前の状態に戻し、貼り付けの案内に戻る */
async function undoPasted() {
  if (!undoRecord || undoRecord.id !== paperId || isBusy) return;
  const { id, previous, waiting } = undoRecord;
  isBusy = true;
  try {
    await restoreEvernoteExported(id, previous);
    waitingForAnswer.set(id, waiting);
    undoRecord = null;
    if (id === paperId) showStep('paste');
  } catch (error) {
    setStatus(`エラー：取り消せませんでした（${error?.message ?? '原因不明のエラー'}）。`, true);
  } finally {
    isBusy = false;
    await refreshBadge();
  }
}

// ---------- 貼り付け先のノート ----------

function getNoteLink() {
  return readNoteLink(readPreference(LINK_PREFERENCE, ''));
}

function saveNoteLink() {
  const value = elements.linkInput.value.trim();
  const link = readNoteLink(value);
  if (value && !link) {
    setLinkStatus('エラー：Evernote のリンク（evernote: または https://…evernote.com/ で始まるもの）を入力してください。', true);
    return;
  }
  writePreference(LINK_PREFERENCE, link ?? '');
  setLinkStatus('');
  elements.linkForm.hidden = true;
  renderTarget();
  elements.linkEdit.focus();
}

function renderTarget() {
  const link = getNoteLink();
  elements.linkInput.value = link ?? '';
  elements.target.textContent = link ? '設定済み（コピーすると、そのノートを開きます）' : '未設定（ノートは自分で開きます）';
  elements.linkEdit.textContent = link ? '変更' : '設定する';
  renderCopyLabel();
  elements.openNote.hidden = !link;
  if (!link) {
    elements.openNote.removeAttribute('href');
    return;
  }
  elements.openNote.href = link;
  // Web版は別のタブで開く。アプリのリンク（evernote:）は、空のタブが残らないように同じ画面から呼び出す
  elements.openNote.target = link.startsWith('https:') ? '_blank' : '';
}

function renderCopyLabel(isWaitingReferences = false) {
  const label = getNoteLink() ? 'コピーしてノートを開く' : 'コピーする';
  elements.copy.textContent = isWaitingReferences ? `引用文献を待たずに${label}` : label;
}

// ---------- 状態メッセージ ----------

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle('is-error', isError);
}

function setLinkStatus(message, isError = false) {
  elements.linkStatus.textContent = message;
  elements.linkStatus.classList.toggle('is-error', isError);
}
