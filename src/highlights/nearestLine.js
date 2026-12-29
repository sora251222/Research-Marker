// マウスの位置から、選びたい文字の部品を決める（画面に依存しない純粋な関数）
// 行のすき間や余白に触れても、同じ段のいちばん近い行を選び続けるために使う。

const overlapsX = (box, range) => box.x1 < range.x2 && box.x2 > range.x1;
const distance = (value, from, to) => Math.max(from - value, 0, value - to);

/** 選び始めた部品と同じ行に、続いて並ぶ部品の横の範囲（＝その段の横幅の目安） */
export function lineRange(boxes, anchor) {
  const height = anchor.y2 - anchor.y1;
  const middle = (anchor.y1 + anchor.y2) / 2;
  const row = boxes.filter((box) => middle > box.y1 && middle < box.y2).sort((a, b) => a.x1 - b.x1);
  const range = { x1: anchor.x1, x2: anchor.x2 };
  const isNear = (box) => box.x1 - range.x2 < height * 1.5 && range.x1 - box.x2 < height * 1.5;
  for (const box of [...row, ...row.toReversed()]) {
    if (!isNear(box)) continue;
    range.x1 = Math.min(range.x1, box.x1);
    range.x2 = Math.max(range.x2, box.x2);
  }
  return range;
}

/**
 * マウスの位置にいちばん近い部品の番号を返す。
 * 別の段の部品は、マウスがその段の横幅の中に入ったときだけ選ぶ（余白に出ただけで隣の段へ飛ばないようにする）。
 * @param {Array<{x1: number, y1: number, x2: number, y2: number}>} boxes
 * @param {{x1: number, x2: number}|null} column 選び始めた段の横の範囲（選び始めるときは null）
 */
export function nearestLine(boxes, { x, y }, column) {
  const candidates = boxes
    .map((box, index) => ({ box, index, dx: distance(x, box.x1, box.x2), dy: distance(y, box.y1, box.y2) }))
    .filter(({ box, dx }) => !column || dx === 0 || overlapsX(box, column));
  if (candidates.length === 0) return -1;
  // 同じ高さの行があれば、その中で横にいちばん近いもの（短い行の右の余白でも、その行の終わりになる）
  const sameRow = candidates.filter(({ dy }) => dy === 0);
  const pool = sameRow.length > 0 ? sameRow : candidates;
  return pool.reduce((best, item) => {
    if (sameRow.length > 0) return item.dx < best.dx ? item : best;
    return item.dy < best.dy || (item.dy === best.dy && item.dx < best.dx) ? item : best;
  }).index;
}
