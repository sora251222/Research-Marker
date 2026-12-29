// 翻訳の準備（英語かどうかの判定、行末で分かれた単語の復元）のテスト
import { describe, expect, it } from 'vitest';
import { isEnglishText, prepareForTranslation, translateToJapanese } from '../../src/translate/translator.js';

describe('isEnglishText', () => {
  it('英語の文章だけを訳す対象にする', () => {
    expect(isEnglishText('Women in their 20s')).toBe(true);
    expect(isEnglishText('糖尿病患者の HbA1c')).toBe(false);
    expect(isEnglishText('71.9%')).toBe(false);
  });
});

describe('prepareForTranslation', () => {
  it('行末で分かれた単語を1つに戻す', () => {
    expect(prepareForTranslation('31 premenstrual symp-\ntoms among\n199 patients')).toBe('31 premenstrual symptoms among 199 patients');
  });
  it('もともとハイフンのある語は、ハイフンを残す', () => {
    expect(prepareForTranslation('a cross-\nsectional study')).toBe('a cross-sectional study');
  });
  it('同じページにハイフンなしの語があれば、そちらに合わせる', () => {
    expect(prepareForTranslation('pre-\nmenstrual symptoms', 'Premenstrual disorders')).toBe('premenstrual symptoms');
  });
});

describe('translateToJapanese', () => {
  it('対応していないブラウザでは、理由を伝える', async () => {
    await expect(translateToJapanese('Fatigue')).rejects.toThrow('このブラウザでは翻訳を使えません');
  });
});
