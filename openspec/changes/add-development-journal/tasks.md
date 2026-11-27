# Tasks

会話中心への改訂後の受け入れ条件。過去の詳細観測機能は提供対象外とする。受け入れ検証が完了するまではチェックを未完了とし、承認前にarchiveしない。

## 1. 記録範囲とOVA接続

- [ ] 1.1 OVA公開契約の4 Capabilityのみで接続し、不要なTool Catalog/VCS Diff、一般Tool、Shell、Git差分等の詳細記録処理を削除する。OVA本体・ローカル依存指定を変更しない。verify: import境界、型チェック、Build、除外対象イベントの回帰試験。
- [ ] 1.2 対象会話を原文で保存する。ユーザー入力、公開文章、質問と回答、Subagentの依頼・応答・背景通知を確認し、内部推論・非会話の結果が混入しないことを検証する。verify: event-capture、subagent-tracking。
- [ ] 1.3 モデル・使用量・状態は付帯情報に限定する。Step使用量とSession累積値を区別する。正常なStep停止での回答候補を後続入力から分離し、Executionの状態と混同しない。verify: prompt-tracking、会話中心の回帰試験。

## 2. 関連付け・永続化

- [ ] 2.1 既存のPrompt/Session/Step/Call/Subagent追跡、共有実行、分岐、再開、Synthetic通知を維持する。Subagentの同一会話をHook/Hostの両経路から重複保存しない。verify: prompt-tracking、subagent-tracking。
- [ ] 2.2 schema 1のMarkdown、原文フェンス、バイト長、ID、既存記録互換性を維持する。過去の詳細ログを移動・変換・自動削除しない。verify: markdown-journal、record-persistence。
- [ ] 2.3 Git/非Gitの保存先、Worktree、サーバーモードのプロジェクト境界、Git除外を維持する。Gitは保存先解決と除外検証に限定する。verify: project-isolation。
- [ ] 2.4 並列書き込み、重複排除、不完全末尾の復旧、書き込み失敗時の非干渉、終了Flushを維持する。停止中の未観測データを再構築しない。verify: record-persistence。

## 3. 受け入れ検証

- [ ] 3.1 OpenCode 2.4.2、ローカルOVA 0.5.4、Windows 11、Node.js 24.20.0、PowerShell 7で通常・並列・追加指示・Subagent・背景処理・中断・再開を実機検証する。既存プラグインの非干渉、プロジェクト分離を確認する。
- [ ] 3.2 大量の一般Tool入出力と履歴検索を含む実機試験で詳細ログが再記録されず、会話のみ残ることを確認する。最終回答候補の取得・子の応答分類・質問・軽量メタデータを確認する。
- [ ] 3.3 mdq、mq、ripgrepで原文フェンス・同名セクション・共有IDを確認し、検証済みCLIのバージョン、PowerShellでの抽出例、正規化の制約を文書化する。verify: query-compatibility。
- [ ] 3.4 型チェック・Lint・Build・Test・OpenSpec strictを一括実行する。生成済みの削除対象ソースやテストが残留しないこと、他の検証が失敗しても全段階を実行することを確認する。
- [ ] 3.5 仕様と実装を照合し、実機検証の未達・制約を報告する。バージョンとGit tagの整合を確認する。承認後にarchiveする。
