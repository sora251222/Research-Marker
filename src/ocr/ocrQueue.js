// 開いている論文のうち、文字を選べないページを順番に OCR で読み取る
//   対象：文字情報のないページ（スキャン・画像）と、日本語の論文なのに日本語の文字を取り出せないページ
//   順番：今見ているページ → 文献一覧のページ → 今見ているページの続き → …。1ページごとに保存し、次に開いたときは続きから始める

import { createOcrEngine, OCR_ENGINE } from './engine.js';
import { orderLines, preferPdfText, fixCitationNumbers, groupPdfLines, hasJapaneseLines } from './layout.js';
import { collectKanaSizes, fixSmallKana } from './smallKana.js';
import { listOcrResults, saveOcrResult, OCR_FORMAT, OCR_FORMAT_WITHOUT_KANA } from '../storage/ocrRepository.js';
import { OPS } from 'pdfjs-dist';
import { resolveLanguage } from '../citation/vancouver.js';
import { findReferencePages } from '../citation/references.js';
import { japaneseRatio } from '../utils/japanese.js';

const RENDER_SCALE = 300 / 72; // 300dpi で描く（PDF の1ポイント = 1/72 インチ）。200dpi では細い線が消え、仮名の大きさを測り間違える
const MAX_IMAGE_SIDE = 3500; // 画像の長い辺の上限（メモリ不足を防ぐ）
// 1ページ目の図形の座標がこれより多ければ、文字が図形として入っている可能性がある（実例のPDFは約33万）
const OUTLINE_COORDINATES = 100000;

/**
 * @param {object} options
 * @param {object} options.bundle 論文とページ
 * @param {object|null} options.pdfDocument PDF.js の文書（画像の論文なら null）
 * @param {(fileId: string) => Promise<Blob>} options.getFileBlob
 * @param {() => number} options.getPageIndex 今見ているページ（0から数える）
 * @param {boolean} options.autoStart false なら、利用者がボタンを押すまで始めない（スマートフォン）
 * @param {() => void} options.onUpdate 状態が変わったときに呼ぶ
 */
export function createOcrQueue({ bundle, pdfDocument, getFileBlob, getPageIndex, autoStart, onUpdate }) {
  const { pages } = bundle;
  const results = new Map(); // ページID → 保存した結果
  const unmeasured = new Map(); // ページID → 仮名の大きさをまだ測っていない、前の形の結果
  const pdfTexts = new Map(); // ページID → PDF に記録されている文字と位置
  const displayLines = new Map(); // ページID → 画面で使う行（保存した結果の読み間違いを直したもの）
  let kanaSizes = null; // 論文全体から求めた、仮名の標準の大きさ
  const lacksJapanese = new Map(); // ページID → 日本語の文字を取り出せないか
  let paper = bundle.paper;
  let trialPage = null; // 言語が分からない論文で、日本語かどうかを確かめるために読み取るページ
  let isAllowed = autoStart;
  let isStopped = false;
  let isRunning = false;
  let isReady = false;
  let failure = null;
  let engine = null;

  const isJapanesePaper = () =>
    resolveLanguage(paper).value === 'ja' || (trialPage && hasJapaneseLines(results.get(trialPage.id)?.lines ?? []));
  const isTarget = (page) =>
    page.textStatus !== 'has-text' || (lacksJapanese.get(page.id) === true && (page === trialPage || isJapanesePaper()));
  const remaining = () => pages.filter((page) => isTarget(page) && !results.has(page.id));

  /** OCR を待っていて、まだ文字がそろっていないページか（日本語の論文かどうかを確かめている間も含む） */
  const isPending = (page) =>
    !isReady ||
    (!results.has(page.id) &&
      (isTarget(page) || (lacksJapanese.get(page.id) === true && trialPage !== null && !results.has(trialPage.id))));

  async function prepare() {
    try {
      for (const result of await listOcrResults(paper.id)) {
        if (result.format === OCR_FORMAT) results.set(result.pageId, result);
        if (result.format === OCR_FORMAT_WITHOUT_KANA) unmeasured.set(result.pageId, result);
      }
      for (const page of pages) {
        if (isStopped) return;
        if (page.textStatus === 'has-text') {
          const pdfItems = await readPdfItems(await pdfDocument.getPage(page.sourceIndex));
          pdfTexts.set(page.id, pdfItems);
          lacksJapanese.set(page.id, japaneseRatio(pdfItems.map((item) => item.text).join('')) < 0.02);
        }
      }
      const [first] = pages;
      if (lacksJapanese.get(first.id) && !paper.language && (await hasOutlinedText(first))) trialPage = first;
    } catch (error) {
      failure = error?.message ?? '原因不明のエラー';
    }
    if (isStopped) return;
    isReady = true;
    onUpdate();
    run();
  }

  async function run() {
    if (!isReady || isRunning || isStopped || !isAllowed || failure) return;
    isRunning = true;
    onUpdate();
    try {
      for (let page = nextPage(); page && !isStopped; page = nextPage()) {
        const image = await readPage(page);
        if (isStopped) return;
        engine ??= createOcrEngine();
        const known = unmeasured.get(page.id);
        const lines = known ? await engine.measure(image, known.lines) : orderLines(await engine.recognize(image));
        const saved = await saveOcrResult({
          pageId: page.id, paperId: paper.id, engine: known?.engine ?? OCR_ENGINE, format: OCR_FORMAT,
          lines, // 読み取ったまま保存する
          createdAt: new Date().toISOString(),
        });
        results.set(page.id, saved);
        // 比べる文字が増えたので、読み終えたページも直し直す
        displayLines.clear();
        kanaSizes = null;
        if (!isStopped) onUpdate();
      }
    } catch (error) {
      if (!isStopped) {
        console.error('OCR に失敗しました', error);
        failure = error?.message ?? '原因不明のエラー';
      }
    } finally {
      isRunning = false;
      engine?.dispose(); // 読み取りが終わったら、使っていたメモリを解放する
      engine = null;
      if (!isStopped) onUpdate();
    }
  }

  /** ページに図形が極端に多いか（文字を図形に変えた PDF を見分ける） */
  async function hasOutlinedText(page) {
    const { fnArray, argsArray } = await (await pdfDocument.getPage(page.sourceIndex)).getOperatorList();
    let coordinates = 0;
    fnArray.forEach((operator, index) => {
      if (operator === OPS.constructPath) coordinates += argsArray[index][1]?.[0]?.length ?? 0;
    });
    return coordinates > OUTLINE_COORDINATES;
  }

  function nextPage() {
    const waiting = remaining();
    const referencePages = findReferencePages(getPageLines());
    return (
      waiting.find((page) => page.orderIndex === getPageIndex()) ??
      waiting.find((page) => referencePages.has(pages.indexOf(page))) ??
      waiting.find((page) => page.orderIndex >= getPageIndex()) ??
      waiting[0]
    );
  }

  /** ページごとの、読む順に並んだ行。OCR を待っているページは、PDF に残っている文字に isPending を付ける */
  function getPageLines() {
    return pages.map((page) => {
      const { lines } = getState(page);
      if (lines) return lines.map((line) => ({ ...line, isOcr: !line.isPdfText }));
      return groupPdfLines(pdfTexts.get(page.id) ?? []).map((line) => ({ ...line, isOcr: false, isPending: isPending(page) }));
    });
  }

  /** ページの状態。source：'ocr' なら読み取った文字を使う */
  function getState(page) {
    if (isReady && results.has(page.id)) {
      const lines = getLines(page);
      const isUseful = page.textStatus === 'has-text' ? hasJapaneseLines(lines) : lines.length > 0;
      return { status: isUseful ? 'done' : 'empty', lines: isUseful ? lines : null };
    }
    if (!isTarget(page)) return { status: 'none', lines: null };
    if (failure) return { status: 'failed', message: failure, lines: null };
    return { status: isAllowed ? 'running' : 'paused', remaining: remaining().length, lines: null };
  }

  /** ページを、読み取り用の画像にする */
  async function readPage(page) {
    if (page.kind !== 'pdf') {
      const bitmap = await createImageBitmap(await getFileBlob(page.sourceFileId)); // 写真の向きも反映される
      const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
      const context = createContext(bitmap.width * scale, bitmap.height * scale);
      context.drawImage(bitmap, 0, 0, context.canvas.width, context.canvas.height);
      bitmap.close();
      return takeImage(context);
    }
    const pdfPage = await pdfDocument.getPage(page.sourceIndex);
    const base = pdfPage.getViewport({ scale: 1 });
    const viewport = pdfPage.getViewport({ scale: Math.min(RENDER_SCALE, MAX_IMAGE_SIDE / Math.max(base.width, base.height)) });
    const context = createContext(viewport.width, viewport.height);
    await pdfPage.render({ canvas: context.canvas, viewport }).promise;
    return takeImage(context);
  }

  /** 画面で使う行。保存した結果は変えず、使うときに小さい仮名を直し、英数字の行と文献番号を PDF の文字で補う */
  function getLines(page) {
    if (!displayLines.has(page.id)) {
      const pdfItems = pdfTexts.get(page.id) ?? [];
      kanaSizes ??= collectKanaSizes([...results.values()].flatMap((result) => result.lines));
      const lines = results.get(page.id).lines.map((line) => fixSmallKana(line, kanaSizes));
      displayLines.set(page.id, fixCitationNumbers(preferPdfText(lines, pdfItems), pdfItems));
    }
    return displayLines.get(page.id);
  }

  prepare();

  return {
    getState,
    /**
     * 論文全体の行（読む順）。文献一覧を探すために使う。
     * isComplete：読み取りを待っているページがないか
     */
    getTextLines() {
      return { pageLines: getPageLines(), isComplete: isReady && remaining().length === 0 };
    },
    /** 論文の言語が変わったときなど、対象のページを選び直す */
    updatePaper(nextPaper) {
      paper = nextPaper;
      run();
    },
    /** 利用者がボタンを押したとき（スマートフォンでの開始・失敗したあとのやり直し） */
    start() {
      isAllowed = true;
      failure = null;
      run();
      onUpdate();
    },
    stop() {
      isStopped = true;
      engine?.dispose();
    },
  };
}

/** PDF に記録されている文字と、その位置（x・y は中心。ページ正規化座標） */
async function readPdfItems(pdfPage) {
  const base = pdfPage.getViewport({ scale: 1 });
  const { items } = await pdfPage.getTextContent();
  return items.filter((item) => item.str).map((item) => {
    const [x, y] = base.convertToViewportPoint(item.transform[4] + item.width / 2, item.transform[5] + item.height / 3);
    const [left, baseline] = base.convertToViewportPoint(item.transform[4], item.transform[5]);
    return {
      text: item.str,
      x: x / base.width,
      y: y / base.height,
      x1: left / base.width,
      x2: (left + item.width) / base.width,
      y1: (baseline - item.height) / base.height,
      y2: (baseline + item.height * 0.2) / base.height,
      em: item.height / base.width,
    };
  });
}

function createContext(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  return canvas.getContext('2d', { willReadFrequently: true });
}

function takeImage(context) {
  const { canvas } = context;
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  canvas.width = 0; // canvas のメモリをすぐに解放する
  return image;
}
