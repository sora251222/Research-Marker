# Research Marker

医学・学術論文（主に日本語）のPDF・画像にマーカーとメモを付け、書誌情報とバンクーバー方式の参考文献を作るWebアプリです。

- お試し公開版：https://sora251222.github.io/Research-Marker/
- 取り込んだ論文・マーカー・メモは、使っているブラウザの中だけに保存されます。閲覧データを消すと失われるため、元のファイルは必ず手元に残してください。

## 使うコマンド

Node.js 24 以上が必要です。VSCode のターミナル（PowerShell）で実行します。

| コマンド | 内容 |
|---|---|
| `npm install` | 準備（最初の1回だけ） |
| `npm run dev` | 開発用に起動する。http://localhost:5173/ を開く（初回だけ、OCR のデータ約31MBを自動でダウンロードする） |
| `npm test` | 関数の自動テスト（すぐ終わる） |
| `npm run check` | 自動テスト・公開用ファイルの作成・ブラウザでの確認をまとめて行う |
| `npm run test:browser -- metadata` | 書誌情報の自動取得の確認。外部のAPIに問い合わせるので、その機能を変えたときだけ |
| `npm run test:access` | 開発用の Supabase で、他人のデータが見えないことを確かめる。接続情報の書き方は `tests/database/access.mjs` の先頭にある |

ブラウザでの確認には、Git に含めていない素材（`tests/private/`）と Edge または Chrome が必要です。

## 改修の手順

1. 下の表で、変更する場所を探す
2. `npm run dev` で動きを見ながら変更する
3. `npm run check` がすべて合格することを確かめる
4. コミットして `main` にプッシュする（テストに合格すると、公開版に自動で反映される）
5. https://github.com/sora251222/Research-Marker/actions で緑のチェックを確かめる

Claude Code に頼むときは、`/update 変えたいこと` で1〜3を、`/publish` で4〜5を進められます（手順は `.claude/skills/` にあります）。

元に戻したいときは、そのコミットを取り消すコミット（`git revert`）を作ってプッシュします。

## どこを変えるか

| 変えたいこと | 場所 |
|---|---|
| 画面の構造 | `index.html` |
| 見た目 | `style.css` |
| 画面部品の動き | `src/ui/` |
| ファイルの取り込み | `src/import/` |
| PDFの表示・文字の取り出し | `src/pdf/` |
| マーカーの位置・色 | `src/highlights/` |
| 文字の読み取り（OCR） | `src/ocr/` |
| 書誌情報の自動取得 | `src/metadata/` |
| 参考文献の書式 | `src/citation/` |
| Evernote 用の文章 | `src/evernote/` |
| データの保存 | `src/storage/` |
| クラウドのデータベース（保留中） | `supabase/migrations/` |
| 複数の機能で使う小さな処理 | `src/utils/` |
| 自動テスト | `tests/unit/`（関数）、`tests/browser/`（ブラウザ）、`tests/database/`（アクセス制限） |
| 補助スクリプト | `scripts/` |
| 自動公開の設定 | `.github/workflows/` |
| Claude Code のルール・手順 | `.claude/rules/`、`.claude/skills/` |

## 変えると保存済みの論文が見えなくなるもの

- データベース名 `research-marker-local`（`src/storage/db.js`）
- 開発用の住所 `http://localhost:5173/`
- 保存する項目を増やすときは、`src/storage/db.js` の版の番号を1つ上げ、足りない表だけを追加する（既存の表は消さない）

## 資料

- [CLAUDE.md](CLAUDE.md)：全体の基本方針と、常に守ること
- [.claude/rules/](.claude/rules/)：セキュリティ・データ保護、コードとテストの決まり
- [docs/spec.md](docs/spec.md)：各機能の仕様、無料枠、開発フェーズ
- [docs/architecture.md](docs/architecture.md)：仕組みと設計の理由
