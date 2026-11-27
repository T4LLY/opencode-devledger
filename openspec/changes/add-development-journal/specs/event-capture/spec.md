## ADDED Requirements

### Requirement: Passive event observation
プラグインはOVAの公開契約を介してOpenCode 2.4.2の公開イベントおよびHookから記録対象を観測しなければならない（SHALL）。記録目的でLLM呼び出し、追加ツール登録、プロンプト変更、Subagent起動、要約、Embeddingを行ってはならない（MUST NOT）。

#### Scenario: Normal model execution
- **WHEN** 通常のモデル応答とツール実行が発生する
- **THEN** OVAを経由したイベントと観測契約のみから記録する
- **AND** 記録に起因する追加モデルリクエストやモデル入力の追加は発生しない

### Requirement: User and assistant text
受理したユーザー入力と観測できた公開Assistant文章を原文で保存しなければならない（SHALL）。内部推論・システムプロンプトを収集してはならない（MUST NOT）。

#### Scenario: Public and reasoning streams
- **WHEN** 公開テキストとReasoningが交互に配信される
- **THEN** 公開テキストのみ記録する
- **AND** Reasoningの本文を保存しない

#### Scenario: Input modified by another plugin
- **WHEN** Prompt Hookの観測値と受付後の本文が異なる
- **THEN** 取得できたそれぞれの本文と観測元を区別する
- **AND** 改変前の原文が取得できなければその制約を示す

#### Scenario: Interrupted streaming
- **WHEN** 公開文章の途中で中断される
- **THEN** 取得できた公開断片を未完了として記録する

### Requirement: Tool and shell observations
ツール名、観測できた入力・出力・Call ID・状態を記録しなければならない（SHALL）。Shellではコマンド、cwd、終了コード、終了シグナルおよび出力を取得可能な範囲で保存する。MCP、検索、Code Mode内のツールを区別し、Skillは名前を記録する。

#### Scenario: Shell output and status
- **WHEN** Shellが終了し終了コードと出力が取得可能である
- **THEN** コマンド、cwd、取得できた出力、終了コードを記録する

#### Scenario: Code Mode nested calls
- **WHEN** Code Modeで複数の内部ツールが実行される
- **THEN** 観測できた内部Call IDごとに操作を記録する
- **AND** 外側のCall IDと一致すると仮定しない

#### Scenario: Truncated output
- **WHEN** 出力が切り詰められていることを観測できる
- **THEN** 取得できた出力を保存し切詰めを明示する

#### Scenario: MCP and search
- **WHEN** MCPまたは検索ツールの入出力を観測する
- **THEN** 取得可能な入出力を記録する
- **AND** ツールの分類根拠を保持する
- **AND** MCP分類はOVAのTool ID・namespaceとMCP一覧の一意な完全一致に基づき、取得不能・曖昧時は推測しない

### Requirement: File and version control observations
ファイル読み込みはパス・範囲・成否のみを保存しなければならない（SHALL）。作成・変更・削除・移動は取得できたパス、差分、行数を記録する。Gitのブランチ・コミットも取得可能なら記録する。

#### Scenario: File read
- **WHEN** File Readの結果にソース全文が含まれる
- **THEN** パス・範囲・成否のみを記録する
- **AND** 汎用ツール結果としても本文を重複保存しない

#### Scenario: File modifications
- **WHEN** ToolまたはSnapshotから変更情報を取得する
- **THEN** 観測できた変更と差分を保持する
- **AND** 変更主体や行数が不明なら断定しない

#### Scenario: Host working diff
- **WHEN** 対象ルートの変更StepについてOVAからworking diffを取得できる
- **THEN** 対応するファイルの差分と行数を観測値として保持する
- **AND** Session/Snapshot固有差分とはみなさず、利用不能時は既存Git・Tool観測を保持する

#### Scenario: Concurrent unrelated edits
- **WHEN** 並列作業によりGit差分に他の変更が含まれる
- **THEN** Git差分という観測元を明示する
- **AND** 全差分をAI自身の変更と断定しない

### Requirement: Runtime metadata and verification
モデル・Provider・Agent、時刻・期間、入力出力トークン、キャッシュ・費用、質問と応答、権限判断、エラー、再試行、Compaction、検証結果を公開APIで観測可能な範囲で記録しなければならない（SHALL）。Compaction要約は保存しない。

#### Scenario: Fallback and retry
- **WHEN** モデル解決候補の後に別モデルで実行される
- **THEN** 候補と実際に使用されたモデルを区別する
- **AND** 観測された再試行とエラーを残す

#### Scenario: Missing metrics
- **WHEN** 費用またはトークンの一部が提供されない
- **THEN** 不明として扱い0と捏造しない

#### Scenario: Verification command
- **WHEN** テストコマンドが終了コード0で終了する
- **THEN** 終了コードと観測できたテスト結果を記録する
- **AND** 終了コードのみから全テスト成功と断定しない

#### Scenario: Compaction and permission
- **WHEN** Compactionまたは質問・権限決定を観測する
- **THEN** 観測できた発生事実や決定を記録する
- **AND** Compaction要約を保存しない

### Requirement: Observation fidelity
観測事実、AIの報告、機械的分類、取得不能を区別しなければならない（SHALL）。未観測情報を推測で確定してはならない（MUST NOT）。

#### Scenario: Assistant reports a file edit
- **WHEN** Assistantが編集を報告するが対応する操作は観測されない
- **THEN** 報告は公開文章として記録する
- **AND** 観測済みファイル変更としては扱わない
