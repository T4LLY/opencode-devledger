## ADDED Requirements

### Requirement: Project-local storage
履歴は対象プロジェクトルート直下の `.journal/` に保存しなければならない（SHALL）。グローバルDBを使用せず、Shellのcwd変更で保存先を切り替えない。

#### Scenario: Different projects
- **WHEN** 複数プロジェクトを同時に開く
- **THEN** 各プロジェクトの履歴はそれぞれのルートに保存される

#### Scenario: Shared server project root
- **WHEN** 同一サーバー内の複数の作業ディレクトリに同じホストプロジェクトルートが通知される
- **THEN** 確認済みのセッション所属ディレクトリから各Git worktreeの境界を解決し、境界外のホストルートを使用しない
- **AND** 非Gitでは確認済みの作業ディレクトリに保存する
- **AND** 解決不能時は書き込まず警告する。既存履歴は自動移動しない

#### Scenario: Worktree and non-Git
- **WHEN** Git Worktreeまたは非Gitプロジェクトを開く
- **THEN** 対象ルートに履歴を保存する

### Requirement: Local Git exclusion
履歴書き込み前に `.journal/.gitignore` に `*` の除外設定を準備しなければならない（SHALL）。ルートの `.gitignore` と `.git/info/exclude` を変更しない。既存の設定を無断上書きしない。

#### Scenario: New journal directory
- **WHEN** Gitリポジトリに初めて記録する
- **THEN** 履歴ファイルに先立ちローカルのignoreが作成される
- **AND** 通常のGit追加で履歴とignore自体が除外される

#### Scenario: Tracked or conflicting journal
- **WHEN** 履歴が既にGit追跡済み、または既存のignoreと衝突し安全な除外を確認できない
- **THEN** 該当する記録を書き込まず警告する
- **AND** Gitの追跡状態やユーザー設定は無断変更しない

### Requirement: Local plaintext policy
記録はローカル平文として保存し、記録目的の外部送信、機密検出、自動マスキング、暗号化、自動削除を行ってはならない（MUST NOT）。環境変数や認証ヘッダーを独立した収集対象にしない。

#### Scenario: Secret in observed original
- **WHEN** 対象のプロンプトや公開会話に秘密文字列が含まれる
- **THEN** 収集対象の原文は自動マスキングされない
- **AND** 記録用の外部送信を行わない

#### Scenario: Shell environment metadata
- **WHEN** Hookに環境変数や認証用構造化フィールドが含まれる
- **THEN** 独立した環境・認証情報の収集は行わない

#### Scenario: Retention and uninstall
- **WHEN** 履歴が長期保存される、またはプラグインを停止する
- **THEN** 自動削除しない
