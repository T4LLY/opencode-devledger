# opencode-devledger

OpenCode 2.4.2向けのローカル開発履歴記録プラグイン（0.1.4）。OVAの公開契約のみを利用し、記録用LLM・ツール・独自検索CLIを追加しない。

## 開発・検証

OVA 0.5.2の実装パッチを先に適用し、依存関係をインストールした環境で `npm run ci` を実行する。未公開のOVAはローカルで `npm pack` し、DevLedger側でそのtarballを `npm install --no-save <tarball>` によりインストールできる。公開済みになれば通常の `npm install` で固定バージョンを取得する。OpenSpec CLIは別途必要。

DevLedger側も `npm run ci` で型チェック・境界チェック・ビルド・テスト・OpenSpec strict検証を実行する。各検証の失敗後も残りを実行する。

実ローダーでの登録方法は検証待ち。リリース可能とは判定していない。詳細は [検証状況](docs/verification.md) を参照。

## 履歴の利用

プロジェクト内 `.journal/` に平文で保存する。Git除外はアクセス制御・暗号化ではない。強制追加、クラウド同期、バックアップ、他プロセスのアクセスは防がない。

既存のMarkdownツールで `Prompt`、`Timeline`、`Result`、`Statistics` を参照する。`rg --hidden --no-ignore -l -F "keyword" .journal/` で検索できる。mdq/mqの原文抽出と実際のWindows環境でのコマンド互換性は未検証。

## 異常終了後の復旧

完全な初期フレームと有効な末尾フレームヘッダーが確認でき、本文だけが途中で切れている場合、次の書き込み時に不完全な末尾を `.journal/<record-hash>-<tail-sha256>.partial` へ退避してから復旧する。正常なフレームは変更しない。退避ファイルは自動削除しない。ヘッダー破損、チェックサム不一致、未知の末尾、退避失敗では書き込みを停止する。

異常終了で `.journal/<record-hash>.lock` が残った場合、すべての関連OpenCodeプロセスを停止して他の書き込みがないことを確認してから、該当する空のロックディレクトリだけを手動で削除する。自動で古いロックを奪わない。`.md` と `.partial` は削除しない。停止中に取得できなかったイベントの再生成は行わない。

## 検証コマンド・ファイル変更

直接呼び出しの一部（例: `cargo test`、`npm run ci`、`openspec validate`）はShell記録に `Verification kind` と分類根拠を付加する。複合コマンドは通常のShell記録として残す。出力・終了コードの観測値は保持するが、全テスト成功とは判定しない。ファイル変更のToolメタデータとStepのファイル一覧は観測元を明記し、変更主体や差分の完全性は保証しない。
