# Proposal: Development Journal

## Why

OpenCodeの開発で、ユーザーの要求、AIの公開説明、Subagentとの会話、最終回答は、セッション終了やCompaction後に参照しにくくなる。実機検証では、詳細なTool/Shell結果と差分の繰り返し保存、履歴検索結果の再記録によって容量が増大した。開発活動の監査ログではなく、開発の議事録として会話を残すことに目的を限定する。

## What Changes

- OpenCode 2.4.2向けの独立したTypeScriptプラグイン `opencode-devledger` を、OVA（`@t4lly/opencode-version-adapter`）の公開契約で接続する。
- ユーザー入力1件につき日付とハッシュを持つMarkdownを `.journal/` に作成し、受理済み入力、AIの公開文章（途中説明と最終回答を区別せず一度だけ）、確認質問と回答、Subagentへの依頼・公開文章・回答を記録する。
- Session、Message、Step、Call、Subagentの観測可能なIDを使い、並列実行・追加指示・背景処理を区別する。帰属を捏造しない。IDと状態は関連付けに必要なメモリ内だけで使用し、保存内容は日時・発言者・会話本文に限定する。
- Shell、一般Tool、MCP、検索、ファイル操作・差分、Skill、権限、Compaction、内部推論の詳細記録を対象外とする。Gitは保存先解決と除外検証にのみ利用する。OVAのTool Catalog・VCS Diffは要求しない。
- `.journal/.gitignore` で通常のGit追加から履歴を除外する。既存履歴の移動・変換・削除、外部送信、機密検出・自動マスキングは行わない。
- Markdownを正本とし、mdq、mq、ripgrep等の既存ツールで検索する。独自CLI、DB、LLMによる記録・要約・コンテキスト注入は追加しない。

## Capabilities

### New Capabilities

- `event-capture`: 対象会話の観測と日時・発言者の記録。
- `prompt-tracking`: 入力、配送、共有実行、分岐、会話の関連付け。
- `subagent-tracking`: 委譲された会話、親子関係、背景通知の追跡。
- `markdown-journal`: 原文を保護するMarkdown構造と追記。
- `record-persistence`: 排他、ライブ観測中の重複排除、障害時の保全。
- `project-isolation`: プロジェクトごとの保存、Git除外、ローカル保持。
- `query-compatibility`: 既存Markdown処理・検索ツールでの利用。
- `plugin-compatibility`: OpenCodeと他プラグインとの非干渉、検証。

### Modified Capabilities

なし（未archiveの新規プロジェクトChange内で提供範囲を改訂する）。

## Impact

- DevLedgerの詳細観測モジュールと対応テストを削除し、会話のみの回帰試験に置き換える。OVA本体の汎用機能や他の利用プラグインは変更しない。
- ファイル名・保存先は維持する。新規記録はフレーム、YAML、統計、識別子を含まない簡素なMarkdownにする。永続IDや別の索引を持たないため、別Recorder・再起動前の既存記録には追記しない。過去の詳細記録と不完全な末尾を含む既存データは変更・自動削除しない。
- 履歴から実際の操作・検証結果を独立に監査する機能は提供しない。AIが公開文章に含めた操作説明は原文として残るが、その内容が正しいという証明ではない。
- ローカル平文、無期限保存、Git除外はアクセス制御ではない。同期、バックアップ、強制追加、他プログラムのアクセスは防止しない。
- 追加LLMトークン消費ゼロ、OVA境界、対象環境での受け入れ検証は維持する。実機未確認の動作は完了扱いしない。
