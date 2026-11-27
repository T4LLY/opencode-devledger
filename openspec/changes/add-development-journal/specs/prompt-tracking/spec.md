## ADDED Requirements

### Requirement: One record per accepted input
正式に受理されたユーザー入力1件につき独立したMarkdownを生成しなければならない（SHALL）。同じ文章でもMessage IDが異なる場合は別記録とする。

#### Scenario: Repeated identical input
- **WHEN** 同一本文を2回送信し異なるMessage IDで受理される
- **THEN** 2件の記録が生成される

#### Scenario: Cancelled queued input
- **WHEN** 受理済み入力が配送される前に取り消される
- **THEN** 該当記録にキャンセルを残す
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
- **THEN** 観測できた関連Message IDと共有イベントの識別子を保持する
- **AND** 単独の因果帰属を主張しない

#### Scenario: Unresolved event
- **WHEN** イベントの帰属を確定できない
- **THEN** 関連が確かな場合は不明を明示する
- **AND** 無関係な記録へ混入させない

### Requirement: Attempts and branches
再試行・再開・再生成・編集・分岐は観測できたIDに従い関連付け、過去の記録を上書きしてはならない（MUST NOT）。

#### Scenario: Retry of same prompt
- **WHEN** 同一Message IDに対する再試行を観測する
- **THEN** 取得した会話を既存記録に追記し、観測されたStep・Message IDで区別する。専用の再試行ログは生成しない

#### Scenario: New message in branch
- **WHEN** 編集または分岐により新しいユーザーMessage IDを観測する
- **THEN** 別記録を生成する
- **AND** 観測できた分岐元を保持する

#### Scenario: Resume known record
- **WHEN** セッション再開時に既存記録との対応が証明できる
- **THEN** 既存記録へ追記する

### Requirement: Execution outcome and result
正常終了、失敗、中断を観測された状態として記録しなければならない（SHALL）。正常なStepの `finish: stop` に対応する公開文章を最終回答候補として区別し、Execution終了状態とは別に記録する。識別できない場合はその旨を記録する。

#### Scenario: Normal terminal response
- **WHEN** 失敗していないStepの `finish: stop` と対応する公開文章が観測される
- **THEN** 後続のStepやExecutionの終了を待たず、そのStepの起動元の記録で原文を最終回答候補として取得可能にする
- **AND** 意味的に最終回答であることやExecutionの成功を保証しない

#### Scenario: Execution fails
- **WHEN** 失敗または中断イベントが到着する
- **THEN** 対応する状態を保存する
- **AND** 正常終了や存在しない回答を生成しない

#### Scenario: No terminal text
- **WHEN** 正常終了するが対応する公開テキストがない
- **THEN** 最終回答を取得不能として記録する
