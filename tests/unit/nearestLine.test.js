import { describe, it, expect } from 'vitest';
import { lineRange, nearestLine } from '../../src/highlights/nearestLine.js';

const box = (x1, y1, x2, y2 = y1 + 10) => ({ x1, y1, x2, y2 });
// 左の段（3行。最後の行は短い）と、右の段（3行）
const boxes = [box(0, 0, 100), box(0, 15, 100), box(0, 30, 40), box(120, 0, 220), box(120, 15, 220), box(120, 30, 220)];
const column = lineRange(boxes, boxes[0]);

describe('マウスにいちばん近い行', () => {
  it('行のすき間では、近いほうの行を選ぶ', () => {
    expect(nearestLine(boxes, { x: 50, y: 11 }, column)).toBe(0);
    expect(nearestLine(boxes, { x: 50, y: 14 }, column)).toBe(1);
  });
  it('段の外の余白や短い行の右では、同じ段の同じ行のまま', () => {
    expect(nearestLine(boxes, { x: 115, y: 20 }, column)).toBe(1);
    expect(nearestLine(boxes, { x: 110, y: 35 }, column)).toBe(2);
    expect(nearestLine(boxes, { x: 50, y: 90 }, column)).toBe(2);
  });
  it('右の段の中まで動かしたときは、右の段を選べる', () => {
    expect(nearestLine(boxes, { x: 150, y: 20 }, column)).toBe(4);
  });
  it('単語ごとに分かれた PDF でも、行全体を段の幅とみなす', () => {
    expect(lineRange([box(0, 0, 30), box(34, 0, 60), box(64, 0, 100), box(140, 0, 200)], box(34, 0, 60))).toEqual({ x1: 0, x2: 100 });
  });
});
