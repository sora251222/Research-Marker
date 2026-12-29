// 本文の文献番号（[19] など）から、その論文の文献一覧の中身を探す（画面に依存しない純粋な関数）
// 文献は論文に書かれているとおりに取り出す。書式は直さず、見つからないものを推測で埋めない。

import { joinWrappedLines } from '../utils/japanese.js';
import { quadBounds } from '../highlights/geometry.js';

const CITATION = /\[\s*\d{1,3}(?:\s*[,，、\-–]\s*\d{1,3})*\s*\]/g;
// 文献一覧のすぐ下に書かれることがある、論文の受付日
const RECEIVED_DATE = /\d{4}\s*年.*(受付|受理|採録)|^[^\p{L}\p{N}]*(received|accepted)\b/iu;
const ENTRY_START = /^\s*\[\s*(\d{1,3})\s*\]\s*/;

/** 文章に含まれる文献番号を、出てきた順に返す（[5,6] は5と6、[3-5] は3・4・5） */
export function citationNumbers(text) {
  const numbers = new Set();
  for (const [citation] of String(text ?? '').matchAll(CITATION)) {
    for (const part of citation.replace(/[[\]\s]/g, '').split(/[,，、]/)) {
      const [from, to = from] = part.split(/[-–]/).map(Number);
      if (to - from > 30) continue; // 範囲が広すぎるものは、文献番号ではない可能性が高い
      for (let number = from; number <= to; number += 1) numbers.add(number);
    }
  }
  return [...numbers];
}

/**
 * 選んだ範囲の端が文献番号の途中にかかっているとき、番号全体が入る位置を返す（[1|9] → [19]|）。
 * @param {'start'|'end'} side
 */
export function snapToCitation(text, offset, side) {
  for (const match of text.matchAll(CITATION)) {
    const end = match.index + match[0].length;
    if (match.index < offset && offset < end) return side === 'start' ? match.index : end;
  }
  return offset;
}

/**
 * 論文全体の行から、文献一覧を組み立てる。[1] から番号が続くところを一覧とみなす。
 * @param {Array<Array<{text: string, quad: number[][], isOcr: boolean, isPending?: boolean}>>} pages ページごとの、読む順に並んだ行
 *   isPending：OCR を待っているページの行。日本語が抜けているので、番号の並びを知るためだけに使う
 * @returns {Map<number, {text: string, isOcr: boolean}>}
 */
export function buildReferenceList(pages) {
  const lines = flattenLines(pages);
  const starts = findEntryStarts(lines);
  const list = new Map();
  if (starts.length < 2) return list;

  const bodies = starts.map(({ index }, i) => collectEntry(lines, index, starts[i + 1]?.index ?? null));
  // 2行目以降を字下げする書き方なら、最後の文献のあとに続く別の文章（著者紹介など）を除ける
  const indents = bodies.slice(0, -1)
    .filter((body) => body.length > 1 && Math.abs(body[1].x1 - body[0].x1) < 0.1)
    .map((body) => body[1].x1 - body[0].x1)
    .sort((a, b) => a - b);
  const indent = indents[Math.floor(indents.length / 2)] ?? 0;
  const last = bodies.at(-1);
  const end = last.findIndex((line, i) =>
    i > 0 && (RECEIVED_DATE.test(line.text) || (indent > 0.008 && line.x1 <= last[0].x1 + indent / 2)));
  if (end > 0) last.length = end;

  starts.forEach(({ number }, i) => {
    // 次の番号が抜けていると、別の文献の文章が混ざっているおそれがあるので使わない
    if (i + 1 < starts.length && starts[i + 1].number !== number + 1) return;
    if (bodies[i].some((line) => line.isPending)) return;
    const text = joinWrappedLines(bodies[i].map((line) => line.text.trim()).join('\n')).replace(ENTRY_START, '').replace(/\s+/g, ' ').trim();
    if (/\p{L}{2}/u.test(text)) list.set(number, { text, isOcr: bodies[i].some((line) => line.isOcr) });
  });
  return list;
}

/** 文献一覧があるページの番号（0から数える）。先に読み取るページを決めるために使う */
export function findReferencePages(pages) {
  const lines = flattenLines(pages);
  const starts = findEntryStarts(lines);
  return new Set(starts.length < 3 ? [] : starts.map(({ index }) => lines[index].pageIndex));
}

function flattenLines(pages) {
  return pages
    .flatMap((page, pageIndex) => page.map((line) => ({ ...line, pageIndex, ...quadBounds(line.quad) })))
    .filter((line) => !isPageNumber(line));
}

/** ページの上端・下端にある、数字だけの行 */
function isPageNumber({ text, y1, y2 }) {
  return (y1 > 0.9 || y2 < 0.1) && /^[^\p{L}\p{N}]*\d{1,5}[^\p{L}\p{N}]*$/u.test(text) && !/^\s*\[/.test(text);
}

/** 番号が [1] から順に増えていく行を探す。いくつもあれば、いちばん長く続くもの（同じなら後ろ）を選ぶ */
function findEntryStarts(lines) {
  const candidates = lines.flatMap((line, index) => {
    const match = line.text.match(ENTRY_START);
    return match ? [{ index, number: Number(match[1]) }] : [];
  });
  let best = [];
  candidates.forEach((first, position) => {
    if (first.number !== 1) return;
    const chain = [first];
    for (const candidate of candidates.slice(position + 1)) {
      const step = candidate.number - chain.at(-1).number;
      if (step >= 1 && step <= 3) chain.push(candidate); // 読み落としは2つまで許す
    }
    if (chain.length >= best.length) best = chain;
  });
  return best;
}

/** 1件分の行を集める。段やページをまたぐときは、次の番号のすぐ上に続く行も加える */
function collectEntry(lines, startIndex, nextIndex) {
  const start = lines[startIndex];
  const body = [start];
  for (let i = startIndex + 1; i < (nextIndex ?? lines.length); i += 1) {
    if (!isNextLine(body.at(-1), lines[i], start.x1)) break;
    body.push(lines[i]);
  }
  if (nextIndex === null) return body;

  const next = lines[nextIndex];
  const isSameColumn = next.pageIndex === start.pageIndex && Math.abs(next.x1 - start.x1) < 0.1;
  if (isSameColumn) return body;
  const continued = [];
  for (let i = nextIndex - 1; i >= startIndex + body.length; i -= 1) {
    if (!isNextLine(lines[i], continued[0] ?? next, next.x1) || lines[i].x1 < next.x1 - 0.015) break;
    continued.unshift(lines[i]);
  }
  return [...body, ...continued];
}

/** 同じ段の、すぐ下の行か */
function isNextLine(line, next, columnLeft) {
  const height = Math.max(line.y2 - line.y1, 0.008);
  const isAligned = next.x1 >= columnLeft - 0.015;
  const sameRow = Math.abs(next.y1 - line.y1) < height * 0.5;
  return (
    next.pageIndex === line.pageIndex && isAligned &&
    (sameRow ? next.x1 - line.x2 < 0.05 : next.x1 <= columnLeft + 0.1 && next.y1 > line.y1 && next.y1 - line.y1 < height * 2.2)
  );
}

/**
 * 文章に出てくる文献番号ごとに、文献一覧の中身を返す。
 * @param {{list: Map, isComplete: boolean}} references isComplete：すべてのページの文字がそろっているか
 * @returns {Array<{number: number, text: string|null, isOcr: boolean, message: string|null}>}
 */
export function findReferences(text, { list, isComplete }) {
  return citationNumbers(joinWrappedLines(text)).map((number) => {
    const found = list.get(number);
    if (found) return { number, ...found, message: null };
    const message = isComplete ? '文献一覧から見つかりませんでした' : '文献のページの文字を、まだ読み取り終えていません';
    return { number, text: null, isOcr: false, message };
  });
}
