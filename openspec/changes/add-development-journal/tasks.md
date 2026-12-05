# Tasks

会話中心への改訂後の受け入れ条件。過去の詳細観測機能は提供対象外とする。受け入れ検証が完了するまではチェックを未完了とし、承認前にarchiveしない。

## 1. 記録範囲とOVA接続

- [ ] 1.1 OVA公開契約の4 Capabilityのみで接続し、不要なTool Catalog/VCS Diff、一般Tool、Shell、Git差分等の詳細記録処理を削除する。OVA本体は変更しない。依存はnpmレジストリのOVA 0.5.4に固定する。verify: import境界、型チェック、Build、除外対象イベントの回帰試験。
- [ ] 1.2 対象会話を原文で保存する。ユーザー入力、公開文章、質問と回答、Subagentの依頼・応答・背景通知を確認し、内部推論・非会話の結果が混入しないことを検証する。verify: event-capture、subagent-tracking。
- [ ] 1.3 日時・発言者・本文に限定する。モデル・使用量・状態・ID・フレームを保存せず、公開回答を一度だけ保存する。verify: prompt-tracking、会話中心の回帰試験。

## 2. 関連付け・永続化

- [ ] 2.1 既存のPrompt/Session/Step/Call/Subagent追跡、共有実行、分岐、同一Recorder内の再開、Synthetic通知を維持する。Subagentの同一会話をHook/Hostの両経路から重複保存しない。verify: prompt-tracking、subagent-tracking。
- [ ] 2.2 簡素なMarkdownの日付・発言見出しと原文フェンスを実装する。過去の詳細ログを移動・追記・変換・自動削除しない。verify: markdown-journal、record-persistence。
- [ ] 2.3 Git/非Gitの保存先、Worktree、サーバーモードのプロジェクト境界、Git除外を維持する。Gitは保存先解決と除外検証に限定する。verify: project-isolation。
- [ ] 2.4 排他による単一書き込み主体、ライブ観測内の重複排除、書き込み失敗時の非干渉、終了Flushを維持する。既存バイトを保持し、停止中の未観測データと不完全な末尾を再構築しない。verify: record-persistence。

## 3. 受け入れ検証

- [ ] 3.1 OpenCode 2.4.2、npmレジストリ版OVA 0.5.4、Windows 11、Node.js 24.20.0、PowerShell 7で通常・並列・追加指示・Subagent・背景処理・中断・再開を実機検証する。既存プラグインの非干渉、プロジェクト分離を確認する。
- [ ] 3.2 大量の一般Tool入出力と履歴検索を含む実機試験で詳細ログが再記録されず、会話のみ残ることを確認する。公開回答の重複排除・子の発言者・質問・日時を確認する。
- [ ] 3.3 mdq、mq、ripgrepで原文フェンス・発言見出し・共有会話の扱いを確認し、検証済みCLIのバージョン、PowerShellでの抽出例、正規化の制約を文書化する。verify: query-compatibility。
- [ ] 3.4 型チェック・Lint・Build・Test・OpenSpec strictを一括実行する。生成済みの削除対象ソースやテストが残留しないこと、他の検証が失敗しても全段階を実行することを確認する。
- [ ] 3.5 仕様と実装を照合し、実機検証の未達・制約を報告する。バージョンとGit tagの整合を確認する。承認後にarchiveする。
