// Evernote に貼り付ける文章を作る（画面に依存しない純粋な関数。docs/spec.md 第11章）
// 書式付き（HTML）と通常の文字の両方を作る。どちらが使われるかは、貼り付け先が決める。

import { MARKER_COLORS, colorLabel } from '../highlights/colors.js';
import { findReferences } from '../citation/references.js';
import { displayQuote } from '../highlights/quote.js';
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
 * @param {{list: Map, isComplete: boolean}} [options.references] 論文の文献一覧（引用文献を添えるため）
 * @param {boolean} options.isAppend 2回目以降の追記か（true なら、論文名とマーカーだけにする）
 * @param {string} options.now 追記日時（ISO形式）
 * @returns {{html: string, text: string}}
 */
export function buildEvernoteContent({ paper, pages, highlights, citation, references, isAppend, now }) {
  const title = paper.title ?? `${paper.displayName}（タイトル未入力）`;
  // 参考文献が完成していれば、同じ内容の著者・発行年・誌名は繰り返さない
  const bibliography = citation.canCopy
    ? [['参考文献', citation.text]]
    : [
        ['著者', (paper.authors ?? []).join(', ') || MISSING],
        ['発行年', paper.year || MISSING],
        ['誌名', paper.journal || paper.journalAbbr || MISSING],
        ['参考文献', `作成できません（不足：${citation.missing.join('、')}）`],
      ];
  const details = isAppend ? [] : [...bibliography, ['DOI', paper.doi || MISSING]];
  const pagesById = new Map(pages.map((page) => [page.id, page]));
  const markers = highlights.map((highlight) => ({
    signColor: MARKER_COLORS.find((color) => color.id === highlight.color)?.signColor ?? '#666666',
    place: describePlace(highlight, pagesById.get(highlight.pageId)),
    quote: joinWrappedLines(displayQuote(highlight)),
    memo: highlight.memo ?? '',
    // 文献一覧がない論文では、[3,5] のような数値の範囲を文献と間違えないよう、何も添えない
    cited: references?.list.size > 0 ? findReferences(displayQuote(highlight), references).map(describeReference) : [],
  }));

  const heading = `[Research Marker] ${formatDateTime(now)}${isAppend ? '（追記）' : ''}`;
  const markerHeading = `マーカー（${markers.length}件）`;

  const text = [
    title,
    heading,
    ...details.map(([label, value]) => `${label}：${value}`),
    ...(markers.length > 0 ? ['', markerHeading] : []),
    ...markers.flatMap(({ place, quote, memo, cited }, index) => [
      `${index + 1}. ■${place}`,
      `「${quote}」`,
      ...(cited.length > 0 ? ['引用文献', ...cited] : []),
      ...(memo ? [`メモ：${memo}`] : []),
      '',
    ]),
  ]
    .join('\n')
    .trimEnd();

  const html = [
    `<div><b>${escapeHtml(title)}</b></div>`,
    `<div>${escapeHtml(heading)}</div>`,
    ...details.map(([label, value]) => `<div>${label}：${escapeHtml(value)}</div>`),
    ...(markers.length > 0 ? [`<div><br></div><div><b>${markerHeading}</b></div>`] : []),
    ...markers.map(
      ({ signColor, place, quote, memo, cited }, index) =>
        `<div>${index + 1}. <span style="color:${signColor}">■</span>${escapeHtml(place)}</div>` +
        `<blockquote>「${escapeHtml(quote)}」</blockquote>` +
        (cited.length > 0 ? `<div><b>引用文献</b></div>${cited.map((line) => `<div>${escapeHtml(line)}</div>`).join('')}` : '') +
        (memo ? `<div><b>メモ：</b>${escapeHtml(memo)}</div>` : '') +
        '<div><br></div>'
    ),
  ].join('');

  return { html: `${html}<div><br></div>`, text: `${text}\n\n` };
}

/** 引用文献の1行。論文に書かれているとおりに写し、OCR で読み取ったものには印を付ける */
function describeReference({ number, text, isOcr, message }) {
  return `[${number}] ${text ?? message}${isOcr ? '（OCRで読み取った文献）' : ''}`;
}

/** マーカーの色・場所・出どころを1行で表す */
function describePlace(highlight, page) {
  const parts = [
    colorLabel(highlight.color),
    `${highlight.pageIndex}ページ目`,
  ];
  if (page?.pageLabel) parts.push(`掲載ページ：${page.pageLabel}`); // 分かる場合だけ書く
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
