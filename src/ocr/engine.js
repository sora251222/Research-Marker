// OCR の本体（ocrWorker.js）への窓口

/** 結果と一緒に記録する、読み取りに使ったものの名前 */
export const OCR_ENGINE = 'PP-OCRv6_small（PaddleOCR.js 0.4.2）';

/** OCR を使い始める。使い終わったら dispose で止めて、メモリを解放する */
export function createOcrEngine() {
  const worker = new Worker(new URL('./ocrWorker.js', import.meta.url), { type: 'module' });
  const modelBase = new URL(`${import.meta.env.BASE_URL}ocr/`, document.baseURI).href;
  const waiting = new Map(); // 依頼の番号 → 結果を待っている処理
  let nextId = 0;

  const failAll = (error) => {
    waiting.forEach(({ reject }) => reject(error));
    waiting.clear();
  };
  worker.onmessage = ({ data }) => {
    const task = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) task?.reject(new Error(data.error));
    else task?.resolve(data.lines);
  };
  worker.onerror = (event) => failAll(new Error(event.message || 'OCR を起動できませんでした'));

  return {
    /**
     * 1ページ分の画像から文字を読み取る。
     * @param {ImageData} image
     * @returns {Promise<Array<{text: string, score: number, quad: number[][]}>>} 位置はページ正規化座標
     */
    recognize(image) {
      return new Promise((resolve, reject) => {
        const id = (nextId += 1);
        waiting.set(id, { resolve, reject });
        worker.postMessage({ id, modelBase, image }, [image.data.buffer]);
      });
    },
    dispose() {
      worker.terminate();
      failAll(new Error('読み取りを中止しました'));
    },
  };
}
