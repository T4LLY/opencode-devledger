## ADDED Requirements

### Requirement: Stable record identity
Markdownファイルは受付時のローカル日付とSession ID・Message IDから生成したSHA-256先頭16桁を用いた `YYYY-MM-DD-<hash>.md` の名前を持たなければならない（SHALL）。完全なIDはメモリ内でのみ使用する。

#### Scenario: Existing record or hash collision
- **WHEN** 同一ハッシュのファイルが既に存在する（日付が異なる場合を含む）
- **THEN** 既存ファイルを上書きせず、新しい記録として作成しない
- **AND** 既存記録と衝突を区別できない場合は安全側で停止して警告する

### Requirement: Standard Markdown structure
正本はUTF-8のMarkdownとし、H1の受付日、各発言の日時（ISO 8601 UTC）・発言者のH2、原文の可変長コードフェンスだけを使用しなければならない（SHALL）。YAML、フレーム、統計、識別子、バイト数、独立した永続索引を保存しない。

#### Scenario: External Markdown headings
- **WHEN** 入力本文に # Result や ## Shell が含まれる
- **THEN** 本文中の見出しを記録構造と区別する

#### Scenario: Binary attachment
- **WHEN** 入力に画像やバイナリが含まれる
- **THEN** 会話本文以外の添付メタデータやバイナリは記録しない

### Requirement: Verbatim text preservation
取得した対象文字列は要約、翻訳、改変、無断切詰めを行わず保存しなければならない（SHALL）。可変長コードフェンスで境界を表す。固定の区切り改行を付加し、CLIの正規化による完全なバイト復元は保証しない。

#### Scenario: Nested fences
- **WHEN** 本文に長いチルダフェンスやバッククォート列が存在する
- **THEN** 本文が記録構造から逸脱しない
- **AND** フェンス内に保存された原文のUTF-8バイトが元文字列と一致する

#### Scenario: Line endings
- **WHEN** LF、CRLF、末尾改行なし、日本語を含む入力を保存する
- **THEN** それぞれの改行と文字列を改変せず保持する

### Requirement: Append-only history
同じRecorderが作成した記録への観測済み会話は実行完了前から順次記録しなければならない（SHALL）。既存の正常な履歴を置換しない。

#### Scenario: Early observations
- **WHEN** 実行中に公開文章や対象会話が観測される
- **THEN** 最終回答を待たずに観測済み情報を保存する

#### Scenario: Late background update
- **WHEN** 同一Recorder内で親の実行終了後に関連Jobが完了する
- **THEN** 起動元に新たな会話を追記する
- **AND** 過去の会話を変更しない

#### Scenario: Existing detailed journal
- **WHEN** 詳細観測版で生成したschema 1の履歴が既に存在する
- **THEN** 過去の記録を変換・削除・追記しない
- **AND** 新規入力に限り簡素な形式の記録を作成する
