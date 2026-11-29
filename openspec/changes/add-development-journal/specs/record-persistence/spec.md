## ADDED Requirements

### Requirement: Concurrent writes
ファイル生成・追記は同一プロセスと複数プロセスの競合で正常な記録を破損させてはならない（MUST NOT）。作成したRecorderだけが追記できる。

#### Scenario: Concurrent creation
- **WHEN** 同一ハッシュの記録を2プロセスが同時に作成しようとする
- **THEN** 正本は1ファイルであり既存内容を上書きしない
- **AND** 作成できなかったRecorderはその記録を引き継がない

#### Scenario: Concurrent append
- **WHEN** 作成したRecorderが複数の会話を追記する
- **THEN** 排他で発言境界を保つ
- **AND** 他のRecorderは既存記録に追記しない

#### Scenario: Lock unavailable
- **WHEN** 排他の安全性を確保できない
- **THEN** 当該書き込みを停止し警告する
- **AND** 通常のOpenCode処理は継続する

### Requirement: Event identity and ordering
同一Recorder内で識別可能な同一イベントは同一記録に重複保存してはならない（MUST NOT）。観測元のEvent ID・Sequence・Call ID等はメモリ内でのみ利用し、永続的なイベント索引を追加しない。

#### Scenario: Duplicate delivery
- **WHEN** 同一Recorderに同一Event IDを再配送する
- **THEN** 同じ記録に重複追記しない

#### Scenario: Restart and duplicate
- **WHEN** 再起動後に既に保存した記録の受付または配送を受け取る
- **THEN** 既存ファイルに追記せず、新しい記録として生成しない
- **AND** 新規のユーザー入力は通常どおり記録する

#### Scenario: Out of order events
- **WHEN** イベントが観測元Sequenceと異なる順で到着する
- **THEN** 関連付けはメモリ内のSequenceを考慮し、発言の観測日時を記録する
- **AND** 追記順を元イベント順と偽らない

### Requirement: Failure isolation and preservation
保存済みの履歴を障害後も変更せず保持しなければならない（SHALL）。不完全な末尾や停止期間の完全復旧を提供しない。保存エラーをOpenCodeの通常処理へ伝播させない。

#### Scenario: Partial write crash
- **WHEN** 追記中にプロセスを強制終了し末尾が不完全になる
- **THEN** 保存されたバイトをそのまま保持する
- **AND** 再起動したRecorderは既存ファイルを切り戻したり追記したりしない

#### Scenario: External file modification
- **WHEN** 追記前に記録のサイズ・ファイル識別情報または更新日時の変化を検出する
- **THEN** その記録への書き込みを停止し、既存データを変更しない

#### Scenario: Disk access failure
- **WHEN** 保存先に書き込めない
- **THEN** 本文や認証情報を含まない警告を記録する
- **AND** 通常のAI処理は継続する

#### Scenario: Normal shutdown
- **WHEN** プラグイン終了時に未処理の書き込みが残る
- **THEN** 利用可能な終了処理でキューをFlushする
- **AND** 未保存が残る場合は取得可能な範囲で警告する

#### Scenario: Observation stopped and restarted
- **WHEN** 停止後にRecorderを再起動する
- **THEN** 停止前の記録への追記や停止中のイベントの再構築は行わない
- **AND** 非公開ホストストレージへのアクセスを行わない
