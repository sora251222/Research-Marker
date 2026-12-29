import { describe, it, expect } from 'vitest';
import { orderLines, preferPdfText, fixCitationNumbers, hasJapaneseLines } from '../../src/ocr/layout.js';
import { rectToQuad } from '../../src/highlights/geometry.js';
import { displayQuote } from '../../src/highlights/quote.js';

const line = (text, x1, y1, x2, y2 = y1 + 0.015) => ({ text, quad: rectToQuad({ x1, y1, x2, y2 }) });
const texts = (lines) => orderLines(lines).map((item) => item.text);

describe('OCR の行を読む順番に並べる', () => {
  const column = (name, x1, x2, count, from = 0.2) => Array.from({ length: count }, (_, i) => line(`${name}${i + 1}`, x1, from + i * 0.02, x2));

  it('2段組みは、左の段を読み終えてから右の段へ進む', () => {
    const left = column('左', 0.1, 0.48, 5);
    const right = column('右', 0.52, 0.9, 5, 0.205);
    const mixed = [...left, ...right].sort((a, b) => a.quad[0][1] - b.quad[0][1]);
    expect(texts([line('題名', 0.3, 0.1, 0.7), ...mixed, line('120', 0.45, 0.95, 0.55)]))
      .toEqual(['題名', '左1', '左2', '左3', '左4', '左5', '右1', '右2', '右3', '右4', '右5', '120']);
  });
  it('1段組みは上から順、同じ高さのもの（表）は左から順', () => {
    expect(texts([line('値', 0.6, 0.301, 0.7), line('本文1', 0.1, 0.1, 0.9), line('項目', 0.1, 0.3, 0.2), line('本文2', 0.1, 0.12, 0.9)]))
      .toEqual(['本文1', '本文2', '項目', '値']);
  });
});

describe('PDF に記録された文字を優先する', () => {
  const box = { x: 0.2, y: 0.107 };
  it('英数字の行は PDF の文字に置き換える', () => {
    expect(preferPdfText([line('p-va1ue 0.0014', 0.1, 0.1, 0.4)], [{ text: 'p-value 0.0014', ...box }])[0].text).toBe('p-value 0.0014');
  });
  it('PDF の文字から全角の読点が抜けていれば、OCR の文章を使う', () => {
    expect(preferPdfText([line('Psychology，34，pp.615', 0.1, 0.1, 0.4)], [{ text: 'Psychology 34 pp.615', ...box }])[0].text).toBe('Psychology，34，pp.615');
  });
  it('日本語を含む行と、文字数が合わない行は変えない', () => {
    expect(preferPdfText([line('平均は3.5点', 0.1, 0.1, 0.4)], [{ text: '3.5', ...box }])[0].text).toBe('平均は3.5点');
    expect(preferPdfText([line('Table 1 Results', 0.1, 0.1, 0.4)], [{ text: '1', ...box }])[0].text).toBe('Table 1 Results');
  });
});

describe('文献番号を PDF の番号に直す', () => {
  // 行の幅 0.4 の中で、ratio の位置にある番号
  const fix = (text, ...items) =>
    fixCitationNumbers([line(text, 0.1, 0.1, 0.5)], items.map(([value, ratio]) => ({ text: value, x: 0.1 + 0.4 * ratio, y: 0.107 })))[0].text;

  it('欠けたかっこや番号を直す', () => {
    expect(fix('行い，そのモデル化を試みている[][2].これは，人工知能', ['[1][2]', 0.62])).toBe('行い，そのモデル化を試みている[1][2].これは，人工知能');
    expect(fix('ストベースで生成されたメッセージ3]を，ロボットやCG', ['[3]', 0.67])).toBe('ストベースで生成されたメッセージ[3]を，ロボットやCG');
    expect(fix('えさせることと我々は考えており4，社会心理学におい', ['[4]', 0.62])).toBe('えさせることと我々は考えており[4]，社会心理学におい');
  });
  it('1行に2つあっても、それぞれの位置で直す', () => {
    expect(fix('先行研究]と同様に，後の研究の結果[5]とも一致した', ['[14]', 0.17], ['[5]', 0.7])).toBe('先行研究[14]と同様に，後の研究の結果[5]とも一致した');
  });
  it('本文の数値、離れた位置のもの、番号のない行は変えない', () => {
    expect(fix('平均は35点で，対象は20名であった', ['[4]', 0.25])).toBe('平均は35点で，対象は20名であった');
    expect(fix('対象は4名で，結果は先行研究と同じ傾向であった', ['[4]', 0.9])).toBe('対象は4名で，結果は先行研究と同じ傾向であった');
    expect(fix('試みている[][2]')).toBe('試みている[][2]');
  });
});

it('日本語の行がなければ、PDF の文字のまま使う', () => {
  expect(hasJapaneseLines([line('Abstract - With the', 0.1, 0.1, 0.4)])).toBe(false);
  expect(hasJapaneseLines([line('説得力の強さ', 0.1, 0.1, 0.4)])).toBe(true);
});

it('直した文章があれば表示に使い、なければ取り出したままの文章を使う', () => {
  expect(displayQuote({ quoteText: 'pく0.01' })).toBe('pく0.01');
  expect(displayQuote({ quoteText: 'pく0.01', quoteCorrected: 'p<0.01' })).toBe('p<0.01');
});
