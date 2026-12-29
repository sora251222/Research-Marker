// OCR で読み取った文字を、ページの上に透明に重ねる（PDF.js のテキストレイヤーと同じ役割）

const FONT = '"Yu Gothic", "Hiragino Sans", "Noto Sans JP", sans-serif';
const LINE_TO_FONT = 0.8; // 読み取った行の枠は、文字より少し大きい

let measureContext = null;

/**
 * 行ごとに透明な文字を置いた要素を作る。文字ごとの位置は分からないため、行の幅に合わせて伸び縮みさせる。
 * @param {Array<{text: string, quad: number[][]}>} lines 読む順番に並んだ行（位置はページ正規化座標）
 */
export function createOcrTextLayer(lines, { width, height }) {
  measureContext ??= document.createElement('canvas').getContext('2d');
  const layer = document.createElement('div');
  layer.className = 'textLayer';
  layer.dataset.source = 'ocr';

  for (const { text, quad } of lines) {
    const [topLeft, topRight, , bottomLeft] = quad.map(([x, y]) => [x * width, y * height]);
    const lineWidth = Math.hypot(topRight[0] - topLeft[0], topRight[1] - topLeft[1]);
    const lineHeight = Math.hypot(bottomLeft[0] - topLeft[0], bottomLeft[1] - topLeft[1]);
    const angle = Math.atan2(topRight[1] - topLeft[1], topRight[0] - topLeft[0]);
    const fontSize = lineHeight * LINE_TO_FONT;
    measureContext.font = `${fontSize}px ${FONT}`;
    const textWidth = measureContext.measureText(text).width || 1;

    const span = document.createElement('span');
    span.textContent = text;
    span.style.left = `${topLeft[0]}px`;
    span.style.top = `${topLeft[1] + (lineHeight - fontSize) / 2}px`;
    span.style.font = `${fontSize}px/1 ${FONT}`;
    span.style.transform = `rotate(${angle}rad) scaleX(${lineWidth / textWidth})`;
    layer.append(span, document.createElement('br')); // br：コピーしたときに行が分かれるようにする
  }
  return layer;
}
