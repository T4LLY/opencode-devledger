## ADDED Requirements

### Requirement: Stable record identity
Markdownファイルは受付時のローカル日付とSession ID・Message IDから生成したSHA-256先頭16桁を用いた `YYYY-MM-DD-<hash>.md` の名前を持たなければならない（SHALL）。完全なIDとスキーマバージョンを保持する。

#### Scenario: Identity collision
- **WHEN** 同じ名前のファイルが存在し完全なIDが異なる
- **THEN** 既存ファイルを上書きしない
- **AND** 衝突を警告する

#### Scenario: Same record on resume
- **WHEN** 完全なIDが一致する既存記録を再開する
- **THEN** 既存記録を使用し別名で重複生成しない

### Requirement: Standard Markdown structure
正本はUTF-8のMarkdownとし、YAML Front Matterと `Prompt`、`Timeline`、`Result`、`Statistics` のH1見出しを使用しなければならない（SHALL）。TimelineのH2はAssistant、Subagent、Questionと関連付けに必要なInputに限定し、本文メタデータ・原文ブロックとして格納する。既存schema 1のフレーム形式は維持する。

#### Scenario: External Markdown headings
- **WHEN** 入力本文に # Result や ## Shell が含まれる
- **THEN** 本文中の見出しを記録構造と区別する

#### Scenario: Binary attachment
- **WHEN** 入力に画像やバイナリが含まれる
- **THEN** 取得可能なメタデータと参照のみを記録する

### Requirement: Verbatim text preservation
取得した対象文字列は要約、翻訳、改変、無断切詰めを行わず保存しなければならない（SHALL）。可変長コードフェンスとUTF-8バイト長により境界を表し、フェンス用に追加した改行を原文と区別する。

#### Scenario: Nested fences
- **WHEN** 本文に長いチルダフェンスやバッククォート列が存在する
- **THEN** 本文が記録構造から逸脱しない
- **AND** ディスクに保存された原文のUTF-8バイトが元文字列と一致する

#### Scenario: Line endings
- **WHEN** LF、CRLF、末尾改行なし、日本語を含む入力を保存する
- **THEN** それぞれの改行と文字列を改変せず保持する

### Requirement: Append-only history
観測済みイベントは実行完了前から順次記録しなければならない（SHALL）。完了後の追記に備え同名セクションの再出現を許容し、既存の正常な履歴を置換しない。

#### Scenario: Early observations
- **WHEN** 実行中に公開文章や対象会話が観測される
- **THEN** 最終回答を待たずに観測済み情報を保存する

#### Scenario: Late background update
- **WHEN** ResultとStatisticsを書いた後に関連Jobが完了する
- **THEN** 新たなTimelineと必要な状態更新を追記する
- **AND** 過去の結果と統計を保持する

#### Scenario: Existing detailed journal
- **WHEN** 詳細観測版で生成したschema 1の正常な履歴を再開する
- **THEN** 過去の記録を変換・削除せず、縮小した記録対象だけを追記する
