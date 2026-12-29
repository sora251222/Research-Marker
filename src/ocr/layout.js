// OCR の結果を整える（画面に依存しない純粋な関数）

import { compactForMatch, japaneseRatio } from '../utils/japanese.js';
import { quadBounds, rectToQuad } from '../highlights/geometry.js';

/**
 * 行を読む順番に並べる。文字をなぞって選ぶとき、左右の段が混ざらないようにするため。
 * 2段組みなら、段をまたぐ行（題名・ページ番号など）で区切り、その間は左の段 → 右の段の順にする。
 * @param {Array<{quad: number[][]}>} lines
 */
export function orderLines(lines) {
  const boxes = lines.map((line) => ({ line, ...quadBounds(line.quad) }));
  const gutter = findGutter(boxes);
  if (gutter === null) return sortRows(boxes).map((box) => box.line);

  const spanning = sortRows(boxes.filter((box) => crosses(box, gutter)));
  let rest = boxes.filter((box) => !crosses(box, gutter));
  const ordered = [];
  const takeColumns = (group) => {
    ordered.push(...sortRows(group.filter((box) => box.x2 <= gutter + EDGE)));
    ordered.push(...sortRows(group.filter((box) => box.x2 > gutter + EDGE)));
  };
  for (const box of spanning) {
    takeColumns(rest.filter((other) => middle(other) < middle(box)));
    rest = rest.filter((other) => middle(other) >= middle(box));
    ordered.push(box);
  }
  takeColumns(rest);
  return ordered.map((box) => box.line);
}

const EDGE = 0.004; // 読み取った枠は文字より少し大きいので、この幅までは段をまたいだとみなさない
const middle = (box) => (box.y1 + box.y2) / 2;
const crosses = (box, x) => box.x1 < x - EDGE && box.x2 > x + EDGE;

/** 左右の段の境目（横の位置）を探す。1段組みなら null */
function findGutter(boxes) {
  let best = { count: Infinity, positions: [] };
  for (let x = 0.35; x <= 0.65; x += 0.005) {
    const count = boxes.filter((box) => crosses(box, x)).length;
    if (count < best.count) best = { count, positions: [x] };
    else if (count === best.count) best.positions.push(x);
  }
  const gutter = best.positions[Math.floor(best.positions.length / 2)];
  // 本文らしい長さの行が、左右の両方にあるときだけ2段組みとみなす（表の列と間違えないため）
  const isBody = (box) => box.x2 - box.x1 > 0.2 && !crosses(box, gutter);
  const left = boxes.filter((box) => isBody(box) && box.x2 <= gutter + EDGE).length;
  const right = boxes.filter((box) => isBody(box) && box.x1 >= gutter - EDGE).length;
  return best.count <= boxes.length * 0.25 && left >= 4 && right >= 4 ? gutter : null;
}

/** 上から順に並べる。ほぼ同じ高さのもの（表の1行など）は左から順にする */
function sortRows(boxes) {
  const rows = [];
  for (const box of [...boxes].sort((a, b) => middle(a) - middle(b))) {
    const row = rows.at(-1);
    if (row && middle(box) - middle(row[0]) < (row[0].y2 - row[0].y1) * 0.5) row.push(box);
    else rows.push([box]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x1 - b.x1));
}

/**
 * PDF に記録されている文字の部品を、行にまとめて読む順に並べる。
 * @param {Array<{text: string, x1: number, x2: number, y1: number, y2: number, em: number}>} pdfItems em：文字の大きさ（横幅の単位）
 */
export function groupPdfLines(pdfItems) {
  const groups = [];
  for (const item of pdfItems) {
    const group = groups.at(-1);
    const isSameRow = group && Math.abs(middle(item) - middle(group)) < (group.y2 - group.y1) * 0.6;
    const gap = group ? item.x1 - group.x2 : 0;
    if (isSameRow && gap > -group.em && gap < group.em * 2) {
      if (gap > group.em * 0.15 && !/\s$/.test(group.text) && !/^\s/.test(item.text)) group.text += ' ';
      group.text += item.text;
      group.x2 = Math.max(group.x2, item.x2);
    } else if (item.text.trim()) {
      groups.push({ ...item });
    }
  }
  return orderLines(groups.map((group) => ({ text: group.text.trim(), quad: rectToQuad(group) })));
}

/**
 * 日本語を含まない行は、PDF に記録されている文字があればそちらを使う（数値や英文の読み間違いを防ぐ）。
 * @param {Array<{text: string, quad: number[][]}>} lines
 * @param {Array<{text: string, x: number, y: number}>} pdfItems PDF の文字と、その中心の位置（ページ正規化座標）
 */
export function preferPdfText(lines, pdfItems) {
  return lines.map((line) => {
    if (japaneseRatio(line.text) > 0) return line;
    const { x1, y1, x2, y2 } = quadBounds(line.quad);
    const text = pdfItems
      .filter(({ x, y }) => x >= x1 && x <= x2 && y >= y1 && y <= y2)
      .map((item) => item.text)
      .join('')
      .trim();
    // 全角の読点だけが図形になっていると、PDF の文字からは抜けている。その場合は OCR の文章を使う
    if (countPunctuation(text) < countPunctuation(line.text)) return line;
    const ratio = compactForMatch(text).length / Math.max(1, compactForMatch(line.text).length);
    return ratio >= 0.8 && ratio <= 1.25 ? { ...line, text, isPdfText: true } : line;
  });
}

function countPunctuation(text) {
  return text.normalize('NFKC').match(/[,;:、]/g)?.length ?? 0;
}

const CITATION = /^(\[\d+([,\-–]\d+)*\])+$/; // [3]、[5,6]、[1][2] など
const CITATION_LIKE = /[[\]\d,\-–]*[[\]][[\]\d,\-–]*|\d+/g; // OCR が読み違えた形（[][2]、3]、4 など）も含む

/**
 * 日本語の行にある小さな文献番号を、PDF に記録されている番号に直す。
 * 位置がほぼ同じものだけを置き換え、かっこのない数字は、番号が同じときだけ置き換える（本文の数値を変えないため）。
 */
export function fixCitationNumbers(lines, pdfItems) {
  const citations = pdfItems.filter((item) => CITATION.test(item.text.trim()));
  return lines.map((line) => {
    if (line.isPdfText) return line;
    const { x1, y1, x2, y2 } = quadBounds(line.quad);
    const found = citations.filter(({ x, y }) => x >= x1 && x <= x2 && y >= y1 && y <= y2);
    let { text } = line;
    for (const item of found) {
      const citation = item.text.trim();
      const digits = citation.replace(/[[\]]/g, '');
      const total = widthOf(text);
      const nearest = [...text.matchAll(CITATION_LIKE)]
        .filter(([value]) => /[[\]]/.test(value) || value === digits)
        .map((match) => {
          const center = (widthOf(text.slice(0, match.index)) + widthOf(match[0]) / 2) / total;
          return { match, distance: Math.abs(center - (item.x - x1) / (x2 - x1)) };
        })
        .sort((a, b) => a.distance - b.distance)[0];
      if (!nearest || nearest.distance > 0.08) continue;
      const { index, 0: value } = nearest.match;
      text = text.slice(0, index) + citation + text.slice(index + value.length);
    }
    return text === line.text ? line : { ...line, text };
  });
}

/** 文字の幅の目安（半角は全角の半分） */
function widthOf(text) {
  return Array.from(text).reduce((sum, char) => sum + (/[\x20-\x7e]/.test(char) ? 0.5 : 1), 0);
}

/** 文字情報のあるページで、OCR の結果に切り替える意味があるか（日本語が読み取れたか） */
export function hasJapaneseLines(lines) {
  return lines.some((line) => line.text.length >= 4 && japaneseRatio(line.text) >= 0.3);
}
