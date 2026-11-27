## ADDED Requirements

### Requirement: Existing Markdown tools
独自CLI、検索エンジン、検索インデックス、統計基盤を提供してはならない（MUST NOT）。標準Markdownをmdq、mq、ripgrep等の既存ツールで読み取れるようにしなければならない（SHALL）。

#### Scenario: Extract prompt and result
- **WHEN** mdqまたはmqで記録のPromptとResultを抽出する
- **THEN** 外側の対象見出しと本文が得られる
- **AND** 本文の見出しを構造見出しと誤認しない

#### Scenario: Repeated sections
- **WHEN** 同名TimelineやStatisticsを複数持つ記録を検索する
- **THEN** 既存ツールで必要なセクションを抽出できる

#### Scenario: Search ignored directory
- **WHEN** ripgrepで除外・隠しディレクトリを対象に検索する
- **THEN** 指定オプションで対象Markdownを検索できる

#### Scenario: Tools absent
- **WHEN** mdqとmqがインストールされていない
- **THEN** 記録機能は正常に動作する

### Requirement: Query documentation
利用ドキュメントには検証済みCLIのバージョンとPowerShellの検索・抽出例、改行正規化の制約、共有IDの重複排除、履歴を現在の指示と扱わない注意を記載しなければならない（SHALL）。

#### Scenario: Read prior record
- **WHEN** 利用者が過去の履歴を検索する
- **THEN** ドキュメントで実行可能な検索例を確認できる
- **AND** 記録が現在の実行指示ではないことを確認できる。検索Toolの結果自体は新規履歴へ保存しない
