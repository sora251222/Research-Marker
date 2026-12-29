// OCR の本体（Web Worker：画面を止めないよう、裏側で動く）
// ページの画像を受け取り、行ごとの文字と位置を返す。画像も結果も外部には送らない。

import { PaddleOCR } from '@paddleocr/paddleocr-js';
// 下の2つは PaddleOCR.js と一緒に入る部品（版は package-lock.json で固定）
import openCv from '@techstark/opencv-js';
import { measureKana } from './smallKana.js';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm?url';

const DET_MODEL = 'PP-OCRv6_small_det';
const REC_MODEL = 'PP-OCRv6_small_rec';
// 文字の場所を探すときの、画像の長い辺の上限（A4 で約200dpi。文字を読むときは元の画像を使う）
const DETECTION_MAX_SIDE = 2400;

let ocrPromise = null;

function prepare(modelBase) {
  ocrPromise ??= PaddleOCR.create({
    textDetectionModelName: DET_MODEL,
    textRecognitionModelName: REC_MODEL,
    textDetectionModelAsset: { url: `${modelBase}${DET_MODEL}.tar` },
    textRecognitionModelAsset: { url: `${modelBase}${REC_MODEL}.tar` },
    ortOptions: {
      backend: 'auto', // 使えれば GPU、使えなければ CPU で計算する
      wasmPaths: { wasm: new URL(wasmUrl, self.location.href).href }, // 指定しないと外部のサイトから読み込んでしまう
    },
  });
  return ocrPromise;
}

/** 大小のある仮名の大きさを、行ごとに加える（「ェ」と「エ」などの読み間違いを、あとで直すため） */
function addKanaSizes(image, lines) {
  const sizes = measureKana(image, lines);
  return lines.map((line, i) => (sizes[i].length > 0 ? { ...line, kana: sizes[i] } : line));
}

// knownLines：読み取り済みの行。あれば、文字は読み取らず、大きさだけを測る
self.onmessage = async ({ data: { id, modelBase, image, knownLines } }) => {
  let mat;
  try {
    if (knownLines) {
      self.postMessage({ id, lines: addKanaSizes(image, knownLines) });
      return;
    }
    const ocr = await prepare(modelBase);
    const cv = openCv instanceof Promise ? await openCv : openCv; // prepare のあとなので準備は終わっている
    mat = cv.matFromImageData(image);
    const [result] = await ocr.predict(mat, { textDetLimitSideLen: DETECTION_MAX_SIDE, textDetLimitType: 'max' });
    const toPoint = (point) => [(point.x ?? point[0]) / image.width, (point.y ?? point[1]) / image.height];
    const lines = result.items
      .filter((item) => item.text.trim())
      .map((item) => ({ text: item.text, score: item.score, quad: Array.from(item.poly, toPoint) }));
    self.postMessage({ id, lines: addKanaSizes(image, lines) });
  } catch (error) {
    self.postMessage({ id, error: error?.message ?? String(error) });
  } finally {
    mat?.delete();
  }
};
