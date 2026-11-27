## ADDED Requirements

### Requirement: Passive event observation
記録はOVAの公開観測契約のみで行い、追加LLM呼び出し、記録用Tool登録、プロンプト変更、独自の直接API接続を行ってはならない（MUST NOT）。通常処理を妨げない。

#### Scenario: Normal model execution
- **WHEN** OpenCodeで通常のモデル処理を実行する
- **THEN** 追加のモデルリクエストなしに記録対象の会話を観測する
- **AND** 元の入力と結果を変更しない

### Requirement: User and assistant text
ユーザー入力とAIの公開文章を取得可能な範囲で原文保存しなければならない（SHALL）。内部推論とシステムプロンプトを独立した記録対象にしない。

#### Scenario: Public and reasoning streams
- **WHEN** 公開テキストとReasoningが発生する
- **THEN** 公開テキストだけを原文として保存する
- **AND** Reasoningを記録しない

#### Scenario: Input modified by another plugin
- **WHEN** Hookで観測した入力と正式受理された入力が異なる
- **THEN** 観測元を区別して両方の原文を保存する
- **AND** 観測不能な改変前原文を推測しない

#### Scenario: Interrupted streaming
- **WHEN** 実行が中断され、観測した未確定の公開テキストがある
- **THEN** 取得可能な断片を未完了と明示して保存する
- **AND** 正常な最終回答と断定しない

### Requirement: Conversation-only capture
一般Tool・Shell・MCP・検索・ファイル操作・差分・Skill・権限・Compactionの入力、出力、操作記録を保存してはならない（MUST NOT）。Subagentと質問の関連付けに必要な観測だけを使用する。一般Toolの内容をMarkdownへ直列化しない。

#### Scenario: Large output and history search
- **WHEN** 一般Toolが大量の結果や過去の履歴を読み出す
- **THEN** Toolの入出力を保存しない
- **AND** AIが公開した会話本文は原文のまま保存する

#### Scenario: File and shell activity
- **WHEN** ファイル編集、Shell実行、またはMCP操作を観測する
- **THEN** 操作の詳細、出力、エラー本文、差分を保存しない
- **AND** Git/VCS差分、Tool Catalogへの追加照会も実行しない

#### Scenario: User question and answer
- **WHEN** 起動元と関連付けられる質問Formとその回答を観測する
- **THEN** 質問と回答を会話として保存する
- **AND** 独立した認証Formや権限確認は保存しない

### Requirement: Lightweight conversation metadata
会話に対応する日時、識別子、モデル・Agent、使用量、経過時間、配送・終了状態は観測できた範囲で保持しなければならない（SHALL）。一般Toolの操作監査や検証成功判定は提供しない。

#### Scenario: Step and session usage
- **WHEN** Stepのモデルと使用量、Sessionの累積使用量を観測する
- **THEN** StepとSession累積の観測範囲を区別する
- **AND** 累積値をStep使用量へ加算しない

#### Scenario: Missing metrics
- **WHEN** モデル、使用量、経過時間が取得できない
- **THEN** 存在しない値を推測・捏造しない

#### Scenario: Assistant reports a file edit
- **WHEN** AIが公開文章に操作結果や検証成功を記載する
- **THEN** AIの原文の報告として保存する
- **AND** 独立に観測された操作結果や検証成功を意味しない
