// PDFの文字から、DOI とタイトルの候補を取り出す（画面に依存しない純粋な関数）

import { normalizeCjk, compactForMatch, japaneseRatio, joinWrappedLines } from '../utils/japanese.js';

// 参考文献欄の見出し（これより後ろの DOI は、引用している別の論文の DOI なので使わない）
const REFERENCES_HEADING = /(参考文献|引用文献|文\s*献|References|REFERENCES|Bibliography|Literature Cited)\s*[\r\n]/;

/** DOI をそろえる（URL の形・「doi:」を取り除き、末尾の句読点やかっこを除く） */
export function normalizeDoi(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .replace(/[.,;:)\]}>」』】〕）。、]+$/u, '');
}

/** DOI として正しい形か（10. で始まり、/ のあとに文字がある） */
export function isValidDoi(doi) {
  return /^10\.\d{4,9}\/\S+$/.test(doi);
}

/**
 * 文字列から DOI の候補を、出てきた順に取り出す（重複は除く。大文字・小文字は区別しない）。
 * 参考文献欄の見出しが見つかれば、それより前だけを探す。
 * @param {string} text PDF の1〜2ページ目の文字
 * @returns {string[]}
 */
export function extractDoiCandidates(text) {
  const normalized = normalizeCjk(text);
  const headingMatch = normalized.match(REFERENCES_HEADING);
  const searchArea = headingMatch ? normalized.slice(0, headingMatch.index) : normalized;

  const found = [];
  const seen = new Set();
  for (const match of searchArea.matchAll(/10\.\d{4,9}\/[^\s"'<>]+/g)) {
    const doi = normalizeDoi(match[0]);
    const key = doi.toLowerCase();
    if (isValidDoi(doi) && !seen.has(key)) {
      seen.add(key);
      found.push(doi);
    }
  }
  return found;
}

// タイトルではない、大きめの日本語の行（論文の種類・雑誌名・本文の見出し）
const NOT_TITLE_LINES = [
  /^[\[【〔(<〈《■●◆]*(原著|総説|総論|綜説|論文|原著論文|一般論文|研究論文|研究報告|研究ノート|症例報告|症例|短報|速報|特集|解説|資料|報告|要旨|抄録|和文抄録)[\]】〕)>〉》■●◆]*$/,
  /^.{0,20}(雑誌|学会誌|論文誌|会誌|紀要)(第?\d+巻.*|vol.*)?$/i,
  /^(\d+|[IVX]+)[.、]/,
];

/**
 * 1ページ目の文字の大きさから、タイトルの候補を読み取る。PDF に書かれている文字だけを使う。
 *   1. 本文より大きな日本語の行があれば、その中で最も大きいもの（英語のタイトルのほうが大きくても、日本語を優先する）
 *   2. なければ、1ページ目でいちばん大きな文字（続いている行だけ。著者の行は含めない）
 * 文字の大きさによる推定なので、必ず利用者が確認できる形で使う。
 * @param {Array<{str: string, height: number, transform?: number[]}>} items PDF.js の getTextContent().items（1ページ目）
 * @returns {string|null}
 */
export function extractTitleCandidate(items) {
  const allLines = groupIntoLines(items);
  const lines = allLines.filter((line) => !isNotTitle(line));
  if (lines.length === 0) return null;
  return findJapaneseTitle(lines) ?? findLargestText(lines, countChars(allLines));
}

function isNotTitle(line) {
  const compact = normalizeCjk(line.text).replace(/\s/g, '');
  return NOT_TITLE_LINES.some((pattern) => pattern.test(compact));
}

/** 本文より大きな日本語の行から、続いている行をまとめてタイトルにする */
function findJapaneseTitle(lines) {
  const isJapanese = (line) => japaneseRatio(line.text) >= 0.3;
  const minHeight = bodyHeight(lines) * 1.15;
  const candidates = lines.filter((line) => line.height >= minHeight && isJapanese(line));
  if (candidates.length === 0) return null;

  const titleHeight = Math.max(...candidates.map((line) => line.height));
  const isLarge = (line) => line.height >= titleHeight * 0.9;
  const start = lines.findIndex((line) => candidates.includes(line) && isLarge(line));
  let end = start;
  // 途中にある英数字だけの行は含めるが、後ろに続く英語のタイトルは含めない
  for (let i = start + 1; i < lines.length && isLarge(lines[i]); i += 1) {
    if (isJapanese(lines[i])) end = i;
  }
  return toTitle(lines.slice(start, end + 1));
}

// 所属の印が付いた著者の行（例：Taro Yamada*1）。HLA-B*27 のような語と区別するため、小文字のあとの印だけを見る
const AUTHOR_LINE = /\p{Ll}{2}\s*[*＊†‡]\s*\d/u;

/** いちばん大きな文字と、ほぼ同じ大きさ（9割以上）で続いている行をつなげる */
function findLargestText(lines, pageChars) {
  const maxHeight = Math.max(...lines.map((line) => line.height));
  const largest = lines.filter((line) => line.height >= maxHeight * 0.9);
  // ページの大部分が同じ大きさなら、本文とタイトルを見分けられない
  if (countChars(largest) > pageChars * (2 / 3)) return null;

  // 離れた場所にある同じ大きさの文字（ページ番号など）が混ざらないよう、続いている行ごとに分ける
  const groups = [[]];
  for (const line of lines) {
    if (largest.includes(line) && !AUTHOR_LINE.test(line.text)) groups.at(-1).push(line);
    else if (groups.at(-1).length > 0) groups.push([]);
  }
  for (const group of groups) {
    const title = toTitle(group);
    if (title) return title;
  }
  return null;
}

/** 文字の部品を、縦の位置が同じものどうし1行にまとめる */
function groupIntoLines(items) {
  const lines = [];
  let baseline = null;
  for (const item of items) {
    if (!item.str) continue;
    const current = lines.at(-1);
    if (!item.str.trim()) {
      if (current) current.text += ' ';
      continue;
    }
    if (!(item.height > 0)) continue;
    const y = item.transform?.[5] ?? null;
    // 上付き・下付きの文字（HbA1c など）は少しだけずれるので、文字の高さの半分までは同じ行とみなす
    const isSameLine = current && y !== null && baseline !== null
      && Math.abs(y - baseline) < Math.max(current.height, item.height) * 0.5;
    if (isSameLine) {
      current.text += item.str;
      if (item.height > current.height) {
        current.height = item.height;
        baseline = y;
      }
    } else {
      lines.push({ text: item.str, height: item.height });
      baseline = y;
    }
  }
  return lines;
}

/** 本文の文字の高さ（文字数で数えて、ちょうど真ん中にあたる大きさ） */
function bodyHeight(lines) {
  const half = countChars(lines) / 2;
  let count = 0;
  for (const line of [...lines].sort((a, b) => a.height - b.height)) {
    count += countChars([line]);
    if (count >= half) return line.height;
  }
  return 0;
}

function countChars(lines) {
  return lines.reduce((sum, line) => sum + line.text.replace(/\s/g, '').length, 0);
}

function toTitle(lines) {
  const title = joinWrappedLines(lines.map((line) => line.text).join('\n'))
    .replace(/\s+/g, ' ')
    .replace(/[\u2e80-\u2fdf]/g, normalizeCjk) // 見た目が同じ「部首の文字」だけを、通常の漢字に直す
    .replace(/\s*[*＊†‡]+$/, '') // 末尾の注釈の印
    .trim();
  // 短すぎるもの（雑誌のロゴなど）や長すぎるもの（本文全体が同じ大きさの場合）はタイトルとみなさない
  return title.length < 6 || title.length > 300 ? null : title;
}

/**
 * 取得したタイトルが、PDF の文字の中に含まれているか確かめる（自動で採用してよいかの判断）。
 * 空白・記号・全角半角・部首の文字の違いは無視する。長いタイトルは先頭30文字で確かめる。
 */
export function titleAppearsInText(title, text) {
  const compactTitle = compactForMatch(title);
  if (compactTitle.length < 4) return false;
  const compactText = compactForMatch(text);
  return compactText.includes(compactTitle.slice(0, 30));
}
