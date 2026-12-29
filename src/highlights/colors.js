// マーカーの色（実際の色は CSS 変数 --marker-yellow などで管理する）
// 色だけで区別しないよう、必ず色名（label）も一緒に表示する。

export const MARKER_COLORS = [
  { id: 'yellow', label: '黄', signColor: '#C99700' },
  { id: 'green', label: '緑', signColor: '#2E9E5B' },
  { id: 'pink', label: 'ピンク', signColor: '#D1559B' },
  { id: 'blue', label: '青', signColor: '#3B82C4' },
];
// signColor：Evernote に貼る文章の「■」の色（CSS 変数が使えない場所なので、値をここに書く）

export const DEFAULT_MARKER_COLOR = 'yellow';

export function colorLabel(colorId) {
  return MARKER_COLORS.find((color) => color.id === colorId)?.label ?? colorId;
}

export function isValidColor(colorId) {
  return MARKER_COLORS.some((color) => color.id === colorId);
}
