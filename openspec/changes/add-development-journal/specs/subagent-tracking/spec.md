## ADDED Requirements

### Requirement: Child origin tracking
Subagentへの委譲プロンプト、公開文章、発言者、観測された応答テキストを取得可能な範囲で起動元のユーザー記録に関連付けなければならない（SHALL）。

#### Scenario: Known parent call
- **WHEN** 親CallとChild Sessionの関連が観測される
- **THEN** 子の会話を起動元ユーザー記録に関連付ける。一般Toolの入出力は保存しない
- **AND** 親子の識別子はメモリ内で保持し、子の発言者を親と区別する

#### Scenario: Unknown origin
- **WHEN** 親セッションだけが判明し起動元Messageが不明である
- **THEN** 関連不明として扱う
- **AND** 最新入力に推測で帰属させない

### Requirement: Background completion
バックグラウンド作業は同一Recorder内で親Executionの終了後も起動元との関連を保持しなければならない（SHALL）。内部通知をユーザー入力として数えてはならない（MUST NOT）。

#### Scenario: Late completion
- **WHEN** 親Execution終了後に別の入力が届き、その後古いSubagentが完了する
- **THEN** 起動元が確定している場合は元の記録に追記する
- **AND** 実行やJobの状態自体は保存しない

#### Scenario: Synthetic notification
- **WHEN** Subagent完了がSynthetic Messageとして配送される
- **THEN** ユーザープロンプト用の新規記録を生成しない

### Requirement: Subagent conversation deduplication
同一Recorder内で同一親Session・Message・Callの同一方向・同一本文の会話を、HookとHost Eventの両経路で重複して保存してはならない（MUST NOT）。異なる観測本文は区別する。

#### Scenario: Request and response observed twice
- **WHEN** 同じSubagentの依頼または応答をHookとHost Eventで観測する
- **THEN** 同一本文は一度だけ保存する
- **AND** 内容が異なる場合は別の観測表現として保存する

#### Scenario: Background acknowledgment
- **WHEN** 戻り値がバックグラウンド実行中と判明する
- **THEN** 実行中の戻り値を会話の応答として保存しない
- **AND** 子の公開文章と実際の背景結果通知は保存する
