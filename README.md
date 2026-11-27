# opencode-devledger

OpenCode 2.4.2向けのローカル開発履歴記録プラグイン（初期実装 0.1.0）。OVAの公開契約のみを利用し、記録用LLM・ツール・独自検索CLIを追加しない。

## 開発・検証

OVA 0.5.2の実装パッチを先に適用し、依存関係をインストールした環境で `npm run ci` を実行する。未公開のOVAはローカルで `npm pack` し、DevLedger側でそのtarballを `npm install --no-save <tarball>` によりインストールできる。公開済みになれば通常の `npm install` で固定バージョンを取得する。OpenSpec CLIは別途必要。

DevLedger側も `npm run ci` で型チェック・境界チェック・ビルド・テスト・OpenSpec strict検証を実行する。各検証の失敗後も残りを実行する。

実ローダーでの登録方法は検証待ち。リリース可能とは判定していない。詳細は [検証状況](docs/verification.md) を参照。

## 履歴の利用

プロジェクト内 `.journal/` に平文で保存する。Git除外はアクセス制御・暗号化ではない。強制追加、クラウド同期、バックアップ、他プロセスのアクセスは防がない。

既存のMarkdownツールで `Prompt`、`Timeline`、`Result`、`Statistics` を参照する。`rg --hidden --no-ignore -l -F "keyword" .journal/` で検索できる。mdq/mqの原文抽出と実際のWindows環境でのコマンド互換性は未検証。
