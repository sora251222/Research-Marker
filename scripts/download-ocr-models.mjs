// OCR（画像から文字を読み取る機能）の学習済みデータを public/ocr/ に用意する。
//   PP-OCRv6_small_det … 文字のある場所を探すデータ
//   PP-OCRv6_small_rec … 文字を読み取るデータ
// 配布元：PaddleOCR（Apache License 2.0）https://github.com/PaddlePaddle/PaddleOCR
// 論文を開いた人のブラウザが外部に接続しなくて済むよう、アプリと同じ場所から配信する。
// npm run dev / npm run build の直前に自動で実行され、すでにあれば何もしない。大きいため Git には記録しない。

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SOURCE = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0';
// 内容が変わったり壊れたりしていないかを確かめるための値（SHA-256）
const MODELS = [
  ['PP-OCRv6_small_det', 'd218f6fbf0f1c23d2161bd6ac7f5eaa6104fa89955c09290497e31008e2618e4'],
  ['PP-OCRv6_small_rec', 'd267ab077a44a0eedb1ea8f8c542d263f211de8e9d7a029bf9fcfff7e5a88fb1'],
];
// 公開用（build）では、足りないまま公開しないよう失敗にする。開発用（dev）では、OCR なしで起動を続ける
const isRequired = process.argv.includes('--required');

const targetRoot = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'public', 'ocr');
const isValid = (bytes, sha256) => createHash('sha256').update(bytes).digest('hex') === sha256;

mkdirSync(targetRoot, { recursive: true });
try {
  await Promise.all(MODELS.map(async ([name, sha256]) => {
    const target = path.join(targetRoot, `${name}.tar`);
    if (existsSync(target) && isValid(readFileSync(target), sha256)) return;
    console.log(`OCR のデータをダウンロードしています：${name}`);
    const response = await fetch(`${SOURCE}/${name}_onnx_infer.tar`, { signal: AbortSignal.timeout(180000) });
    if (!response.ok) throw new Error(`${name}：応答 ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!isValid(bytes, sha256)) throw new Error(`${name}：内容が想定と違うため、使いません`);
    writeFileSync(target, bytes);
  }));
  console.log('OCR のデータを確認しました（public/ocr/）。');
} catch (error) {
  console.error(`OCR のデータを用意できませんでした（${error.message}）。インターネット接続を確認して、もう一度実行してください。`);
  if (isRequired) process.exit(1);
}
