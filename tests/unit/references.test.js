import { describe, it, expect } from 'vitest';
import { citationNumbers, snapToCitation, buildReferenceList, findReferences, findReferencePages } from '../../src/citation/references.js';
import { rectToQuad } from '../../src/highlights/geometry.js';

const line = (text, x1, y1, isOcr = false) => ({ text, quad: rectToQuad({ x1, y1, x2: x1 + 0.36, y2: y1 + 0.012 }), isOcr });

describe('文献番号の読み取り', () => {
  it('並び・範囲・連続した番号を読み、重複は1つにする', () => {
    expect(citationNumbers('AとB[5,6]、C[1][2]、D[8-10]、E[5]')).toEqual([5, 6, 1, 2, 8, 9, 10]);
  });
  it('文献番号でないものは拾わない', () => {
    expect(citationNumbers('[95% CI 1.2-3.4]、[H2O]、35名、[1')).toEqual([]);
  });
  it('番号の途中で選択が終わっても、番号全体を含める', () => {
    const text = '評価した[19]．その結果';
    const [open, close] = [text.indexOf('['), text.indexOf(']') + 1];
    expect(snapToCitation(text, open + 2, 'end')).toBe(close);
    expect(snapToCitation(text, open + 2, 'start')).toBe(open);
    expect(snapToCitation(text, open, 'end')).toBe(open);
    expect(snapToCitation(text, close, 'end')).toBe(close);
    expect(snapToCitation(text, 2, 'end')).toBe(2);
  });
});

describe('文献一覧の組み立て', () => {
  const pages = [
    [
      line('[1] で始まる本文の行', 0.1, 0.1),
      line('文献', 0.53, 0.5),
      line('[1] Suzuki: First title; Sample', 0.53, 0.52), // 2行目以降を字下げする書き方
      line('Journal, 1 (2001).', 0.56, 0.534),
      line('[2] 架空：二つ目の題名が段', 0.53, 0.548, true),
      line('425', 0.85, 0.95),
    ],
    [
      line('サンプル学会誌 Vol.1', 0.3, 0.05),
      line('の終わりで続く；架空誌, 2 (2002).', 0.13, 0.1, true),
      line('[3] Tanaka: Third (2003).', 0.1, 0.114),
      line('[5] Sato: Fifth title', 0.1, 0.128),
      line('Sample Conf. (2005).', 0.13, 0.142),
      line('（2016年4月12日受付）', 0.13, 0.156),
      line('著者紹介の文章', 0.1, 0.17),
      line('434', 0.1, 0.93),
    ],
  ];
  const list = buildReferenceList(pages);

  it('折り返し・段またぎをつなぎ、柱やページ番号は混ぜない', () => {
    expect(list.get(1)).toEqual({ text: 'Suzuki: First title; Sample Journal, 1 (2001).', isOcr: false });
    expect(list.get(2)).toEqual({ text: '架空：二つ目の題名が段の終わりで続く；架空誌, 2 (2002).', isOcr: true });
  });
  it('最後の文献に、あとに続く別の文章を混ぜない', () => {
    expect(list.get(5).text).toBe('Sato: Fifth title Sample Conf. (2005).');
  });
  it('次の番号が抜けている文献は、混ざるおそれがあるので使わない', () => {
    expect(list.has(3)).toBe(false);
    expect(list.has(4)).toBe(false);
  });
  it('見つからない番号は、読み取りの途中かどうかで案内を分ける', () => {
    expect(findReferences('評価した[4]', { list, isComplete: true })[0].message).toContain('見つかりませんでした');
    expect(findReferences('評価した[4]', { list, isComplete: false })[0].message).toContain('まだ読み取り終えていません');
    expect(findReferences('評価した[\n1]', { list, isComplete: true })[0].number).toBe(1);
  });
  it('OCR を待っているページの、日本語が抜けた文字は、文献として使わない', () => {
    const pending = (...args) => ({ ...line(...args), isPending: true });
    const waiting = [
      [line('[1] Suzuki: First (2001).', 0.1, 0.1), line('[2] Tanaka: Second (2002).', 0.1, 0.114)],
      [pending('[3] Sato: Third (2003).', 0.1, 0.1), pending('[4] : ; (2010).', 0.1, 0.114)],
    ];
    const partial = buildReferenceList(waiting);
    expect([...partial.keys()]).toEqual([1, 2]);
    expect(findReferences('考えており[4]', { list: partial, isComplete: false })[0]).toMatchObject({ text: null, message: expect.stringContaining('まだ読み取り終えていません') });
    expect(findReferencePages(waiting)).toEqual(new Set([0, 1]));
  });
  it('記号と数字しか残っていないものは、文献として表示しない', () => {
    expect(buildReferenceList([[line('[1] : ; (2010).', 0.1, 0.1), line('[2] Tanaka: Second.', 0.1, 0.114)]]).has(1)).toBe(false);
  });
  it('ページの下端にある、年を含む日本語の行を、ページ番号と間違えて落とさない', () => {
    const bottom = [line('[1] 一つ目 (2001).', 0.1, 0.89), line('[2] 注視方向計測', 0.1, 0.904), line('手法;2005電子情報大会', 0.13, 0.918), line('講演論文集 (2005).', 0.13, 0.932), line('434', 0.1, 0.946)];
    expect(buildReferenceList([bottom]).get(2).text).toBe('注視方向計測手法;2005電子情報大会講演論文集 (2005).');
  });
  it('番号の付いた一覧がなければ空にする', () => {
    expect(buildReferenceList([[line('本文だけの論文', 0.1, 0.1)]]).size).toBe(0);
  });
});
