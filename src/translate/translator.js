// 英語から日本語への翻訳（ブラウザに内蔵された Translator API を使う）
// 翻訳はこのPCの中で行われ、論文の文章を外部に送らない。初回だけ、ブラウザが翻訳用のデータをダウンロードする。

import { japaneseRatio, joinWrappedLines } from '../utils/japanese.js';

export const MAX_TRANSLATE_LENGTH = 3000; // 一度に訳せる文字数の上限

const LANGUAGES = { sourceLanguage: 'en', targetLanguage: 'ja' };

// 行末がこの語とハイフンで終わるときは、もともとハイフンのある語とみなす（cross-sectional、long-term など）
const HYPHEN_PREFIXES = new Set([
  'age', 'anti', 'cross', 'double', 'dose', 'evidence', 'follow', 'half', 'health', 'high', 'long', 'low', 'non',
  'placebo', 'post', 'pre', 'self', 'sex', 'short', 'single', 'time', 'two', 'three', 'well',
]);

/** 利用者に見せるメッセージ付きの問題 */
export class TranslateError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TranslateError';
  }
}

/** 英語の文章か（日本語がほとんどなく、英字が3文字以上ある） */
export function isEnglishText(text) {
  return japaneseRatio(text) < 0.1 && (String(text).match(/[A-Za-z]/g)?.length ?? 0) >= 3;
}

/**
 * 選んだ文章を、翻訳しやすい形にする（保存する原文には使わない）。
 * PDF では単語が行末で「symp-（改行）toms」のように分かれるので、1つの単語に戻す。
 * @param {string} text 選んだ文章
 * @param {string} pageText 同じページの文章（つないだ単語がほかに出てくるかを調べる）
 */
export function prepareForTranslation(text, pageText = '') {
  const page = pageText.toLowerCase();
  const joined = String(text ?? '').replace(/([A-Za-z]+)-\s*\n\s*([a-z]+)/g, (_, before, after) => {
    const isOneWord = page.includes((before + after).toLowerCase());
    const keepsHyphen = !isOneWord && HYPHEN_PREFIXES.has(before.toLowerCase());
    return keepsHyphen ? `${before}-${after}` : before + after;
  });
  return joinWrappedLines(joined).replace(/\s+/g, ' ');
}

let translatorPromise = null; // 一度準備した翻訳機能を、ページを閉じるまで使い回す
let notifyDownload = () => {}; // 準備中に別の文章を訳し始めたら、進み具合は新しいほうに知らせる

/**
 * 英語を日本語に訳す。
 * @param {string} text
 * @param {(percent: number) => void} onDownload 翻訳用データのダウンロードの進み具合（0〜100）
 * @returns {Promise<string>}
 */
export async function translateToJapanese(text, onDownload = () => {}) {
  if (!('Translator' in globalThis)) {
    throw new TranslateError('このブラウザでは翻訳を使えません。PC版の Edge か Chrome を最新版にすると使えます。');
  }
  if (text.length > MAX_TRANSLATE_LENGTH) {
    throw new TranslateError(`一度に訳せるのは ${MAX_TRANSLATE_LENGTH} 文字までです。範囲を分けて選んでください。`);
  }

  notifyDownload = onDownload;
  translatorPromise ??= createTranslator();
  let translator;
  try {
    translator = await translatorPromise;
  } catch (error) {
    translatorPromise = null; // 次に押したときに、もう一度準備する
    if (error instanceof TranslateError) throw error;
    throw new TranslateError('翻訳の準備ができませんでした。インターネットの接続を確かめて、もう一度「訳す」を押してください。');
  }

  try {
    return await translator.translate(text);
  } catch (error) {
    translatorPromise = null;
    if (error?.name === 'QuotaExceededError') {
      throw new TranslateError('選んだ文章が長すぎます。範囲を分けて選んでください。');
    }
    throw new TranslateError(`翻訳できませんでした（${error?.message ?? '原因不明のエラー'}）。`);
  }
}

async function createTranslator() {
  if ((await globalThis.Translator.availability(LANGUAGES)) === 'unavailable') {
    throw new TranslateError('このブラウザは、英語から日本語への翻訳に対応していません。');
  }
  return globalThis.Translator.create({
    ...LANGUAGES,
    monitor(monitor) {
      monitor.addEventListener('downloadprogress', (event) => notifyDownload(Math.round(event.loaded * 100)));
    },
  });
}
