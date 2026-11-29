## ADDED Requirements

### Requirement: One record per accepted input
正式に受理されたユーザー入力1件につき独立したMarkdownを生成しなければならない（SHALL）。同じ文章でもMessage IDが異なる場合は別記録とする。

#### Scenario: Repeated identical input
- **WHEN** 同一本文を2回送信し異なるMessage IDで受理される
- **THEN** 2件の記録が生成される

#### Scenario: Cancelled queued input
- **WHEN** 受理済み入力が配送される前に取り消される
- **THEN** 入力本文は維持し、配送状態は保存しない
- **AND** 実行済みとは扱わない

#### Scenario: Failed acceptance
- **WHEN** Hookは観測されたが正式受付が成立しない
- **THEN** 正式受理済みの入力記録として扱わない

### Requirement: Explicit execution association
Session、Message、Step、Call等の関連付けを使い、並列実行と配送順を区別しなければならない（SHALL）。最新入力のみを根拠とする帰属を禁止する（MUST NOT）。

#### Scenario: Parallel sessions
- **WHEN** 同一プロジェクト内で2セッションが並行実行される
- **THEN** 両セッションのイベントが混在しない

#### Scenario: Additional queued prompt
- **WHEN** Aの実行中にBを受理するがBは未配送である
- **THEN** Bの記録を作成する
- **AND** 既に実行中の操作をBへ帰属させない

#### Scenario: Shared steer execution
- **WHEN** BとCが同じStepへ配送され操作が共有される
- **THEN** メモリ内で観測できた起動元を保持し、各記録に会話を関連付ける
- **AND** 単独の因果帰属を主張しない

#### Scenario: Unresolved event
- **WHEN** イベントの帰属を確定できない
- **THEN** 本文を推測して追加せず、必要に応じ警告する
- **AND** 無関係な記録へ混入させない

### Requirement: Attempts and branches
再試行・再開・再生成・編集・分岐は観測できたIDに従い関連付け、過去の記録を上書きしてはならない（MUST NOT）。

#### Scenario: Retry of same prompt
- **WHEN** 同一Message IDに対する再試行を観測する
- **THEN** 同一Recorderが作成した記録にだけ取得した会話を追記し、Step・Message IDはメモリ内で区別する。専用の再試行ログは生成しない

#### Scenario: New message in branch
- **WHEN** 編集または分岐により新しいユーザーMessage IDを観測する
- **THEN** 別記録を生成する
- **AND** 分岐元は関連付けのためにのみ利用する

#### Scenario: Resume known record
- **WHEN** 同一Recorder内で配送が観測され起動元記録との対応が証明できる
- **THEN** 起動元記録へ追記する。再起動前・他Recorderのファイルには追記しない

### Requirement: Public response preservation
AIの公開された文章を、途中説明と最終回答に分けず一度だけ保存しなければならない（SHALL）。Execution状態の記録、Resultへの複製、最終回答の意味的な判定は行わない。

#### Scenario: Normal response
- **WHEN** 対応する公開文章が確定する
- **THEN** 後続StepやExecutionの終了を待たず起動元に原文を保存する
- **AND** 正常停止や終了通知で同じ原文を再保存しない

#### Scenario: Execution fails
- **WHEN** 失敗または中断イベントが到着する
- **THEN** 観測済みの未確定文章があれば未完了と区別して保存する
- **AND** 存在しない回答や実行結果を生成しない

#### Scenario: No terminal text
- **WHEN** 正常終了するが対応する公開テキストがない
- **THEN** 追加の回答や状態ログを生成しない
