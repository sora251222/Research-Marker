// 「ェ」と「エ」、「っ」と「つ」のように、形が同じで大きさだけが違う文字の読み間違いを直す
//   1. measureKana：ページの画像で、文字の大きさを測る（読み取った記録と一緒に保存する）
//   2. fixSmallKana：同じ論文の中の、同じ文字の大きさと比べて直す
// 大きさの基準は字体によって違うため、決まった数字とは比べない。はっきりしないときは変えない。

import { quadBounds } from '../highlights/geometry.js';

// 「ぁ」などのひらがなの小さい母音は、論文にはほとんど出ないので対象にしない
const SMALL = 'っゃゅょァィゥェォッャュョ';
const LARGE = 'つやゆよアイウエオツヤユヨ';
const PARTNER = new Map([...SMALL].flatMap((small, i) => [[small, LARGE[i]], [LARGE[i], small]]));

const MIN_SAMPLES = 3; // 比べる相手として必要な文字の数
// 同じ字体の、小さい字と大きい字の大きさの比（小÷大）の範囲。ここから外れるものは、測り間違いとみなして変えない
const SMALL_TO_LARGE = [0.74, 0.89];
const ABOUT_SAME = 0.07;

const MAX_PARTS = 5; // 1文字を作る、離れた部品の数の上限（「い」は2つ）
const MAX_JOINED = 6; // つながって1つの部品になった英数字の、文字数の上限
const MAX_CHAR_WIDTH = 1.15; // 1文字の幅の上限（全角1文字の大きさを1とする）
const MAX_AVERAGE_COST = 0.06; // 文字の区切りがこれより不自然なら、その行は測らない

// ---------- 1. 測る ----------

/**
 * 行ごとに、大小のある仮名の大きさを測る。測れない行は空の配列にする。
 * @param {{data: Uint8ClampedArray, width: number, height: number}} image ページの画像
 * @param {Array<{text: string, quad: number[][]}>} lines
 * @returns {Array<Array<[number, number]>>} 行ごとの [文字の位置, 大きさ（幅＋高さ。全角1文字を1とする）]
 */
export function measureKana(image, lines) {
  return lines.map((line) => {
    if (![...line.text].some((char) => PARTNER.has(char))) return [];
    const parts = findParts(image, line.quad);
    const chars = Array.from(line.text.matchAll(/\S/gu), ({ 0: char, index }) => ({ char, index }));
    const boxes = parts && splitIntoChars(parts, chars);
    if (!boxes) return [];
    return chars.flatMap(({ char, index }, i) => (PARTNER.has(char) ? [[index, Math.round(boxes[i] * 100) / 100]] : []));
  });
}

/** 行の画像を、縦のすき間で区切った部品に分ける。大きさは全角1文字を1とする */
function findParts(image, quad) {
  const [topLeft, topRight] = quad;
  const bounds = quadBounds(quad);
  const left = Math.max(0, Math.floor(bounds.x1 * image.width));
  const right = Math.min(image.width, Math.ceil(bounds.x2 * image.width));
  const top = Math.max(0, Math.floor(bounds.y1 * image.height));
  const bottom = Math.min(image.height, Math.ceil(bounds.y2 * image.height));
  const height = bottom - top;
  const tilt = Math.abs(topRight[1] - topLeft[1]) * image.height;
  if (right - left < height || tilt > height * 0.2) return null; // 縦書きや、傾いた行は測らない

  const threshold = inkThreshold(image, left, right, top, bottom);
  const parts = [];
  let part = null;
  for (let x = left; x < right; x += 1) {
    let first = -1;
    let last = -1;
    for (let y = top; y < bottom; y += 1) {
      if (brightness(image, x, y) >= threshold) continue;
      if (first < 0) first = y;
      last = y;
    }
    if (first < 0) {
      part = null;
    } else if (part) {
      part.x2 = x + 1;
      part.y1 = Math.min(part.y1, first);
      part.y2 = Math.max(part.y2, last + 1);
    } else {
      part = { x1: x, x2: x + 1, y1: first, y2: last + 1 };
      parts.push(part);
    }
  }
  if (parts.length === 0) return null;

  // 背の高い部品（漢字など）の高さは、全角1文字の約0.92倍
  const heights = parts.map((item) => item.y2 - item.y1).sort((a, b) => b - a);
  const em = heights[Math.floor(heights.length * 0.15)] / 0.92;
  return parts.map((item) => ({ x1: item.x1 / em, x2: item.x2 / em, y1: item.y1 / em, y2: item.y2 / em }));
}

const brightness = ({ data, width }, x, y) => data[(y * width + x) * 4 + 1];

/** 文字とみなす明るさの境目。紙の色が白くない写真でも測れるよう、行の中の明暗から決める */
function inkThreshold(image, left, right, top, bottom) {
  let darkest = 255;
  let brightest = 0;
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const value = brightness(image, x, y);
      if (value < darkest) darkest = value;
      if (value > brightest) brightest = value;
    }
  }
  return darkest + (brightest - darkest) * 0.67;
}

/** 部品を左から順に文字へ割り当て、文字ごとの大きさを返す。文字の幅の目安にいちばん合う分け方を選ぶ */
function splitIntoChars(parts, chars) {
  const table = () => Array.from({ length: chars.length + 1 }, () => new Float64Array(parts.length + 1).fill(Infinity));
  const costs = table(); // costs[i][j]：左から i 文字を、j 個の部品に割り当てたときの不自然さ
  const partCounts = table(); // そのとき、最後に割り当てた部品の数
  const charCounts = table(); // そのとき、最後に割り当てた文字の数（英数字がつながっているときだけ2以上）
  const isHalfWidth = chars.map(({ char }) => /[ -~]/.test(char));
  const update = (i, end, charCount, partCount, difference) => {
    const cost = costs[i - charCount][end - partCount] + difference ** 2;
    if (cost >= costs[i][end]) return;
    costs[i][end] = cost;
    partCounts[i][end] = partCount;
    charCounts[i][end] = charCount;
  };

  costs[0][0] = 0;
  for (let i = 1; i <= chars.length; i += 1) {
    const expected = expectedWidth(chars[i - 1].char);
    for (let end = 1; end <= parts.length; end += 1) {
      for (let count = 1; count <= MAX_PARTS && count <= end; count += 1) {
        const width = parts[end - 1].x2 - parts[end - count].x1;
        if (width > MAX_CHAR_WIDTH) break;
        update(i, end, 1, count, width - expected);
      }
      const width = parts[end - 1].x2 - parts[end - 1].x1;
      for (let count = 2; count <= MAX_JOINED && count <= i && isHalfWidth[i - 1] && isHalfWidth[i - count]; count += 1) {
        update(i, end, count, 1, width - count * 0.45);
      }
    }
  }
  if (!(costs[chars.length][parts.length] / chars.length <= MAX_AVERAGE_COST)) return null;

  const sizes = [];
  for (let i = chars.length, end = parts.length; i > 0; ) {
    const group = parts.slice(end - partCounts[i][end], end);
    const width = group.at(-1).x2 - group[0].x1;
    const height = Math.max(...group.map((item) => item.y2)) - Math.min(...group.map((item) => item.y1));
    sizes[i - 1] = width + height;
    i -= charCounts[i][end];
    end -= group.length;
  }
  return sizes;
}

function expectedWidth(char) {
  if (/[,.，．、。:;：；・'"!|l1iIj[\]()（）]/.test(char)) return 0.25;
  if (/[ -~]/.test(char)) return 0.5;
  return SMALL.includes(char) ? 0.6 : 0.85;
}

// ---------- 2. 直す ----------

/**
 * 論文全体の行から、文字ごとの標準の大きさ（中央値）を求める。
 * @param {Array<{text: string, kana?: Array<[number, number]>}>} lines
 * @returns {Map<string, number>}
 */
export function collectKanaSizes(lines) {
  const samples = new Map();
  for (const { text, kana = [] } of lines) {
    for (const [index, size] of kana) {
      if (!samples.has(text[index])) samples.set(text[index], []);
      samples.get(text[index]).push(size);
    }
  }
  return new Map([...samples]
    .filter(([, sizes]) => sizes.length >= MIN_SAMPLES)
    .map(([char, sizes]) => [char, sizes.sort((a, b) => a - b)[Math.floor(sizes.length / 2)]]));
}

/** 大きさが合わない仮名を、大小が逆の文字に直した行を返す（元の行は変えない） */
export function fixSmallKana(line, typicalSizes) {
  const { text, kana = [] } = line;
  const chars = text.split('');
  let isFixed = false;
  kana.forEach(([index, rawSize], position) => {
    const char = text[index];
    const own = typicalSizes.get(char);
    const other = typicalSizes.get(PARTNER.get(char));
    if (own === undefined && other === undefined) return;
    const size = rawSize / lineScale(kana.toSpliced(position, 1), text, typicalSizes);
    // 比べられる相手すべてで、逆の文字だとはっきりしているときだけ直す
    const ratio = SMALL.includes(char) ? own / size : size / own;
    const differsFromOwn = own === undefined || (ratio >= SMALL_TO_LARGE[0] && ratio <= SMALL_TO_LARGE[1]);
    const matchesOther = other === undefined || Math.abs(size / other - 1) <= ABOUT_SAME;
    if (!differsFromOwn || !matchesOther) return;
    chars[index] = PARTNER.get(char);
    isFixed = true;
  });
  return isFixed ? { ...line, text: chars.join('') } : line;
}

/** その行の文字が、全体に大きめ・小さめに測られていないか。ほかの仮名の、標準との比の中央値（2つ未満なら 1） */
function lineScale(kana, text, typicalSizes) {
  const ratios = kana
    .filter(([index]) => typicalSizes.has(text[index]))
    .map(([index, size]) => size / typicalSizes.get(text[index]))
    .sort((a, b) => a - b);
  return ratios.length < 2 ? 1 : ratios[Math.floor((ratios.length - 1) / 2)];
}
