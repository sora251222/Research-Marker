import { describe, it, expect } from 'vitest';
import { measureKana, collectKanaSizes, fixSmallKana } from '../../src/ocr/smallKana.js';
import { rectToQuad } from '../../src/highlights/geometry.js';

const repeat = (char, size, count) => Array.from({ length: count }, () => ({ text: char, kana: [[0, size]] }));
const fix = (text, kana, samples) => fixSmallKana({ text, kana }, collectKanaSizes(samples)).text;

describe('大きさで、小さい仮名の読み間違いを直す', () => {
  const samples = [...repeat('ェ', 1.16, 5), ...repeat('エ', 1.33, 4)];

  it('大きさが逆の文字と合うときだけ直し、元の行は変えない', () => {
    const line = { text: 'ジエスチャー', kana: [[1, 1.17]] };
    expect(fixSmallKana(line, collectKanaSizes(samples)).text).toBe('ジェスチャー');
    expect(line.text).toBe('ジエスチャー');
    expect(fix('ェージェント', [[0, 1.34], [2, 1.15]], samples)).toBe('エージェント');
    expect(fix('エージェント', [[0, 1.32], [2, 1.18]], samples)).toBe('エージェント');
  });
  it('どちらの大きさともはっきり合わないときは変えない（見出しなど、別の字体の場合）', () => {
    expect(fix('エ', [[0, 1.25]], samples)).toBe('エ');
    expect(fix('エ', [[0, 0.8]], samples)).toBe('エ');
  });
  it('小さすぎるものは測り間違いとみなし、行全体が小さめに測られていれば、その分を差し引く', () => {
    expect(fix('エ', [[0, 0.9]], repeat('エ', 1.33, 4))).toBe('エ');
    const many = [...samples, ...repeat('ャ', 1.41, 3), ...repeat('ョ', 1.02, 3)];
    const small = 0.87;
    expect(fix('エャョエ', [[0, 1.33 * small], [1, 1.41 * small], [2, 1.02 * small], [3, 1.33 * small]], many)).toBe('エャョエ');
  });
  it('片方の文字しか論文にないときは、その文字とだけ比べる', () => {
    expect(fix('リラツ', [[2, 1.2]], repeat('ッ', 1.23, 3))).toBe('リラッ');
    expect(fix('ツアー', [[0, 1.5]], repeat('ッ', 1.23, 3))).toBe('ツアー');
  });
  it('比べる文字が少ないときや、大きさを測っていない行は変えない', () => {
    expect(fix('ジエ', [[1, 1.17]], repeat('ェ', 1.16, 2))).toBe('ジエ');
    expect(fix('ジエ', undefined, samples)).toBe('ジエ');
  });
});

describe('仮名の大きさを測る', () => {
  it('英字がつながって1つの部品になっていても測る', () => {
    const image = { width: 100, height: 30, data: new Uint8ClampedArray(100 * 30 * 4).fill(255) };
    const draw = (x, y, w, h) => {
      for (let j = y; j < y + h; j += 1) for (let i = x; i < x + w; i += 1) image.data.fill(0, (j * 100 + i) * 4, (j * 100 + i) * 4 + 3);
    };
    draw(5, 5, 36, 18); // Test
    draw(46, 5, 18, 18); // 行
    draw(68, 13, 14, 9); // っ
    const [sizes] = measureKana(image, [{ text: 'Test行っ', quad: rectToQuad({ x1: 0, y1: 0, x2: 1, y2: 1 }) }]);
    expect(sizes).toHaveLength(1);
    expect(sizes[0][0]).toBe(5);
    expect(sizes[0][1]).toBeCloseTo((14 + 9) / (18 / 0.92), 1);
  });
  it('文字を部品に区切り、幅と高さの合計を返す（空白は飛ばす）', () => {
    // 白い紙に、全角1文字を20ドットとして、黒い四角で「漢 っ漢つ」を描く
    const image = { width: 120, height: 30, data: new Uint8ClampedArray(120 * 30 * 4).fill(255) };
    const draw = (x, y, w, h) => {
      for (let j = y; j < y + h; j += 1) for (let i = x; i < x + w; i += 1) image.data.fill(0, (j * 120 + i) * 4, (j * 120 + i) * 4 + 3);
    };
    draw(5, 5, 18, 18);
    draw(28, 13, 14, 9);
    draw(46, 5, 18, 18);
    draw(68, 10, 17, 12);
    const [sizes, none] = measureKana(image, [
      { text: '漢 っ漢つ', quad: rectToQuad({ x1: 0, y1: 0, x2: 0.8, y2: 1 }) },
      { text: '漢字だけ'.slice(0, 2), quad: rectToQuad({ x1: 0, y1: 0, x2: 0.8, y2: 1 }) },
    ]);
    const em = 18 / 0.92;
    expect(sizes.map(([index]) => index)).toEqual([2, 4]);
    expect(sizes[0][1]).toBeCloseTo((14 + 9) / em, 1);
    expect(sizes[1][1]).toBeCloseTo((17 + 12) / em, 1);
    expect(none).toEqual([]);
  });
});
