## ADDED Requirements

### Requirement: Non-interference
プラグインは既存のプロンプト、Shell設定、モデル選択、Agent管理、権限、Compaction、ツール出力を変換・圧縮する他プラグインの処理を変更してはならない（MUST NOT）。

#### Scenario: Coexisting mutating hook
- **WHEN** 別プラグインがツール結果を変更する
- **THEN** 記録プラグインは元オブジェクトを変更しない
- **AND** 観測した値をコピーし、観測範囲を偽らない

#### Scenario: Existing PowerShell wrapper
- **WHEN** 既存のPowerShellラッパーでOpenCodeを使用する
- **THEN** 追加Shellラッパーや環境変数を要求しない

### Requirement: OVA compatibility boundary
プラグインは `@t4lly/opencode-version-adapter` のパッケージルートから公開契約を利用し、`createOpenCodeServerPlugin` をサーバーエントリーポイントにしなければならない（SHALL）。ネイティブContextへのアクセス、OpenCode固有Hookの直接登録、OVA内部import、独自世代判定による接続は行ってはならない（MUST NOT）。opaqueイベントの検証・分類はDevLedgerの責務とする。必須CapabilityはserverLifecycle、sessionInspection、hostEventDelivery、executionObservationに限定し、Tool Catalog・VCS Diffや記録に不要な能動Capabilityは要求しない。

#### Scenario: Public adapter integration
- **WHEN** プラグインを2.4.2で起動する
- **THEN** OVAの公開エントリーポイントと必要なCapabilityを通じて接続する
- **AND** OVAの内部モジュールやネイティブContextに依存しない

#### Scenario: Missing observation fields
- **WHEN** OVAの公開契約で必要なSubagentの会話や起動元Message IDその他の観測値が得られない
- **THEN** 既存のopaqueイベントを含め取得可能性を検証する
- **AND** 不足する必須機能はOVA側の独立したOpenSpec変更で契約を拡張し、検証済みの版を採用するまで該当要件を完了扱いしない
- **AND** 直接APIへの迂回、疑似値での補完、既存要件の無断削減を行わない

#### Scenario: Recorder callback failure
- **WHEN** OVAからのイベント処理中に記録エラーが発生する
- **THEN** 記録側で失敗を隔離し、本文を含めず診断する
- **AND** OVAの購読をコールバック例外で停止させず、OpenCodeの通常処理を妨げない

#### Scenario: Required capability unavailable
- **WHEN** 必須Capabilityを初期化できない
- **THEN** OVAのfail-closed動作に従い記録を開始せず診断する
- **AND** ホストの通常処理が継続することを実機で検証し、確認できない場合は導入を完了扱いしない

#### Scenario: Adapter ownership
- **WHEN** 記録機能が停止または再ロードされる
- **THEN** OVAのライフサイクルとAbortSignalを尊重して新規受理を停止する
- **AND** 受理済み記録のみ安全にFlushし、購読を解放する
- **AND** 永続化、記録分類、関連付け、ロックはDevLedgerが所有する

### Requirement: Target release verification
OpenCode 2.4.2、検証済みOVA依存バージョン、Windows 11、Node.js 24.20.0、PowerShell 7、ツール出力を変換・圧縮する他プラグインの対象構成で互換性を検証しなければならない（SHALL）。取得できない情報と未検証項目を区別し、要件との矛盾を無断で解消しない。

#### Scenario: Target compatibility run
- **WHEN** 対象環境で通常・並列・中断・追加指示・Subagentの実行を試験する
- **THEN** 実際に取得できたイベント、ID、出力の範囲を記録する

#### Scenario: Unsupported mandatory behavior
- **WHEN** 公開APIでは必須要件を実現できないと判明する
- **THEN** 未達要件と根拠を報告して仕様変更を相談する
- **AND** 検証済みまたは実装完了と偽らない

### Requirement: Reproducible verification
型チェック、Lint、Build、TestおよびOpenSpec strict検証を一括で実行し結果を個別に確認できなければならない（SHALL）。

#### Scenario: One check fails
- **WHEN** 一括検証中に一項目が失敗する
- **THEN** 他の検証も実行される
- **AND** 最後に失敗を含む各結果と全体の成否を報告する
