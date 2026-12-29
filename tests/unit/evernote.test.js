// Evernote 用の文章のテスト（docs/spec.md 第11章）
import { describe, expect, it } from 'vitest';
import { buildEvernoteContent, readNoteLink } from '../../src/evernote/format.js';
import { joinWrappedLines } from '../../src/utils/japanese.js';

const paper = {
  title: '糖尿病網膜症の経過',
  displayName: 'paper.pdf',
  authors: ['山田太郎', '鈴木花子'],
  year: '2024',
  journal: 'サンプル医学雑誌',
  doi: '10.9999/sample',
};
const pages = [{ id: 'p1', pageLabel: null }, { id: 'p2', pageLabel: '101' }];
const highlights = [
  { pageId: 'p1', pageIndex: 1, color: 'yellow', quoteText: '有意に改善した', textSource: 'pdf-text', memo: '重要' },
  { pageId: 'p2', pageIndex: 2, color: 'blue', quoteText: 'p<0.05', textSource: 'ocr', memo: '' },
];
const citation = { text: '山田太郎, 鈴木花子. 糖尿病網膜症の経過. サンプル医誌. 2024;1(2):3-4.', missing: [], canCopy: true };
const base = { paper, pages, highlights, citation, isAppend: false, now: '2026-12-29T12:00:00.000Z' };

describe('buildEvernoteContent', () => {
  it('引用文献を原文のすぐ下に添え、見つからない番号はその旨を書く', () => {
    const highlight = { pageId: 'p1', pageIndex: 1, color: 'green', quoteText: '合成音声を評価した[1,2]', textSource: 'pdf-text', memo: 'メモ' };
    const references = { list: new Map([[1, { text: 'Sample A & B: Title (1992).', isOcr: true }]]), isComplete: true };
    const { text, html } = buildEvernoteContent({ ...base, highlights: [highlight], references });
    expect(text).toContain('「合成音声を評価した[1,2]」\n引用文献\n[1] Sample A & B: Title (1992).（OCRで読み取った文献）\n[2] 文献一覧から見つかりませんでした\nメモ：メモ');
    expect(html).toContain('[1] Sample A &amp; B');
    expect(buildEvernoteContent({ ...base, highlights: [highlight], references: { list: new Map(), isComplete: true } }).text).not.toContain('引用文献');
  });
  it('初回は、参考文献・DOI・マーカー・ページ・メモを含み、参考文献と同じ内容は繰り返さない', () => {
    const { text } = buildEvernoteContent(base);
    expect(text.split('\n').slice(0, 2)).toEqual(['糖尿病網膜症の経過', expect.stringMatching(/^\[Research Marker\] 2026\/12\/29/)]);
    expect(text).not.toContain('追記');
    expect(text).toContain(`参考文献：${citation.text}\nDOI：10.9999/sample`);
    expect(text).not.toContain('著者：');
    expect(text).toContain('1. ■黄・1ページ目\n「有意に改善した」\nメモ：重要');
    expect(text).toContain('2. ■青・2ページ目・掲載ページ：101・OCRで読み取った文章\n「p<0.05」');
  });

  it('参考文献を作れないときは、分かっている書誌情報を並べる', () => {
    const { text } = buildEvernoteContent({ ...base, citation: { text: '', missing: ['略誌名'], canCopy: false } });
    for (const part of ['著者：山田太郎, 鈴木花子', '発行年：2024', '誌名：サンプル医学雑誌', '不足：略誌名', 'DOI：10.9999/sample']) {
      expect(text).toContain(part);
    }
  });

  it('追記では、論文名とマーカーだけにする', () => {
    const { text } = buildEvernoteContent({ ...base, isAppend: true });
    expect(text.split('\n')[1]).toContain('（追記）');
    expect(text).toContain('糖尿病網膜症の経過');
    expect(text).toContain('「有意に改善した」');
    expect(text).not.toContain('参考文献：');
  });

  it('不足している書誌情報を作らず、「未入力」や不足の項目を示す', () => {
    const { text } = buildEvernoteContent({
      ...base,
      paper: { title: null, displayName: 'paper.pdf' },
      citation: { text: '', missing: ['著者', '発行年'], canCopy: false },
      highlights: [],
    });
    expect(text).toContain('paper.pdf（タイトル未入力）');
    expect(text).toContain('著者：未入力');
    expect(text).toContain('参考文献：作成できません（不足：著者、発行年）');
    expect(text).not.toContain('マーカー（');
  });

  it('書式付きの文章では、記号を HTML として解釈させない', () => {
    const { html } = buildEvernoteContent({
      ...base,
      paper: { ...paper, title: '<img src=x onerror=alert(1)>' },
      highlights: [{ ...highlights[1], memo: 'A&B\n"2行目"' }],
    });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('「p&lt;0.05」');
    expect(html).toContain('A&amp;B<br>&quot;2行目&quot;');
  });
});

describe('joinWrappedLines', () => {
  it('日本語は詰め、英語は空白でつなぎ、ハイフンのあとは詰める', () => {
    expect(joinWrappedLines('糖尿病\n網膜症')).toBe('糖尿病網膜症');
    expect(joinWrappedLines('diabetic \n retinopathy')).toBe('diabetic retinopathy');
    expect(joinWrappedLines('long-\nterm')).toBe('long-term');
    expect(joinWrappedLines('あ\nい\nう')).toBe('あいう');
  });
});

describe('readNoteLink', () => {
  it('Evernote のリンクだけを受け付ける', () => {
    expect(readNoteLink(' evernote:///view/1/s1/abc/abc/ ')).toBe('evernote:///view/1/s1/abc/abc/');
    expect(readNoteLink('https://share.evernote.com/note/abc')).toBe('https://share.evernote.com/note/abc');
    for (const value of ['', 'メモ', 'http://www.evernote.com/x', 'https://evernote.com.example.org/', 'https://notevernote.com/', 'javascript:alert(1)']) {
      expect(readNoteLink(value)).toBeNull();
    }
  });
});
