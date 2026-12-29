// Evernote 用のコピー（論文閲覧画面の右パネル）
//   ・ボタンを押すと、論文・参考文献・マーカー・メモをまとめてコピーし、指定したノートを開く
//   ・貼り付けられたかはアプリから分からないため、利用者が「貼り付けた」と答えたものだけを転記済みにする
//   ・2回目からは、まだ転記していないマーカーだけをコピーする（二重の転記を防ぐ）

import { onViewerEvent } from './viewer.js';
import { flushMemo, onMarkersChanged } from './markerPanel.js';
import { getCitationSettings } from './bibliographyPanel.js';
import { getPaperBundle } from '../storage/paperRepository.js';
import { listHighlights, markEvernoteExported } from '../storage/highlightRepository.js';
import { compareHighlights } from '../highlights/geometry.js';
import { formatVancouver } from '../citation/vancouver.js';
import { buildEvernoteContent, readNoteLink } from '../evernote/format.js';
import { readPreference, writePreference } from '../utils/preferences.js';

const LINK_PREFERENCE = 'evernoteNoteLink';

let elements;
let paperId = null; // 開いている論文
let loadToken = 0; // 読み込みのたびに増やし、古い結果を捨てるための番号
let isCopying = false;
// 「貼り付けましたか？」の答えを待っているコピー（論文ID → { highlightIds, copiedAt }）
const waitingForAnswer = new Map();

export function initEvernotePanel() {
  elements = {
    summary: document.getElementById('evernote-summary'),
    includeAll: document.getElementById('evernote-include-all'),
    copy: document.getElementById('evernote-copy'),
    status: document.getElementById('evernote-status'),
    manual: document.getElementById('evernote-manual'),
    confirm: document.getElementById('evernote-confirm'),
    openNote: document.getElementById('evernote-open'),
    yes: document.getElementById('evernote-yes'),
    no: document.getElementById('evernote-no'),
    linkForm: document.getElementById('evernote-link-form'),
    linkInput: document.getElementById('evernote-link'),
    linkStatus: document.getElementById('evernote-link-status'),
  };

  onViewerEvent('paperOpened', (bundle) => {
    paperId = bundle.paper.id;
    resetMessages();
    refresh();
  });
  onViewerEvent('paperClosed', () => {
    paperId = null;
    resetMessages();
    refresh();
  });
  onMarkersChanged(refresh);

  elements.includeAll.addEventListener('change', refresh);
  elements.copy.addEventListener('click', copyForEvernote);
  elements.yes.addEventListener('click', recordAsPasted);
  elements.no.addEventListener('click', () => {
    waitingForAnswer.delete(paperId);
    resetMessages();
    setStatus('転記済みにしませんでした。もう一度コピーできます。');
    refresh();
  });
  elements.linkForm.addEventListener('submit', (event) => {
    event.preventDefault(); // ページの再読み込みを防ぐ
    saveNoteLink();
  });

  elements.linkInput.value = readNoteLink(readPreference(LINK_PREFERENCE, '')) ?? '';
  refresh();
}

/** 保存されている最新の論文とマーカーを読み、転記の状況ごとに分ける */
async function loadExportState(id) {
  const [bundle, highlights] = await Promise.all([getPaperBundle(id), listHighlights(id)]);
  if (!bundle) return null;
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

/** 件数とボタンの表示を、今の内容に合わせる */
async function refresh() {
  loadToken += 1;
  const token = loadToken;
  elements.confirm.hidden = !waitingForAnswer.has(paperId);
  if (!paperId) {
    elements.summary.textContent = '論文を開くと、Evernote 用にコピーできます。';
    elements.copy.disabled = true;
    return;
  }

  try {
    const state = await loadExportState(paperId);
    if (token !== loadToken || !state) return; // 読み込み中に別の論文に移った
    const { highlights, unsent, changed, isFirst } = state;
    let summary = `まだ転記していないマーカー：${unsent.length}件（全${highlights.length}件）`;
    if (changed.length > 0) summary += `。転記したあとにメモを変えたマーカー：${changed.length}件`;
    elements.summary.textContent = summary;
    elements.copy.disabled = isCopying || (!isFirst && unsent.length === 0 && !elements.includeAll.checked);
  } catch (error) {
    if (token !== loadToken) return;
    elements.copy.disabled = true;
    setStatus(`エラー：マーカーを読み込めませんでした（${error?.message ?? '原因不明のエラー'}）。`, true);
  }
}

async function copyForEvernote() {
  if (!paperId || isCopying) return;
  const id = paperId;
  isCopying = true;
  elements.copy.disabled = true;
  resetMessages({ keepChoice: true });
  try {
    // 入力中のメモを先に保存し、保存できた内容だけをコピーする
    if (!(await flushMemo())) {
      setStatus('エラー：入力中のメモを保存できなかったため、コピーしませんでした。メモ欄の表示を確かめてください。', true);
      return;
    }
    const state = await loadExportState(id);
    if (!state || id !== paperId) return;

    const includeAll = elements.includeAll.checked;
    const targets = includeAll ? state.highlights : state.unsent;
    const copiedAt = new Date().toISOString();
    const content = buildEvernoteContent({
      paper: state.paper,
      pages: state.pages,
      highlights: targets,
      citation: formatVancouver(state.paper, getCitationSettings()),
      isAppend: !state.isFirst && !includeAll,
      now: copiedAt,
    });

    const copied = await writeToClipboard(content);
    waitingForAnswer.set(id, { highlightIds: targets.map((highlight) => highlight.id), copiedAt });
    const link = readNoteLink(readPreference(LINK_PREFERENCE, ''));
    updateOpenLink(link);

    if (!copied) {
      // コピーできない環境では、文章を表示して手動でコピーしてもらう
      elements.manual.hidden = false;
      elements.manual.value = content.text;
      elements.manual.focus();
      elements.manual.select();
      setStatus('自動でコピーできませんでした。下の文章を選択した状態にしたので、Ctrl + C でコピーしてください。', true);
      return;
    }
    if (link) elements.openNote.click(); // 指定したノートを開く
    setStatus(`${targets.length}件のマーカーをコピーしました。Evernote のノートの末尾で Ctrl + V を押して貼り付けてください。`);
  } catch (error) {
    setStatus(`エラー：コピーできませんでした（${error?.message ?? '原因不明のエラー'}）。`, true);
  } finally {
    isCopying = false;
    await refresh();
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

/** 「はい、貼り付けた」：コピーしたマーカーを転記済みとして記録する */
async function recordAsPasted() {
  const id = paperId;
  const waiting = waitingForAnswer.get(id);
  if (!waiting) return;
  elements.yes.disabled = true;
  try {
    await markEvernoteExported(id, waiting.highlightIds, waiting.copiedAt);
    waitingForAnswer.delete(id);
    if (id === paperId) {
      resetMessages();
      setStatus('転記済みとして記録しました。次からは、新しいマーカーだけをコピーします。');
    }
  } catch (error) {
    setStatus(`エラー：転記済みとして記録できませんでした（${error?.message ?? '原因不明のエラー'}）。`, true);
  } finally {
    elements.yes.disabled = false;
    await refresh();
  }
}

// ---------- 貼り付け先のノート ----------

function saveNoteLink() {
  const value = elements.linkInput.value.trim();
  const link = readNoteLink(value);
  if (value && !link) {
    setLinkStatus('エラー：Evernote のリンク（evernote: または https://…evernote.com/ で始まるもの）を入力してください。', true);
    return;
  }
  writePreference(LINK_PREFERENCE, link ?? '');
  updateOpenLink(link);
  setLinkStatus(link ? '保存しました。コピーすると、このノートを開きます。' : '指定を取り消しました。');
}

function updateOpenLink(link) {
  elements.openNote.hidden = !link;
  if (!link) {
    elements.openNote.removeAttribute('href');
    return;
  }
  elements.openNote.href = link;
  // Web版は別のタブで開く。アプリのリンク（evernote:）は、空のタブが残らないように同じ画面から呼び出す
  elements.openNote.target = link.startsWith('https:') ? '_blank' : '';
}

// ---------- 状態メッセージ ----------

function resetMessages({ keepChoice = false } = {}) {
  setStatus('');
  elements.manual.hidden = true;
  elements.manual.value = '';
  if (!keepChoice) elements.includeAll.checked = false;
  updateOpenLink(readNoteLink(readPreference(LINK_PREFERENCE, '')));
}

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle('is-error', isError);
}

function setLinkStatus(message, isError = false) {
  elements.linkStatus.textContent = message;
  elements.linkStatus.classList.toggle('is-error', isError);
}
