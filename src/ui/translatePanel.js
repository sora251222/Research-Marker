// 選んだ英文の訳を、原文の近くに小さな枠で表示する
// 訳は自動では保存しない。利用者が「メモに残す」を押したときだけ、マーカーのメモに入れる。

import { translateToJapanese, prepareForTranslation, TranslateError } from '../translate/translator.js';

let elements;
let requestNumber = 0; // 訳すたびに増やし、閉じたあとや古い翻訳の結果を捨てる
let translation = '';
let saveToMemo = async () => false;
let anchorRange = null; // 訳している原文の位置

export function initTranslatePanel() {
  elements = {
    panel: document.getElementById('translate-panel'),
    result: document.getElementById('translate-result'),
    status: document.getElementById('translate-status'),
    copy: document.getElementById('translate-copy'),
    save: document.getElementById('translate-save'),
    close: document.getElementById('translate-close'),
  };

  // ボタンを押しても、本文の選択が外れないようにする
  elements.panel.addEventListener('mousedown', (event) => {
    if (event.target.closest('button')) event.preventDefault();
  });
  elements.copy.addEventListener('click', copyTranslation);
  elements.save.addEventListener('click', saveTranslation);
  elements.close.addEventListener('click', closeTranslation);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeTranslation();
  });
  // 本文のページを押したら閉じる（次の文章を選ぶじゃまをしない）
  document.getElementById('document-display').addEventListener('pointerdown', (event) => {
    if (event.target.closest('.page-surface')) closeTranslation();
  });
  window.addEventListener('resize', placePanel);
}

/**
 * 選んだ文章を訳して表示する。
 * @param {object} options
 * @param {string} options.text 選んだ文章
 * @param {string} options.pageText 同じページの文章
 * @param {Range} options.range 選んだ場所
 * @param {(memo: string) => Promise<boolean>} options.onSave マーカーを引いてメモに入れる処理（保存できたら true）
 */
export async function openTranslation({ text, pageText, range, onSave }) {
  requestNumber += 1;
  const request = requestNumber;
  const isCurrent = () => request === requestNumber;
  anchorRange = range;
  saveToMemo = onSave;
  setTranslation('');
  setStatus('訳しています…');
  elements.panel.hidden = false;
  placePanel();

  try {
    const result = await translateToJapanese(prepareForTranslation(text, pageText), (percent) => {
      if (!isCurrent()) return;
      // ダウンロードが終わっても、使えるようになるまで少し時間がかかる
      setStatus(percent < 100
        ? `翻訳の準備をしています…${percent}%（初回だけ。数分かかることがあります）`
        : 'ダウンロードが終わりました。準備の仕上げをしています…（10秒ほどかかることがあります）');
    });
    if (!isCurrent()) return;
    setTranslation(result);
    setStatus('');
  } catch (error) {
    if (!isCurrent()) return;
    setStatus(error instanceof TranslateError ? error.message : '翻訳できませんでした。', true);
  }
  placePanel();
}

export function closeTranslation() {
  if (!elements || elements.panel.hidden) return;
  requestNumber += 1; // 訳している途中なら、その結果は使わない
  elements.panel.hidden = true;
  anchorRange = null;
  setTranslation('');
}

function setTranslation(text) {
  translation = text;
  elements.result.textContent = text;
  elements.copy.disabled = !text;
  elements.save.disabled = !text;
}

function setStatus(text, isError = false) {
  elements.status.textContent = text;
  elements.status.classList.toggle('is-error', isError);
}

async function copyTranslation() {
  const request = requestNumber;
  try {
    await navigator.clipboard.writeText(translation);
    if (request === requestNumber) setStatus('訳をコピーしました。');
  } catch {
    if (request === requestNumber) setStatus('コピーできませんでした。訳の文字を選んで Ctrl + C を押してください。', true);
  }
}

async function saveTranslation() {
  const request = requestNumber;
  elements.save.disabled = true;
  const isSaved = await saveToMemo(`【機械翻訳】${translation}`);
  if (request !== requestNumber) return;
  if (isSaved) {
    closeTranslation();
  } else {
    elements.save.disabled = false;
    setStatus('保存できませんでした。右の「マーカー」に理由を表示しています。', true);
  }
}

/** 原文の下（入らなければ上）に置く。どちらにも入らなければ、画面の下端にそろえる */
function placePanel() {
  if (elements.panel.hidden || !anchorRange) return;
  const rects = Array.from(anchorRange.getClientRects()).filter((rect) => rect.width > 0);
  if (rects.length === 0) return;
  const { width, height } = elements.panel.getBoundingClientRect();
  const above = Math.min(...rects.map((rect) => rect.top)) - height - 8;
  const below = Math.max(...rects.map((rect) => rect.bottom)) + 8;
  const lowest = window.innerHeight - height - 8;

  const top = below <= lowest ? below : above >= 8 ? above : lowest;
  const left = Math.min(Math.max(Math.min(...rects.map((rect) => rect.left)), 8), document.documentElement.clientWidth - width - 8);
  elements.panel.style.top = `${Math.round(Math.max(top, 8))}px`;
  elements.panel.style.left = `${Math.round(Math.max(left, 8))}px`;
}
