---
paths:
  - "src/**"
  - "index.html"
  - "style.css"
  - "script.js"
  - "vite.config.js"
  - "package.json"
  - "tests/**"
---

# コードとテストの決まり

- フレームワークは使わない（HTML・CSS・JavaScript）
- 意味のわかる名前を使い、必要な箇所に日本語のコメントを付ける
- 1ファイル1役割にする。処理の重複を避け、不必要に複雑にしない。既存の機能を壊さない
- 新しい機能は `src/` に機能名のフォルダを作る。最上位にファイルを増やさない
- ライブラリは、保守状況とライセンスを公式情報で確かめてから入れる。版は固定し、更新はテストに合格してから行う
- 計算や変換は `tests/unit/`、画面の操作は `tests/browser/` で確かめる
- `tests/browser/` は保存データを消すため、必ず `npm run test:browser` から実行する
- 素材と一時的な確認用ファイルは `tests/private/` に置く（Git に含めない）
- 確認の側を緩めて合格させない
