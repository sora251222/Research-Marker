// Evernote に貼り付ける文章を作る（画面に依存しない純粋な関数。docs/spec.md 第11章）
// 書式付き（HTML）と通常の文字の両方を作る。どちらが使われるかは、貼り付け先が決める。

import { colorLabel } from '../highlights/colors.js';
import { formatDateTime } from '../utils/format.js';
import { joinWrappedLines } from '../utils/japanese.js';

const MISSING = '未入力'; // 書誌情報がないときの表示（推測では埋めない）

/**
 * 論文1件分の、貼り付け用の文章を作る。
 * @param {object} options
 * @param {object} options.paper 論文
 * @param {object[]} options.pages 論文のページ（掲載ページを調べるため）
 * @param {object[]} options.highlights コピーするマーカー（並べたい順）
 * @param {{text: string, missing: string[], canCopy: boolean}} options.citation formatVancouver の結果
 * @param {boolean} options.isAppend 2回目以降の追記か（true なら、論文名とマーカーだけにする）
 * @param {string} options.now 追記日時（ISO形式）
 * @returns {{html: string, text: string}}
 */
export function buildEvernoteContent({ paper, pages, highlights, citation, isAppend, now }) {
  const title = paper.title ?? `${paper.displayName}（タイトル未入力）`;
  const details = isAppend
    ? []
    : [
        ['著者', (paper.authors ?? []).join(', ') || MISSING],
        ['発行年', paper.year || MISSING],
        ['誌名', paper.journal || paper.journalAbbr || MISSING],
        ['DOI', paper.doi || MISSING],
        ['参考文献', citation.canCopy ? citation.text : `作成できません（不足：${citation.missing.join('、')}）`],
      ];
  const pagesById = new Map(pages.map((page) => [page.id, page]));
  const markers = highlights.map((highlight) => ({
    place: describePlace(highlight, pagesById.get(highlight.pageId)),
    quote: joinWrappedLines(highlight.quoteText),
    memo: highlight.memo ?? '',
  }));

  const heading = `[Research Marker] ${formatDateTime(now)}${isAppend ? '（追記）' : ''}`;
  const markerHeading = `マーカー（${markers.length}件）`;

  const text = [
    heading,
    title,
    ...details.map(([label, value]) => `${label}：${value}`),
    ...(markers.length > 0 ? ['', markerHeading] : []),
    ...markers.flatMap(({ place, quote, memo }, index) => [
      `${index + 1}. ${place}`,
      `「${quote}」`,
      ...(memo ? [`メモ：${memo}`] : []),
      '',
    ]),
  ]
    .join('\n')
    .trimEnd();

  const html = [
    `<div>${escapeHtml(heading)}</div>`,
    `<div><b>${escapeHtml(title)}</b></div>`,
    ...details.map(([label, value]) => `<div>${label}：${escapeHtml(value)}</div>`),
    ...(markers.length > 0 ? [`<div><br></div><div><b>${markerHeading}</b></div>`] : []),
    ...markers.map(
      ({ place, quote, memo }, index) =>
        `<div>${index + 1}. ${escapeHtml(place)}</div>` +
        `<blockquote>「${escapeHtml(quote)}」</blockquote>` +
        (memo ? `<div><b>メモ：</b>${escapeHtml(memo)}</div>` : '') +
        '<div><br></div>'
    ),
  ].join('');

  return { html: `${html}<div><br></div>`, text: `${text}\n\n` };
}

/** マーカーの色・場所・出どころを1行で表す */
function describePlace(highlight, page) {
  const parts = [
    colorLabel(highlight.color),
    `${highlight.pageIndex}ページ目`,
    `掲載ページ：${page?.pageLabel || '未確認'}`,
  ];
  if (highlight.textSource === 'ocr') parts.push('OCRで読み取った文章');
  return parts.join('・');
}

/** 文字を HTML として解釈させない形にする（論文の文章やメモに < などが入っていても、そのまま表示する） */
function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value)
    .replace(/[&<>"']/g, (character) => entities[character])
    .replace(/\n/g, '<br>');
}

/**
 * 利用者が入力した「貼り付け先のノートのリンク」を確かめる。
 * Evernote 以外の住所は開かない。
 * @returns {string|null} 使えるリンク。使えなければ null
 */
export function readNoteLink(value) {
  try {
    const url = new URL(String(value ?? '').trim());
    const isApp = url.protocol === 'evernote:';
    const isWeb = url.protocol === 'https:' && (url.hostname === 'evernote.com' || url.hostname.endsWith('.evernote.com'));
    return isApp || isWeb ? url.href : null;
  } catch {
    return null; // リンクの形をしていない
  }
}
