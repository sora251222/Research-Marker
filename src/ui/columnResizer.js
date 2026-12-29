// 列の境目を動かして幅を変える（左のメニューと、論文の右の情報欄）
// - マウスでドラッグ、または矢印キーで動かす。ダブルクリックで最初の幅に戻す
// - 幅はこの端末に記憶する。CSS変数（style.css の :root）を書き換えるだけで、配置は CSS に任せる

import { readPreference, writePreference } from '../utils/preferences.js';

const KEY_STEP = 16; // 矢印キー1回で動かす幅（px）
const MIN_DOCUMENT_WIDTH = 280; // 論文の表示に残す最小の幅（px）
const LAYOUT_MARGIN = 120; // 論文と情報欄の周りの余白の合計（px）

const COLUMNS = [
  {
    handleId: 'sidebar-resizer', target: '.sidebar', cssVariable: '--sidebar-width', preference: 'sidebarWidth',
    direction: 1, min: 200, getMax: () => 400,
  },
  {
    handleId: 'panel-resizer', target: '.side-panel', cssVariable: '--panel-width', preference: 'panelWidth',
    direction: -1, min: 260, // 境目を左に動かすと広くなる
    getMax: () => window.innerWidth - document.querySelector('.sidebar').offsetWidth - LAYOUT_MARGIN - MIN_DOCUMENT_WIDTH,
  },
];

export function initColumnResizers() {
  const applyAll = COLUMNS.map(setUpColumn);
  // ウィンドウを狭くしたときに、論文の表示が狭くなりすぎないようにする
  window.addEventListener('resize', () => applyAll.forEach((apply) => apply()));
}

function setUpColumn({ handleId, target, cssVariable, preference, direction, min, getMax }) {
  const handle = document.getElementById(handleId);
  const column = document.querySelector(target);
  const root = document.documentElement;
  const clamp = (width) => Math.round(Math.min(Math.max(width, min), Math.max(getMax(), min)));

  const stored = readPreference(preference, null);
  let chosen = Number.isFinite(stored) ? stored : null; // 利用者が決めた幅。null なら最初の幅

  /** 決めた幅を画面に反映する。記憶した幅は変えないので、ウィンドウを広げれば元に戻る */
  const apply = () => {
    if (chosen === null) root.style.removeProperty(cssVariable);
    else root.style.setProperty(cssVariable, `${clamp(chosen)}px`);
  };
  const choose = (width) => {
    chosen = width === null ? null : clamp(width);
    apply();
    if (chosen !== null) handle.setAttribute('aria-valuenow', String(chosen));
  };
  const save = () => writePreference(preference, chosen);

  handle.setAttribute('aria-valuemin', String(min));
  handle.addEventListener('focus', () => {
    handle.setAttribute('aria-valuemax', String(Math.max(getMax(), min)));
    handle.setAttribute('aria-valuenow', String(column.offsetWidth));
  });

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault(); // なぞったときに文字が選ばれないようにする
    const startWidth = column.offsetWidth;
    document.body.classList.add('is-resizing');
    const onMove = (moveEvent) => choose(startWidth + (moveEvent.clientX - event.clientX) * direction);
    const finish = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', finish);
      document.removeEventListener('pointercancel', finish);
      document.body.classList.remove('is-resizing');
      save();
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', finish);
  });
  handle.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[event.key];
    if (!step) return;
    event.preventDefault();
    choose((chosen === null ? column.offsetWidth : clamp(chosen)) + step * direction);
    save();
  });
  handle.addEventListener('dblclick', () => {
    choose(null);
    save();
  });

  apply();
  return apply;
}
