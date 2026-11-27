# Proposal: Development Journal

## Why

OpenCodeでの開発では、ユーザーの意図、AIの公開説明、操作結果、失敗と再試行の経緯が、セッション終了やCompactionによって参照しにくくなる。Gitはコード変更、OpenSpecは正式な仕様を保持するが、これらを結び付ける開発履歴は別途必要である。追加のLLM処理をせず、観測済みの情報をプロジェクト内のMarkdownへ保存する。

## What Changes

- OpenCode 2.4.2向けの独立したTypeScriptプラグイン `opencode-devledger` を追加する。OpenCodeとの接続は `@t4lly/opencode-version-adapter`（OVA）の公開契約に統一する。
- ユーザー入力1件につき日付とハッシュを持つMarkdownを `.journal/` に作成し、観測済みのイベントを随時追記する。
- Session、Message、Step、Tool Call、Subagent等の観測可能な識別子を利用し、並列実行や追加指示を区別する。共有実行や不明な帰属を捏造しない。
- 公開された文章、ツール実行、検証、エラー、再試行、モデル・使用量等を、取得可能な範囲で保存する。内部推論は保存しない。
- `.journal/.gitignore` によって通常のGit追加から履歴を除外する。外部への送信、機密検出・自動マスキングは行わない。
- Markdownを正本とし、mdq、mq、ripgrep等の既存ツールで抽出・検索する例を提供する。独自CLI、検索基盤、DB、LLMによる記録・索引・要約・コンテキスト注入は追加しない。

## Capabilities

### New Capabilities

- `event-capture`: 観測可能なイベント、原文、操作結果、使用量の収集。
- `prompt-tracking`: 入力、配送、実行、共有実行、再試行、分岐の関連付け。
- `subagent-tracking`: 親子セッションとバックグラウンド処理の追跡。
- `markdown-journal`: 原文を保護するMarkdown構造と追記。
- `record-persistence`: 排他、重複排除、障害時の継続と復旧。
- `project-isolation`: プロジェクトごとの保存、Git除外、ローカル保持。
- `query-compatibility`: 既存Markdown処理・検索ツールでの利用。
- `plugin-compatibility`: OpenCodeと他プラグインとの非干渉、検証。

### Modified Capabilities

なし（新規プロジェクトを前提とする）。

## Impact

- 新規npmプラグイン、テスト、CI、利用ドキュメント。既存OpenCode本体、OpenSpec、AGENTS.md、Shell設定、モデル選択、権限設定は変更しない。
- 履歴はローカルに平文で無期限保存される。Git除外はアクセス制御ではない。バックアップ、同期、強制追加、既存追跡ファイル、他プログラムからの読み取りは防止しない。
- OpenCode 2.4.2の公開APIで観測可能な情報のみを保証対象とする。未検証のイベント配送、Subagent起点、最終回答、出力の完全性、停止中のイベント復元は実装時に検証し、制約を明示する。
- OVA 0.5.1を調査基準とする。既存契約では不足する観測項目があるため、必要なものはOVA側の独立したOpenSpec変更で追加・検証した後に利用する。DevLedger側のネイティブAPI迂回は禁止する。OVAの実装変更は本Changeの範囲外とする。
- 本Changeは仕様・設計の提案であり、コード実装やChangeのarchiveを意味しない。
