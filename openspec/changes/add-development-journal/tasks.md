# Tasks

実装承認後に着手する。全チェックは未完了。各作業の受け入れ条件を満たす前に完了扱いしない。API制約によって必須要件が満たせない場合は、独断で削減せずユーザーと仕様を再調整する。

## 1. 基盤と対象APIの検証

- [ ] 1.1 単一TypeScript/npmパッケージを構成する。OVA 0.5.1を調査基準として公開契約とOpenCode 2.4.2の固定型定義・サーバー実装を照合し、`createOpenCodeServerPlugin` を使用する。V1互換を前提にしない。verify: 型チェック、OVA公開パッケージルート以外のOpenCode接続を禁止する依存・import境界チェック。
- [ ] 1.2 対象Windows環境で受付・配送・Step・Text・Execution・Tool・Shell・Permission・Question・Compaction・Skill・VCS・Retry・Subagentの観測経路を確認し、取得項目・制約・イベント順を表にまとめる。verify: 実際のOVA経由のイベント観測と固定ソース参照。
- [ ] 1.3 OVA既存契約で不足する必須観測値を列挙し、必要な場合はOVA側の独立したOpenSpec変更を作成・承認・実装・検証する。既存消費者との互換性、2.4.2実ローダー、観測値とAbortSignal・終了順序を検証し、DevLedgerが利用するOVAバージョンを固定する。OVA側の変更が必要なら該当要件の実装完了前の依存タスクとする。
- [ ] 1.4 Windows上のプロセス間排他・異常終了後のロック処理、停止中は再取得しない観測範囲の明示、Shell出力の寿命を検証する。verify: 競合・強制終了・再開試験。実現不能事項は仕様変更の相談対象とする。

## 2. 記録機能の実装

- [ ] 2.1 OVA公開契約を使用するCollectorとopaqueイベントを検証するNormalizerを実装する。公開文章、ツール、Shell、MCP、ファイル、検索、Skill、質問、権限、モデル、使用量、エラー、再試行、検証、Git、Compactionの取得可能な項目を扱い、内部推論・独立した認証/環境情報・File Read本文を除外する。verify: event-captureの全シナリオ。
- [ ] 2.2 Prompt/Session/Step/Call/Subagentの追跡を実装する。steer/queue、共有実行、再開・再試行・分岐、Synthetic通知、最終回答候補、背景Jobを区別する。verify: prompt-tracking、subagent-trackingの全シナリオ。
- [ ] 2.3 Markdownのスキーマ、ID生成、原文ブロック、追記、状態更新を実装する。verify: Markdown構造、16桁ID衝突、日本語、CRLF/LF、末尾改行、長いコードフェンス、後続Timelineのテスト。
- [ ] 2.4 プロジェクトルートの分離、ローカル `.gitignore`、排他的生成、キュー、プロセス間排他、重複排除、復旧、終了Flush、警告を実装する。verify: record-persistence、project-isolationの全シナリオ。
- [ ] 2.5 OVA経由のHook・イベントの観測値を変更せず、追加LLMリクエスト、外部送信、記録ツール、システムプロンプト注入を行わないことを確認する。verify: 通常処理の比較、依存関係と呼出箇所レビュー。

## 3. 互換性・受け入れ検証と提供準備

- [ ] 3.1 OpenCode 2.4.2、固定したOVA依存バージョン、Windows 11、Node.js 24.20.0、PowerShell 7と既存Shellラッパーで、通常・並行セッション、複数プロセス、steer/queue、Subagent、バックグラウンド処理、再試行、Compaction、中断、クラッシュ、再開を実機検証する。
- [ ] 3.2 ツール出力を変換・圧縮する他プラグインとの登録順別試験、Code Modeの内部Call、最終回答候補の判定、ShellとMCPの出力完全性、ファイル変更、停止期間の非復旧を含む観測範囲を検証する。取得不可と未検証の項目を明示する。OVAコールバックの例外隔離、必須Capability不足時のホスト継続、購読停止とFlushも実ローダーで検証する。
- [ ] 3.3 mdq、mq、ripgrepをWindowsで試験し、Prompt、Result、複数Timeline、同名Statistics、Front Matter、共有ID、フェンス内の疑似見出しの抽出・検索結果を確認する。ディスク上の原文一致とCLI出力の正規化を分けて検証する。verify: query-compatibilityの全シナリオ。
- [ ] 3.4 Gitと非Git、Worktree、既存ignore、追跡済みファイル、強制追加の限界、ホストVCS working diffとの関係を検証する（Snapshot直接取得は初期提供対象外）。ルート設定を変更しないことを確認する。
- [ ] 3.5 検証済みのCLIバージョン、PowerShellコマンド、登録・停止方法、取得制約、平文保存とGit除外の限界を文書化する。独自CLIや自動検索は追加しない。
- [ ] 3.6 型チェック・Lint・Build・Test・OpenSpec strict検証を一括実行し、いずれかが失敗しても他の検証を継続するCIとローカル検証コマンドを整備する。verify: 意図的な失敗を含む一括実行と終了ステータス確認。
- [ ] 3.7 全Capabilityのシナリオと実装を照合し、対象環境の実機検証結果・残存制約を報告する。パッケージ内バージョンとGit tagの整合を確認する。ユーザーの承認前にarchiveしない。
