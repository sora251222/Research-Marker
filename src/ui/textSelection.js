// 論文の文字をマウスでなぞって選ぶ動き
// ブラウザの標準の動きでは、行のすき間や余白に触れたとたんに、ページの終わりまで選ばれてしまう
// （文字を1行ずつ離して置いているため）。そこで、いちばん近い行の文字まで選ぶようにする。
// ダブルクリック（単語を選ぶ）と、指での操作は、標準の動きのままにする。

import { lineRange, nearestLine } from '../highlights/nearestLine.js';

const SCROLL_STEP = 14; // 表示エリアの外までなぞったときに、1回でスクロールする量

let isDragging = false;

/** なぞって選んでいる途中か */
export function isDraggingText() {
  return isDragging;
}

/** @param {HTMLElement} display 論文の表示エリア @param {() => void} onFinish 選び終えたときに呼ぶ */
export function initTextSelection(display, onFinish) {
  display.addEventListener('mousedown', (event) => {
    const layer = event.target.closest('.page-surface')?.querySelector('.textLayer');
    if (!layer) return;
    if (event.button === 2) {
      event.preventDefault(); // 右クリックで、選んだ範囲が変わらないようにする（メニューは出る）
      return;
    }
    if (event.button !== 0 || event.detail > 1 || event.shiftKey) return;

    event.preventDefault(); // 標準の選び方を止める
    display.focus({ preventScroll: true }); // 標準の動きの代わりに、入力中のメモ欄などから離れる
    window.getSelection().removeAllRanges();
    startDrag(display, layer, event, onFinish);
  });
}

function startDrag(display, layer, event, onFinish) {
  const origin = layer.getBoundingClientRect();
  const parts = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.data.trim()) continue;
    const rect = node.parentElement.getBoundingClientRect();
    parts.push({
      node,
      x1: rect.left - origin.left, x2: rect.right - origin.left,
      y1: rect.top - origin.top, y2: rect.bottom - origin.top,
    });
  }
  const anchorIndex = nearestLine(parts, toLayerPoint(layer, event), null);
  if (anchorIndex < 0) return;
  const anchor = positionAt(parts[anchorIndex], event);
  const column = lineRange(parts, parts[anchorIndex]);
  let pointer = { clientX: event.clientX, clientY: event.clientY };
  let hasMoved = false;

  const update = () => {
    const part = parts[nearestLine(parts, toLayerPoint(layer, pointer), column)];
    if (!part || !layer.isConnected) return;
    const focus = positionAt(part, pointer);
    window.getSelection().setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
  };
  const onMove = (moveEvent) => {
    if (moveEvent.buttons === 0) return finish(); // 画面の外でボタンを離していた場合
    if (!hasMoved && Math.hypot(moveEvent.clientX - event.clientX, moveEvent.clientY - event.clientY) < 3) return;
    hasMoved = true;
    pointer = { clientX: moveEvent.clientX, clientY: moveEvent.clientY };
    moveEvent.preventDefault();
    update();
  };
  // 表示エリアの上下の外までなぞったら、続きが見えるようにスクロールする
  const scrollTimer = setInterval(() => {
    if (!hasMoved) return;
    const area = display.getBoundingClientRect();
    const bottom = Math.min(area.bottom, window.innerHeight);
    const top = Math.max(area.top, 0);
    if (pointer.clientY <= bottom - 4 && pointer.clientY >= top + 4) return;
    display.scrollTop += pointer.clientY > top + 4 ? SCROLL_STEP : -SCROLL_STEP;
    update();
  }, 40);
  const finish = () => {
    clearInterval(scrollTimer);
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', finish);
    window.removeEventListener('blur', finish);
    isDragging = false;
    onFinish();
  };

  isDragging = true;
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', finish);
  window.addEventListener('blur', finish);
}

function toLayerPoint(layer, { clientX, clientY }) {
  const origin = layer.getBoundingClientRect();
  return { x: clientX - origin.left, y: clientY - origin.top };
}

/** 部品の中で、マウスの横の位置にいちばん近い文字の切れ目を探す */
function positionAt({ node }, { clientX }) {
  const range = document.createRange();
  let offset = 0;
  let best = Infinity;
  for (let index = 0; index < node.length; index += 1) {
    range.setStart(node, index);
    range.setEnd(node, index + 1);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0) continue;
    for (const [edge, position] of [[rect.left, index], [rect.right, index + 1]]) {
      const gap = Math.abs(clientX - edge);
      if (gap < best) [best, offset] = [gap, position];
    }
  }
  return { node, offset };
}
