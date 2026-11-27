## ADDED Requirements

### Requirement: Child origin tracking
Subagentの公開文章、委譲内容、Agent・モデル、操作、結果を取得可能な範囲で起動元のユーザー記録に関連付けなければならない（SHALL）。

#### Scenario: Known parent call
- **WHEN** 親CallとChild Sessionの関連が観測される
- **THEN** 子のイベントを起動元ユーザー記録に関連付ける
- **AND** 親子の識別子を保持する

#### Scenario: Unknown origin
- **WHEN** 親セッションだけが判明し起動元Messageが不明である
- **THEN** 関連不明として扱う
- **AND** 最新入力に推測で帰属させない

### Requirement: Background completion
バックグラウンド作業は親Executionの終了後も起動元との関連を保持しなければならない（SHALL）。内部通知をユーザー入力として数えてはならない（MUST NOT）。

#### Scenario: Late completion
- **WHEN** 親Execution終了後に別の入力が届き、その後古いSubagentが完了する
- **THEN** 起動元が確定している場合は元の記録に追記する
- **AND** 親Executionの状態とJobの状態を区別する

#### Scenario: Synthetic notification
- **WHEN** Subagent完了がSynthetic Messageとして配送される
- **THEN** ユーザープロンプト用の新規記録を生成しない
