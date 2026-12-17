# agent-statusline

I use one set of widgets for [Pi](https://pi.dev) and
[Claude Code](https://claude.com/claude-code). The Go binary calculates the
numbers for both agents. Claude Code displays its ANSI output. Pi draws the
footer in the terminal’s current theme and fits it to the available width.

## Read the Pi footer

After a response, the right end of the footer looks like this:

```text
4.3s 1.1kt/s │ 12.8k tokens │  ⡆⣿⣿⣿⣿⣿⣿⣿ 5%
```

The first token took 4.3 seconds. After that, Pi received 1,100 output tokens
per second. The conversation occupies 12,800 tokens, or 5% of the context
window. If Pi has compacted the conversation, the count follows the meter.

Speed, tokens and context share a line. The widgets on the left wrap when
they run out of room. On narrow terminals, all widgets wrap from the left.
Expanded Lens and Jobs panels sit above the footer. The prompt already shows
voice status, so the footer skips the voice mode label.

The clock and lightning icons need a Nerd Font. Their values change during
each request:

| Stage | What you see |
| --- | --- |
| Waiting | The four blocks compare the wait so far with the average time to first token for the last 12 successful requests to this provider and model. On the first request or after the estimate, you see elapsed time. |
| Streaming | `~` marks an estimate based on four characters per token. Thinking and tool arguments count too. The clock shows total elapsed time. |
| Finished | The rate uses the provider’s output token count and excludes the initial wait. A dash means the rate is unavailable. |

Pi resets the averages each session and skips failed or cancelled requests.

## Check the numbers

The binary reads JSON from stdin. `--mode auto` (the default) checks the
`harness` field. Use `--mode pi` or `--mode claude` to pick the decoder.

To check a captured Pi request, run both commands with the same payload:

```sh
agent-statusline --mode pi --emit ansi < payload.json
agent-statusline --mode pi --emit json < payload.json
```

`ansi` is the default. It also works outside Pi’s TUI, where `setWidget` and
`setFooter` do nothing. `json` gives you the snapshot Pi renders: text spans,
colour names, bar fractions, activity timestamps and configuration. If the
snapshot has the right numbers but the footer looks wrong, check the
TypeScript renderer in `extension/src/`.

## What other extensions supply

A few pi payload fields come from other pi extensions rather than from pi
itself. Each widget that draws one hides when its source is absent or in a
format it does not recognise.

- `auto_mode`: pi-automode's status text, off the `pi-automode:status` event
  channel, drawn by the `autoMode` widget.
- `rate_limits`: from pi-usage's `pi-usage:report`
  channel, which carries `{ report?: UsageReport }` each time pi-usage
  publishes its `usage` status (`report` is undefined when it clears it).
  Percent buckets with a
  `used` figure fill the `usage5h` slot (a window of up to 6 h) and the
  `usage7d` slot (6 to 8 days), the fullest winning when several fit one slot.
  The ChatGPT app's allowance (`groupId: "chatgpt-app"`) is skipped because it
  does not meter pi. `resetsAt` is already Unix seconds, like `resets_at`.
  Anthropic's unified rate-limit response headers take precedence while the
  provider that sent them is still the current model's provider; otherwise
  pi-usage's windows are used.
- `subscription`: from Pi's current OAuth auth method and its
  `isSubscription` metadata, without reading credentials. This works without
  pi-usage installed. Older Pi versions fall back to pi-usage's
  `"consumer-subscription"` report when auth metadata is unavailable.
- `lsp`: pi-lens's `pi-lens-lsp` status text, read out of pi's footer status
  map, drawn by the `lsp` widget: running servers in the OK colour, failed
  ones in the danger colour, or just their counts on a narrow terminal.
  "LSP Inactive" hides it, as does pi-lens's compact "LSP ✗" on its own, which
  can mean either a failure or no server at all.

Under pi the `cost` widget shows a membership-card icon (``) when
`subscription` is true, even before the first response or at a plan limit.
Catalogue pricing is not a subscription bill, and reaching a limit does not
prove extra charges. API-key and metered OAuth sessions retain the dollar
figure. Plan percentages remain account-wide; no per-conversation share is
inferred from them. Claude's existing usage and cost display is unchanged.

The first-party `pi-fast` plugin in pi-nix publishes the `pi-fast` status key
as `fast` only when priority inference is enabled for a supported current
model. The Pi renderer appends a warning-colored `fast` after the model and
reasoning effort, including the compact form. It reads the status map on each
frame, so toggles do not wait for a binary refresh, and suppresses the duplicate
status row. An absent status leaves the model display unchanged.

The subscription icon follows the model and effort with a space, without a
pipe. Metered API costs keep their separate widget.

Pi puts other extensions’ status chips beside the dashboard widgets. Click
`◇ lens` to see details, or press Ctrl+O to expand Lens with the other
widgets. Without the statusline, Lens keeps its own control.

The footer skips tool execution because the transcript already shows it.
It also skips `pi-lens-lsp` and plan usage when the corresponding widgets
show those figures. An API-key balance has no widget, so that line stays.

## Consumers

- `claude-nix` sets `settings.statusLine.command` to this binary
- `pi-nix` loads `extension/statusline.ts`, which shells out to it

Both mount the shared option schema from this flake's `lib`, so a widget added
here appears in both agents:

```nix
lib.${system}.statuslineOptions   # attrset of mkOptions, mount under any namespace
lib.${system}.renderConfig cfg    # evaluated options -> config JSON derivation
```

## Development

```sh
nix build .#agent-statusline
nix flake check
cd extension && bun test
```

Golden tests live in `internal/e2e/testdata/` and `extension/testdata/`. The
Claude-mode goldens are a regression gate and must never be regenerated
casually. An unexpected change in Claude output is a bug.

`extension/testdata/snapshot-full.json` is the binary's real `--emit json`
output, not a hand-written fixture, so the TypeScript suite breaks the moment
the Go schema moves. Regenerate it with a clean cache, a fixed clock and a
seeded tool-timing sidecar, or the activity rows come out empty:

```sh
H=$(mktemp -d) && mkdir -p "$H/.cache/agent-statusline/tool-timing"
# write $H/.cache/agent-statusline/tool-timing/pi-golden-1.json with tools whose
# timestamps are offsets from 1748260800, then:
CLAUDE_STATUSLINE_NOW=1748260800 CLAUDE_STATUSLINE_CONFIG=/dev/null \
  HOME=$H XDG_CACHE_HOME=$H/.cache \
  PI_CODING_AGENT_DIR=$PWD/internal/e2e/testdata/pi-agent \
  ./agent-statusline --emit json < internal/e2e/testdata/pi-full.json \
  > extension/testdata/snapshot-full.json
cd extension && UPDATE_GOLDEN=1 bun test src/rows.test.ts
```

`PI_CODING_AGENT_DIR` matters for the same reason: the cache row reads pi's
state directory, and pointing it at the checked-in fixture is what keeps that
row out of whatever the machine running the tests has cached.

`XDG_CACHE_HOME` matters as much as `HOME`: `os.UserCacheDir` prefers it, so
setting only `HOME` reads your real cache and the output stops being
reproducible.
