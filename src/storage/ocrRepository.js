// OCR の結果の読み書き（IndexedDB 版）。読み取ったままの記録なので、書き換えも削除もしない。

import { runTransaction, requestToPromise } from './db.js';

/** 論文のページごとの OCR の結果を返す */
export async function listOcrResults(paperId) {
  return runTransaction(['ocrResults'], 'readonly', ({ ocrResults }) =>
    requestToPromise(ocrResults.index('paperId').getAll(paperId))
  );
}

/**
 * 1ページ分の結果を保存する。すでにあれば（別のタブで先に終わった場合など）、そちらを残して返す。
 * @param {{pageId: string, paperId: string, engine: string, lines: object[], createdAt: string}} result
 */
export async function saveOcrResult(result) {
  return runTransaction(['ocrResults'], 'readwrite', async ({ ocrResults }) => {
    const existing = await requestToPromise(ocrResults.get(result.pageId));
    if (existing) return existing;
    ocrResults.add(result);
    return result;
  });
}
