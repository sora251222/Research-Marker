// OCR の結果の読み書き（IndexedDB 版）。読み取ったままの記録なので、書き換えも削除もしない。
// 記録の形を変えて読み取り直したときも、前の結果を previous に残す。

import { runTransaction, requestToPromise } from './db.js';

/**
 * 記録の形の番号。3：読み取ったままの行に、仮名の大きさ（kana）を添える
 * 2 は仮名の大きさがないだけなので、文字は読み取り直さずに使う。1 は、一部を PDF の文字に置き換えて保存していた
 */
export const OCR_FORMAT = 3;
export const OCR_FORMAT_WITHOUT_KANA = 2;

/** 論文のページごとの OCR の結果を返す */
export async function listOcrResults(paperId) {
  return runTransaction(['ocrResults'], 'readonly', ({ ocrResults }) =>
    requestToPromise(ocrResults.index('paperId').getAll(paperId))
  );
}

/**
 * 1ページ分の結果を保存する。同じ形の結果がすでにあれば（別のタブで先に終わった場合など）、そちらを残して返す。
 * @param {{pageId: string, paperId: string, engine: string, lines: object[], createdAt: string}} result
 */
export async function saveOcrResult(result) {
  return runTransaction(['ocrResults'], 'readwrite', async ({ ocrResults }) => {
    const existing = await requestToPromise(ocrResults.get(result.pageId));
    if (existing?.format === result.format) return existing;
    const next = existing ? { ...result, previous: existing } : result;
    ocrResults.put(next);
    return next;
  });
}
