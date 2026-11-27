## ADDED Requirements

### Requirement: Concurrent writes
ファイル生成・追記は同一プロセスと複数プロセスの競合で正常な記録を破損させてはならない（MUST NOT）。

#### Scenario: Concurrent creation
- **WHEN** 同じ完全IDの記録を2プロセスが同時に作成しようとする
- **THEN** 正本は1ファイルであり既存内容を上書きしない

#### Scenario: Concurrent append
- **WHEN** 2プロセスが同じ記録へ異なるイベントを追記する
- **THEN** 両イベントは混線せず完全な境界で保存される

#### Scenario: Lock unavailable
- **WHEN** 排他の安全性を確保できない
- **THEN** 当該書き込みを停止し警告する
- **AND** 通常のOpenCode処理は継続する

### Requirement: Event identity and ordering
識別可能な同一イベントは同一記録内で重複保存してはならない（MUST NOT）。観測元のEvent ID・Aggregate ID・Sequence・Call ID等を区別し、共有イベントには横断集計で識別可能な同じIDを保持する。

#### Scenario: Duplicate delivery
- **WHEN** 同一Event IDを再配送する
- **THEN** 同じ記録に重複追記しない

#### Scenario: Restart and duplicate
- **WHEN** 再起動後に既に保存した識別可能なイベントを受け取る
- **THEN** ディスクの記録を照合し重複追記しない

#### Scenario: Out of order events
- **WHEN** イベントが観測元Sequenceと異なる順で到着する
- **THEN** 元のSequenceと観測時刻を保持する
- **AND** 追記順を元イベント順と偽らない

### Requirement: Failure isolation and recovery
保存済みの完全な履歴を障害後も保持しなければならない（SHALL）。公開APIで再取得できないデータの完全復旧を保証しない。保存エラーをOpenCodeの通常処理へ伝播させない。

#### Scenario: Partial write crash
- **WHEN** 追記中にプロセスを強制終了し末尾が不完全になる
- **THEN** 完全に保存済みの記録を維持する
- **AND** 不完全な末尾を検出し安全に復旧するか警告して停止する

#### Scenario: Disk access failure
- **WHEN** 保存先に書き込めない
- **THEN** 本文や認証情報を含まない警告を記録する
- **AND** 通常のAI処理は継続する

#### Scenario: Normal shutdown
- **WHEN** プラグイン終了時に未処理の書き込みが残る
- **THEN** 利用可能な終了処理でキューをFlushする
- **AND** 未保存が残る場合は取得可能な範囲で警告する

#### Scenario: Observation stopped and restarted
- **WHEN** a new delivery resumes an existing journal after observation has stopped
- **THEN** the journal SHALL identify the resumed coverage as live observations only
- **AND** it SHALL NOT claim to reconstruct the missing interval or use private host storage to replay it
