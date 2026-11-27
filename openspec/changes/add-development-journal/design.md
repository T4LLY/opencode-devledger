# Design: Development Journal

## Context

対象はOpenCode 2.4.2、Windows 11、Node.js 24.20.0、PowerShell 7、既存のShellラッパーおよびツール出力を変換・圧縮する他プラグインとの共存。新規単一TypeScript/npmパッケージとする。設定ファイルは初期実装では追加しない。実装前に固定バージョンの型・サーバー実装と実機のイベント配送を照合する。V1のHook Mapは前提にしない。接続ライブラリはOVA（`@t4lly/opencode-version-adapter`、提供ソース0.5.1を調査基準）とする。OVAが複数世代のローダー形状を持っていてもDevLedgerの受け入れ対象は2.4.2のみであり、V1互換を追加要件としない。

## Goals / Non-Goals

- Goals: 追加LLMトークンゼロ、プロンプトごとの原文と観測事実の永続化、曖昧な帰属の明示、障害時の非干渉、標準Markdownによる既存ツール互換。
- Non-Goals: 独自CLI、Markdown検索パーサー、検索エンジン・インデックス、DB、LLM要約・Embedding・再ランキング・記憶注入、独自Shellラッパー、独自ファイル監視、機密検出・マスキング・暗号化、自動削除。

## Decisions

### 1. 責務分離

```text
src/
  index.ts
  collector/       # OVA公開契約の接続、イベント受領・コピー、観測値の取得
  normalizer/      # 許可した項目の射影、イベント型・観測元・完全性
  tracking/        # Session/Prompt/Step/Call/Subagentの関連付け
  storage/         # Markdown生成、書き込みキュー、排他・復旧、Git除外、ID
  schema/          # 記録とイベントの型・スキーマバージョン
tests/
docs/
openspec/
```

OpenCode固有の接続・Hook登録・SDK応答の変換はOVAに限定する。CollectorはOVAのパッケージルートからのみimportし、`createOpenCodeServerPlugin` の戻り値をdefault exportする。ネイティブContext、内部import、別の直接接続、世代別ローダー分岐を設けない。`hostEventDelivery` が渡すunknownのイベントの検証と記録用イベントへの射影は、OVAのopaqueイベント契約に従いDevLedgerのNormalizerが担う。Hookは必要な値をコピーし、元オブジェクトを変更しない。重いI/Oは記録用のキューで処理する。失敗は本体へ伝播させず、本文や機密情報を含めない警告を出す。初期化・終了で購読とキューの寿命を管理する。責務が集中する場合やLOCが600を超える場合は分割を検討するが、機械的に分割しない。

### 2. OVA接続境界とAPIの根拠

OVA 0.5.1の `docs/usage.md`、`src/server-plugin.ts`、`src/contract/` および `src/adapters/v2/` を根拠とする。ネイティブAPIの下表はOVA側のマッピングを検証するための資料であり、DevLedgerが直接呼び出すAPI一覧ではない。

| OVA公開契約（0.5.1） | 使用可能な範囲・不足 |
|---|---|
| `createOpenCodeServerPlugin`, `createBindings`, `requiredCapabilities`, `diagnostics` | ローダー統一、必要な機能の宣言、Session取得器の受領、本文を含めない診断 |
| `CAPABILITIES.serverLifecycle`, `lifecycleCleanup` | 購読解除と終了時キュー処理。停止順序とAbortSignalを実機検証 |
| `CAPABILITIES.hostEventDelivery` | `unknown` のホストイベントと `AbortSignal`。V2側は `event.subscribe()` のAsyncIterableを購読する。イベント名・完全性は契約で保証されない |
| `CAPABILITIES.sessionInspection`, `sessionInspection.get()` | ID、parentID、directory、workspaceId。子の起動元Call/Messageや正確なプロジェクトルートは保証されない |
| `CAPABILITIES.sessionAgentModelObservation` | Session、Agent、Provider、Modelの要求時の識別子。実使用量やStep IDは含まない |
| `CAPABILITIES.toolBeforeExecution` | Session ID、Tool名、Call IDのみ。入力・Agent・Message ID・Code Mode属性は公開しない |
| `CAPABILITIES.successfulToolCompletion` | 成功時のSession ID、Tool名、引数のみ。Call ID・結果・エラーを公開しないため、完全なTool観測の代替にしない |
| `CAPABILITIES.sessionTopology` | V2ではunsupported。必須Capabilityとして指定しない |

既存契約で実際に必要な機能だけを宣言する。最低限の候補はserverLifecycle、hostEventDelivery、sessionInspectionであり、追加の観測契約は必要性を検証して宣言する。modelRequestGate、customToolRegistration、Session操作・Worktree操作等、記録に不要な能動機能は要求しない。既存のbefore Hookは待機可能な契約なので、使用する場合もI/Oや記録の完了を待たない。イベントコールバックはコピー・キュー投入を短時間で行い、例外を外へ投げない。OVA 0.5.1のV2イベントポンプはコールバックの失敗で停止するため、失敗隔離を必須とする。終了時は新規受理を止め、キャンセル済みコールバックが新たな処理を開始しないようにし、既に受理したキューのみ安全に処理する。購読停止・Flushの順序は実機確認する。

不足する観測経路（受付前Prompt、Toolの完全な開始・成功・失敗、Shell情報・出力取得、Idle、VCS/差分、Subagent起点、プロジェクトルート等）は、まず2.4.2でopaqueイベントおよび既存のOVA契約から取得できるか照合する。必要な値が得られない場合、OVA側に汎用的かつ読み取り専用の観測契約を追加する独立したOpenSpec Changeを作成し、既存契約の互換性を保持して実装・検証する。新しいCapability名・具体的型はOVA側で決定する。DevLedger固有のイベント分類、関連付け、Markdown、Git除外、ロック、保存ポリシーはOVAへ移さない。OVAの実装やバージョン更新は別リポジトリで管理し、検証済みの依存バージョンをDevLedgerで固定する。0.5.1で2.4.2に対応済みとはみなさない。

初期化で必須契約が利用不能なら記録プラグインのみ失敗として診断し、不完全な記録を正常と扱わない。OVAのfail-closed契約を回避しない。ホストの通常処理が継続することを2.4.2の実ローダーで確認し、継続を保証できない場合は導入を完了扱いせず仕様を相談する。


前段調査の固定参照はOpenCode commit `fc31a485317970bcf6be7b431a9830aaef875731`。以下は実装時に照合する対象であり、型の存在だけでイベント配送や完全性を保証しない。

- [Plugin lifecycle](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/plugin/src/promise/plugin.ts)
- [Session hooks](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/plugin/src/promise/session.ts)
- [Tool hooks](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/plugin/src/promise/tool.ts)
- [Session events](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/schema/src/session-event.ts)
- [Session messages](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/schema/src/session-message.ts)
- [Inbox schema](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/schema/src/session-inbox.ts)
- [Inbox implementation](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/core/src/session/inbox.ts)
- [Tool implementation](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/core/src/tool.ts)
- [Event identity](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/schema/src/event.ts)
- [Shell schema](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/schema/src/shell.ts)
- [Session diff](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/core/src/session/diff.ts)
- [Subagent report](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/core/src/session/execution/subagent-report.ts)
- [Subagent completion](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/core/src/session/subagent-completion.ts)

候補経路:

| 対象 | 観測経路 | 制約 |
|---|---|---|
| 入力 | `prompt` Hook、Inbox enqueued/delivered/cancelled | Hook順による改変前原文の取得限界 |
| 公開文章 | `session.text.*`、Step/Execution、`experimental.idle` | 終端文章は最終回答候補であり、明示的意味分類ではない |
| モデル・Agent・使用量 | Step、`experimental.model.resolve`、Retry | 解決候補と実使用を区別、欠損を0にしない |
| ツール | `execute.before` / `execute.after`、関連イベント | Code Mode内部Call IDは外側と異なる |
| Shell | Shell情報・出力ファイルまたは公開取得経路 | ファイル寿命、直接実行・Tool実行の差、切詰め |
| ファイル | Tool、Step、Snapshot/VCS | 読み込み本文は対象外、変更主体や正確な行数が不明な場合あり |
| MCP/検索/Skill | Tool情報、Skillイベント | ツール種別・内部処理の観測限界 |
| 質問・権限 | Form/Permissionの公開経路 | 質問、回答、決定の実機確認が必要 |
| Subagent | 親子セッション、Call/Job、通知 | 起動元IDが公開されない場合あり |
| Compaction | Compactionイベント | 発生情報のみ、要約や内部コンテキストは取得しない |

イベント名、フィールド、購読範囲、実行順序は2.4.2の実際のAPIで確定する。非公開DBや内部モジュールの直接importは採用しない。ネイティブ公開APIへの接続もOVAを通す。実現不能な必須要件が判明した場合は黙って削減せず、OpenSpecの変更をユーザーへ相談する。

### 3. 入力・実行・帰属

受付前Hookの文字列を短時間保持し、正式なInbox受付時にMarkdownを生成する。両者が異なる場合は観測元を明示し、改変後の入力を改変前原文と偽らない。受付が成立しない入力は正式記録として数えない。ユーザーによる入力とSynthetic Message、Compaction、Subagentの内部プロンプトを区別する。

Session IDとMessage IDを基本の記録キーとし、配送、実行、Step、Callの関連は独立して保持する。最新プロンプトのみに帰属させない。追加指示は独立記録とし、配送前は既存実行に帰属させない。複数の配送済み入力が共有する実行は関連Message IDを保存する。開始済みCallの帰属は完了時に変更しない。帰属不能なイベントは確定した記録に混入させず、関連が確かな場合のみ「不明」と明示して記録し、それも無理な場合は本文を破棄して欠落を警告する。

共有実行の具体案: 関連が確定した各記録に同じ観測イベントID・関連Message IDを付けて必要な内容を追記する。これは各ファイルを既存CLIで独立して読めるようにするための設計選択であり、個別の因果帰属を意味しない。共有分の使用量・費用の横断集計はイベントIDで重複排除する。複製が問題になる場合は参照方式への変更を相談する。

再試行は同じ入力に追記。新しいMessage IDの編集・再生成・分岐は新規記録として、観測できた起点を保持する。同じIDの再生成は試行を区別して追記し、過去の記録を上書きしない。再開時に根拠あるIDが得られる場合のみ既存記録へ追記する。

### 4. Subagentと終了

子セッションの起動元Call/Messageが確定すれば元のユーザー記録へ追記する。親セッションの最新入力への自動帰属は禁止。バックグラウンド結果通知はユーザー入力ではない。親のExecution終了とバックグラウンド作業終了は異なる状態として記録する。起点が証明できない場合は関連不明扱いとする。 起動元が確定したSynthetic通知は受付時に通知内容を記録し、配送時に起動元との関連を再確認した上で後続Stepの関連入力集合に加える。未配送・キャンセル・起点不明・子セッション再利用による曖昧化では集合に加えない。通知用の新規Prompt記録は生成しない。他の配送済み入力と共有する場合は既存の共有実行規則を適用する。

公開文章は確定テキストを優先し、ストリーミング中断時に取得できた断片は未完了と表示する。Reasoningは全段階で除外。Executionの正常終了と対応する最後のモデル応答を最終回答候補にする。文章がない場合や識別不能な場合に最終回答を捏造しない。失敗、中断、正常終了、後続のバックグラウンド通知を分けて追記する。

### 5. 永続形式

2.4.2の実機プローブでは同一プロセス内の異なるプロジェクトバインディングに同じイベントが配送された。エンベロープのlocation.directoryを正規化時に保持し、バインディングのディレクトリと照合する。workspaceが必要なのに欠落する場合とlocationを持たないイベントはSession Inspectorを使い、所属不明のまま記録しない。受付時のSession Inspectorによる確認も維持する。Session移動が既知なら旧バインディングの帰属を無効化する。使用量更新はSession累積値として区別し、Step使用量に加算しない。観測したIdleだけで最終回答を確定しない。

保存先は対象プロジェクトルート `.journal/`。OVAのSessionInfo.directoryが常にプロジェクトルートであるとは仮定しない。セッション所属と一致するバインディングの作業ディレクトリからGit worktree rootを読み取り専用で解決し、ホストのprojectDirectoryはそのworktree内かつ作業ディレクトリの祖先の場合のみ使用する。非Gitでは確認済み作業ディレクトリを使用する。解決不能時は書き込まず警告する。ホストworking diffは修正済みルートとホストルートが一致する場合のみ利用する。既存履歴は移動しない。Gitの場合も任意のShell cwdに追随させない。Worktreeは対象ルートごとに独立させる。非Gitプロジェクトも対応する。ファイル名は受付時ローカル日付と、Session ID・Message IDの曖昧性のない直列化（例: JSON配列のUTF-8）に対するSHA-256先頭16桁（64bit）。完全なIDを照合し、衝突時は既存ファイルを上書きしない。衝突時の別名割当はスキーマの変更になるため、初期案では記録を中止して警告する。

UTF-8、YAML Front Matter、固定のH1見出し `Prompt`、`Timeline`、`Result`、`Statistics`。イベントH2は `Assistant`、`Shell`、`MCP` 等の固定分類で、日時やIDは本文メタデータとする。後続イベントがあればH1の再出現を許す。Front Matterの不変情報以外は追記し、最新状態は最後の該当Statisticsで確認する。履歴の時系列は追記順と観測元シーケンス・時刻を区別する。

外部由来の文字列は見出しやYAMLキーに直接展開せず、適切にエスケープしたメタデータまたはコードフェンス内へ格納する。フェンスは行頭に現れるチルダ列より長くする（最低3）。開始・終了フェンスは行頭に置く。保存原文のUTF-8バイト長を明記し、閉じフェンス用に追加した改行と原文を区別する。CRLF、LF、末尾改行なし、日本語、Markdown見出し、コードフェンス、YAML風文字列のケースを検証する。既存CLIの表示が正規化しても、ディスクの本文は原文のまま保持する。添付バイナリはメタデータと観測可能な参照のみ。

````markdown
---
schema: 1
id: a8f32b91e7264f10
session: ses_example
message: msg_example
created: "2026-11-27T09:15:00+09:00"
---

# Prompt

- Source: prompt-hook
- Bytes: 12

~~~text
Hello world!
~~~

# Timeline

## Shell

- Event ID: evt_example
- Call ID: call_example
- Exit code: 0
- Output completeness: observed

~~~powershell
cargo test
~~~

# Result

- Classification: terminal-response-candidate

~~~text
テストが完了しました。
~~~

# Statistics

- Execution status: completed
- Background jobs: 1

# Timeline

## Subagent Completed

- Event ID: evt_example_2

# Statistics

- Execution status: completed
- Background jobs: 0
````

実装では各イベントの観測元、利用可能なID・時刻・完全性を明記する。例は構造を示すもので全フィールドを網羅しない。

### 6. 記録範囲と正確性

入力・公開文章・最終回答候補・Shellコマンドと出力・MCP入出力・検索結果・取得可能なファイル差分・エラーは原文を保持する。File Readはパス・範囲・成否のみで、本文は保存しない（汎用Tool結果の保存でも同じ除外を適用）。Skillは名前。Gitブランチ・コミット、質問と応答、権限の判断、モデル、トークン、キャッシュ、費用、期間は公開情報から観測できる範囲で記録する。明示されたエラーや再試行、使用量欠損を区別する。

Shell成功は終了コードとして記録し、任意コマンドの意味的成功や全テスト合格を推定しない。検証コマンドと観測できた個別結果を保存する。Git差分やSnapshotは変更の観測であり、並列作業の変更主体を断定しない。出力の切詰め・取得不能・圧縮後のみ取得の場合はそれを明示する。ツール出力を変換・圧縮する他プラグインの登録順や内部圧縮によって原文が観測できない場合は、圧縮前と偽らない。

### 7. 排他・復旧・ローカル保護

最初に `.journal/.gitignore` を準備する。内容は `*` の一行。既存設定が同等の除外を実現する場合は尊重し、衝突時は勝手に上書きしない。除外不能またはGit追跡済みの記録は安全側に倒して書き込まず警告する。ルートのignoreや `.git/info/exclude` は変更しない。Gitでない場合も同じファイルを生成する。

ファイル単位の書き込みキュー、複数プロセスで共有できる排他、排他的な新規作成を使う。Windowsで有効な排他方式は実装前スパイクで検証し、ロック解放や古いロックの回収が安全にできない場合は書き込みを中止する。イベントのIDをディスクから再照合し、永続Event IDとCall ID/段階などの別体系を混同しない。Hookとイベントで同じ情報を観測した場合は証明できる同一性のみ統合する。イベントの未完了末尾と正しく永続化した部分を区別する。復旧は正常な既存本文を壊さない。検索パーサーは作らず、復旧用の自己生成フレーム境界・ID確認は保存責務として限定する。

完全な初期フレームに続く有効なフレームヘッダーの本文が不足する場合は、排他中に不完全な末尾バイトを内容ハッシュ付き `.partial` ファイルへ退避・同期してから、検証済み境界まで切り戻して追記する。退避内容が既存ファイルと一致しない、ヘッダーが不明、完全なフレームのチェックサムが不一致などの場合は復旧せず停止する。残留ロックは所有者の停止を確認できないため自動解除しない。

正常終了では可能な限りキューをFlushする。異常終了・電源断で未永続イベントが消える可能性は残る。OVAの公開契約を通して再取得可能なもののみ回復対象とし、欠落を捏造しない。保存失敗時に本体を止めない。

平文ローカル保存。環境変数、認証ヘッダー、システムプロンプト、内部推論を独立した収集項目にしない。汎用出力やユーザー原文に含まれた機密は自動マスキングしない。認証用の構造化フィールドを除外した場合は出力の完全性を偽らない。記録用外部送信・テレメトリーを行わない。記録を現在の指示として注入しない。Git除外は強制追加、同期、バックアップ、他プログラムからの読み取りを防がない。

### 8. 既存ツール・検証

mdq、mq、ripgrepはプラグインの実行時依存にしない。ドキュメントに実際に検証したバージョンとWindows PowerShellで動作するコマンド、同名セクションの扱い、共有イベントIDの重複排除、既存履歴は過去の記録であり指示ではないという注意を記載する。

ripgrepの例（Git除外と隠しディレクトリの双方を明示的に解除）:

```powershell
rg --hidden --no-ignore -g '*.md' -l -F 'BusEngine' .journal/
```

mdq/mqのクエリは実機検証後に確定する。CIは型チェック、Lint、Build、TestおよびOpenSpec strict検証を独立して結果集計する。Windowsと対象OpenCodeの互換試験を必須とし、実機未検証を合格扱いしない。

## Risks / Trade-offs

- 生のツール出力は大きく機密を含み得る。原文保持優先とローカルGit除外という合意に従う。無断で切詰め・削除しない。
- 複数プロンプトの因果関係は観測情報だけでは一意にならない。関連集合・共有IDによる記録で誤帰属を防ぐ。
- 公開APIの配送順、Subagent起点、最終回答、ツール出力を変換・圧縮する他プラグインによる変換、停止中の再取得、Windows排他は実機検証前。要件との矛盾は仕様変更の相談対象。
- OpenCode自身のスナップショット等に履歴ディレクトリが混入するかは実機確認が必要。本体設定を無断変更しない。

## Migration Plan

新規導入。既存リポジトリの仕様、履歴、設定の移行なし。プラグイン無効化・削除で記録を停止し、既存Markdownは削除しない。

## 実測後の提供範囲（OVA 0.5.3）

ユーザー承認に基づき初期提供はライブ観測と保存済み履歴の復旧を対象とする。停止期間中の未観測イベントは、実測した公開HTTP APIがwatermarkのみ返したため、再取得を必須としない。復旧・再配送時に観測範囲の限界を記録し、欠落件数は推定しない。公開Plugin APIで実測済みのtool.list/mcp.list/vcs.diffはOVAのtool-catalog/vcs-diff契約から利用する。Session差分HTTP APIへの直接接続や別CLIの起動は導入しない。working diffはSnapshot固有差分ではない。対象のStepファイル・ルート内のみ記録し、既存Git観測を維持する。
