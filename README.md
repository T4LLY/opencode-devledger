# OpenCode DevLedger

A local, searchable development conversation journal for [OpenCode](https://opencode.ai/).

DevLedger automatically saves conversations with your coding agents as plain Markdown files inside each project. Revisit earlier decisions, find instructions you gave an agent, and review the context behind a change without browsing old chat sessions or setting up a separate logging service.

## Features

- **Automatic journaling:** record user prompts, assistant messages, related questions and answers, and attributable subagent conversations as they are observed.
- **Plain Markdown:** keep timestamps, speaker names and original text rather than generated summaries. Read the files with any text editor or Markdown viewer.
- **Project-local history:** store records in `.journal/` within the verified project boundary, including when using OpenCode in server mode.
- **Search with existing tools:** use ripgrep or your editor's file search. No dedicated search service, agent tool or database is required.
- **No additional model calls:** the plugin observes existing OpenCode activity without adding a logging LLM or modifying prompts and tool output.

## Installation

DevLedger targets OpenCode 2.4.2. The package declares Node.js 24 or newer and uses Git for repository boundary and ignore checks in Git projects. Compatibility with other OpenCode versions is not yet established. See [verification status](docs/verification.md) for the tested and outstanding cases.

### From npm

Once the package is published to npm, add it to the `plugins` array in your OpenCode 2 configuration (`opencode.json` or `opencode.jsonc`):

```json
{
  "plugins": ["opencode-devledger"]
}
```

Keep any existing plugin entries. Use the global configuration for all projects or a project configuration for a particular project. See the [OpenCode plugin documentation](https://opencode.ai/docs/plugins/) for configuration locations and loading behavior.

### From source

```sh
git clone https://github.com/T4LLY/opencode-devledger.git
cd opencode-devledger
npm install
npm run build
```

Add the path to the cloned package directory (not a path to `dist/index.js`) to the OpenCode configuration. For example, if it is in a `plugins/opencode-devledger` directory relative to that configuration file:

```json
{
  "plugins": ["./plugins/opencode-devledger"]
}
```

The installation uses the declared [OpenCode Version Adapter](https://github.com/T4LLY/opencode-version-adapter) dependency through npm; a separate adapter checkout is not required.

## Usage

1. Restart OpenCode after configuring the plugin.
2. Open a project and submit a new prompt.
3. Look for Markdown files in the project's `.journal/` directory.

Recording is automatic. There is no additional command to invoke during a conversation.

Each journal file is associated with a user prompt. Related assistant and subagent messages can be appended to that record while the same recorder remains active.

```text
my-project/
└── .journal/
    ├── .gitignore
    └── 2026-11-27-0123456789abcdef.md
```

The filename contains the local date when the prompt was received and a short hash derived from its session and message identifiers. Message headings use UTC timestamps.

### Example journal

````markdown
# 2026-11-27

## 2026-11-27T12:42:04.297Z User

~~~text
Run the tests before changing the implementation.
~~~

## 2026-11-27T12:42:14.981Z Assistant

~~~text
I'll check the existing tests first.
~~~
````

Original text, including quoted passages, code and Markdown, is retained inside code fences. Available agent names are used as speaker names. Observed unfinished messages are marked `(incomplete)` in their headings.

### Searching history

With [ripgrep](https://github.com/BurntSushi/ripgrep) installed, run this from your journal's project root to find files containing a keyword:

```sh
rg --hidden --no-ignore -l -F "keyword" .journal/
```

Omit `-l` to display matching lines. The hidden and ignore flags allow ripgrep to search the normally Git-ignored journal directory.

The Markdown format can also be used with Markdown query tools such as `mdq` and `mq`; compatibility with their specific versions and exact text extraction has not yet been verified.

## What is recorded?

| Recorded when observed and attributable | Not recorded as separate data |
| --- | --- |
| User prompts and public assistant messages | Internal reasoning and token statistics |
| Related questions and answers | Model metadata and full session/message identifiers |
| Subagent requests, public messages, results and background notifications | General tool, shell, MCP, search and file-operation payloads |
| Original conversation text | File diffs, skill, permission and compaction events, binary attachments and attachment metadata |

Final assistant answers are recorded once like other assistant messages. Shared executions can contribute to multiple prompt records. DevLedger avoids assigning events to a record when their origin cannot be established.

## Privacy and storage

DevLedger writes local, unencrypted text files. In Git projects, it creates a `.journal/.gitignore` file if needed and checks that journal paths are ignored and not tracked before writing. The verified session directory and Git worktree boundary determine the storage location; non-Git projects use the verified working directory.

Git ignore rules are not access controls. They do not prevent forced Git additions, cloud sync, backups or access by other processes. Conversation text may contain credentials, proprietary code or other sensitive information, including text that quotes tool output. DevLedger does not automatically redact secrets. Review the contents before sharing or indexing them externally.

## Limitations

- Recording starts with new prompts while the plugin is active. It does not import existing OpenCode history or recover events missed while stopped.
- Only the recorder that created a journal file may append to it. Restarting OpenCode does not resume previous files; existing journals are not converted, moved or deleted.
- If an existing journal has been modified externally, the recorder stops writing to that record. Partial writes are not automatically repaired.
- Journal entries are historical conversation text, not current instructions. Reading or extracting Markdown with other tools may normalize line endings.
- The target Windows/OpenCode integration and some event-ordering and query-tool scenarios still require acceptance testing. See [verification status](docs/verification.md).

### Troubleshooting

If no journal appears, check that the plugin is loaded, a new prompt has been submitted, and `.journal/` is writable and ignored by Git. Look for diagnostics prefixed with `[opencode-devledger]` in OpenCode's logs. Missing capabilities or an unverifiable project boundary can prevent recording.

If an abnormal shutdown leaves a `.journal/<hash>.lock` directory, stop all related OpenCode processes before removing only the corresponding empty lock directory. Do not delete the Markdown files or existing `.partial` files to clear a lock.

## Development

```sh
npm install --package-lock-only
npm ci
npm run ci
```

Install the [OpenSpec CLI](https://github.com/Fission-AI/OpenSpec) separately before running CI. `npm run ci` runs type checking, import-boundary checks, build, tests and strict OpenSpec validation, reporting each result even if another check fails.

For implementation contracts, see [`openspec/`](openspec/). For verification history and outstanding integration checks, see [docs/verification.md](docs/verification.md).

## License

[MIT](LICENSE). Copyright (c) 2026 T4LLY.

DevLedger is an independent plugin and is not affiliated with the OpenCode project.
