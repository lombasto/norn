# Chat stream fixtures (META-CONTROLLER C0, 2026-11-13)

Recorded on the owner's real, logged-in CLIs (claude 2.1.314, subscription login: `apiKeySource` none; codex-cli 0.162.1)
from a scratch working folder with a scratch Norn state; replayed by tests/chat-events.test.mjs through `chatEvents`.

- `claude-stream.jsonl` - one `claude -p --input-format stream-json --output-format stream-json --verbose --model haiku
  --session-id <uuid> --mcp-config <norn chat stub> --strict-mcp-config --disallowedTools Bash,PowerShell,Edit,Write,NotebookEdit,Agent
  --permission-prompt-tool mcp__norn__norn_approve` process, stdin open, 3 turns (codeword, an MCP call, a reply), then the
  process tree was killed (taskkill /T /F).
- `claude-resume.jsonl` - the same flags with `--resume <uuid>`: one turn asking for the codeword.
- `claude-approvals.jsonl` - the MCP side: each call of the stub `norn_approve` (the permission prompt tool) and its verdict.
- `codex-exec-quota.jsonl` - one `codex exec --json -s read-only` turn with the stub attached by `-c mcp_servers.norn.*`,
  refused for the plan's usage limit (Codex out of quota until 2026-11-15).

- `claude-partial.jsonl` (controller-window L1, 2026-12-07, claude 2.1.337) - the chat flags plus `--include-partial-messages`,
  `--model claude-sonnet-5-5 --effort medium`, no MCP: 2 turns (a one-sentence reply; a Read of a scratch file, then a reply). The
  `stream_event` lines are the live pieces; each block's whole `assistant` line comes before its `content_block_stop`. Scrubbed as
  below, and also: the API's message, request and tool ids -> `msg_fixture1` ... (same id, same placeholder), the
  `api_message_id` field dropped (the secrets scanner reads it as a key; Norn does not read it).

The stub server: Norn's `serve()` on profile controller plus a stub `norn_approve` (allow `mcp__norn__meta_*`, deny the rest).
Scrubbed, nothing else changed: the home dir in paths -> `${home}` (tests/lint.test.mjs), the user name elsewhere ->
`owner`; hook outputs over 300 chars (the user's SessionStart
hook texts) clipped with a `<clipped N chars>` marker. Driver, stub and scrub scripts: sdd-codex-reviews/meta-controller/c0/.

The system/init lines list the recording machine's local agents, skills, slash commands and plugins: replaced with a generic
list (agents general-purpose / Explore / Plan, skill example-skill, no plugins) for the public copy (DIR-17 follow-up, 11-13).

## Grok Build (any-controller S11, 2026-12-16, grok 2.0.21, model gpt-6.3-astra)

Recorded by the controller from a scratch chat folder (`C:/norn-chat`) with a scratch Norn state; replayed by
tests/chat-events.test.mjs through the cli family's `chatEvents` with the block's `events: grok-stream-json`. Every machine
detail replaced; nothing else changed. Each run: `grok -p ... --output-format stream-json`, the other flags as each row says.

- `grok-new-plain.jsonl` - a new session (`-s <uuid>`), no tool: init, the echo of the message, one whole `assistant` line,
  the `result` line (camelCase `usage`, no cost). `grok-new-plain.stderr.txt` - its stderr (a `--disallowed-tools` list the CLI
  says removes nothing).
- `grok-resume-partial.jsonl` - `-r <the uuid of grok-mcp-allowed>` with `--include-partial-messages`: each piece of the text its
  own `assistant` line with `timestamp_ms`, then the whole text in one `assistant` line without it, then the result.
- `grok-stdin-rules-file.jsonl` - the message on stdin (`-p` with no value) and an `AGENTS.md` in the folder (it asked for a
  last word: the answer ends with it).
- `grok-mcp-allowed.jsonl` - the Norn MCP server from `.mcp.json`, `--allow "mcp__norn__*"`: two `tool_call` pairs (`started` /
  `completed`), the CLI's own `search_tool` then its `use_tool` naming `norn__norn_status`; a `call_id` holds a line break.
- `grok-mcp-refused.jsonl` - the same without the allow rule: the `use_tool` call completes with an `error`, then no
  `assistant` and no `result` line (exit 0). `grok-mcp-refused.stderr.txt` - its stderr.
- `grok-two-calls-one-step.jsonl`, `grok-two-calls-serial.jsonl`, `grok-plain-after.jsonl` (S11 r2, the preset's own flags with
  `--include-partial-messages`) - one session, turns 1, 2 and 3: two Norn tools in one step (after three `search_tool` calls),
  the same two one after the other, then a turn with no tool. `grok-usage-after.json` - `grok usage <session>` after them: the
  CLI's own count of model calls per turn (4, 3, 1), the check of the reading by model calls in grokchat.mjs.
