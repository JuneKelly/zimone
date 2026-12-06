# AGENTS.md

Guidance for agents working on zimone itself. For what zimone is and how people use it, read
[README.md](README.md).

zimone is a Claude Code plugin. A live Claude session interviews a learner, writes a course as a
folder of Markdown units (a "workbook"), and serves it to the browser. User questions, check
answers and finished units flow back to that session through a Monitor running
`zimone watch`. The plugin was called codie until 0.3.0.

## Layout

| Path | What it is |
|---|---|
| `.claude-plugin/marketplace.json` | Makes this repo a one-plugin marketplace (`zimone-marketplace`) |
| `plugins/zimone/.claude-plugin/plugin.json` | Plugin manifest; `version` gates what installed users get |
| `plugins/zimone/skills/{new,open}/SKILL.md` | `/zimone:new` and `/zimone:open` |
| `plugins/zimone/reference/` | Instructions the teaching session reads: `workbook.md` (format and authoring), `planning.md`, `serving.md` (event handling) |
| `plugins/zimone/runtime/bin/zimone.mjs` | The CLI the skills call |
| `plugins/zimone/runtime/lib/` | `workbook.mjs` (loading, folder detection), `render.mjs` (unit splitting, validation, Markdown), `server.mjs` (HTTP, SSE, state, event queue) |
| `plugins/zimone/runtime/shell/` | The page (`index.html`, `zimone.js`, `zimone.css`) |
| `plugins/zimone/runtime/vendor/markdown-it/` | Vendored parser; see its `SOURCE.md` |
| `examples/demo/` | "How Git Actually Works", a sample workbook (two units written, two planned) |
| `docs/screenshots/` | README images, taken from `examples/demo` |
| `scripts/screenshots/` | `take.mjs` retakes the README images; `seed.mjs` is the user activity they show |
| `docs/DESIGN.md` | How zimone works and why |
| `docs/API.md` | The HTTP, event-stream and event contract between server, page and CLI |
| `docs/TESTING.md` | How to test changes by hand, including a live tutoring test |
| `docs/transcripts/` | Numbered summaries of past working sessions: decisions, reasons, lessons |
| `CHANGELOG.md` | What each plugin version gave users |
| `scripts/verify.mjs` | Runs the automatable checks for what changed and lists the manual ones owed |
| `.claude/skills/verify/` | Project skill: run `verify.mjs`, then the manual checks it lists |
| `.claude/skills/version-bump/` | Project skill: when and how to bump the plugin version |

## Commands

Run from the repo root. Node 20 or later; there is no install step and no `package.json`.

```bash
claude plugin validate .                                          # manifests and skills
node plugins/zimone/runtime/bin/zimone.mjs check examples/demo    # workbook and unit validation
node plugins/zimone/runtime/bin/zimone.mjs serve examples/demo    # try the page (run in background)
node plugins/zimone/runtime/bin/zimone.mjs url examples/demo      # the URL that server is on
```

`node scripts/verify.mjs` runs the checks that match your diff and lists the manual ones still owed
(see the `verify` skill). There is no automated test suite beyond that. [docs/TESTING.md](docs/TESTING.md) has the manual checks:
the CLI and HTTP API against a scratch copy of `examples/demo`, the page in a browser, and a live
tutoring test with a real session.

## Rules

- **Find the test server's port with `zimone url`.** Servers take the first free port from 4317,
  and the user's real workbooks (for example `~/workbooks/…`) may already be running there. Never post
  to, clear storage for, or screenshot a port you haven't confirmed is your test server. Test on
  a copy in a scratch folder, so `.zimone/` state doesn't land in `examples/demo`.
- **Never touch the user's real workbooks** unless asked.
- **No runtime dependencies.** Node's standard library only. markdown-it is the one exception and
  is vendored unmodified; upgrade it as `SOURCE.md` describes.
- **Keep the server local and strict.** It binds to 127.0.0.1, rejects foreign `Host` and
  `Origin` headers, and accepts only JSON POSTs, so other websites can't inject events into the
  user's session. Don't loosen any of that.
- **Rendered unit HTML must stay stable.** User questions are anchored to block ids and the
  exact quoted text. A renderer change that alters a unit's text (even whitespace) can detach
  existing threads; compare `examples/demo` output before and after.
- **Watcher output is read through Monitor notifications, which truncate long lines.** Keep short
  fields first and long text last in event payloads.
- **Skills reach plugin files only through the CLI.** The teaching session usually runs outside
  the plugin folder and can't read it directly, so reference docs come from `zimone docs <name>`
  and settings from `zimone library`. The skills pre-approve
  `Bash(node ${CLAUDE_PLUGIN_ROOT}/runtime/bin/zimone.mjs *)`; new agent-facing features belong
  behind that CLI too.
- **Stored formats don't change silently.** If `workbook.json`, the unit format or
  `.zimone/state.json` changes so that older data would be misread, bump `WORKBOOK_FORMAT` in
  `workbook.mjs` or `STATE_VERSION` in `server.mjs`, and add a migration or a clear error.
- **Keep the data model and API generic.** The server knows workbooks, units, blocks, threads
  (with an optional anchor, state and resolution), messages (with optional `fields`), unit and
  thread states, and three event types. Teaching ideas (checks, objectives, confidence) belong
  in the content and the reference docs; the one place the server knows a block type is
  `RESPONSE_FIELDS` in `render.mjs`. Words the user sees come from `terms` in `workbook.json`,
  never from the data. See [docs/API.md](docs/API.md).
- **Renaming a CLI command, route, event or field is a cross-cutting change.** Each is described
  in several places that nothing checks: the skills, the reference docs, `docs/API.md`,
  `docs/TESTING.md`, the README and `scripts/screenshots/`. Grep for the old name across all of
  them, then run a live tutoring test, since the skills and references are only tested by use.
- **zimone's own setting** (the library folder) lives in
  `~/.claude/plugins/data/zimone-zimone-marketplace/config.json`, written by `zimone library`.
  It's lost if the plugin is uninstalled or renamed.
- **Never suppress errors or default missing required data.** Missing or invalid workbook data is an
  error with a message that says what to fix.

## Adversarial review

Before committing a non-trivial change, have sub-agents try to break it.

- Spawn reviewers in parallel, one per distinct surface. For a page change, for example: one on
  interaction logic and state, one on layout, accessibility and these rules.
- Give each the agreed spec, the diff to read (`git diff`) and a scratch folder. Tell them to
  report only defects they have reproduced (a headless-Chrome script on a scratch copy, as
  `docs/TESTING.md` describes) or reasoned through closely. Each finding needs a repro and a
  suggested fix. They mustn't edit the repo, and the testing rules above bind them too.
- Check each finding yourself before acting on it. Fix the real ones, rerun the checks, and
  report the findings you left alone and why.

## Writing

The skills and reference docs are prompts for another Claude session. Write them as plain,
direct instructions: say what to do and when, and keep them short. The README and these docs use
"zimone" in lowercase, like a command.

## Git and releases

- Commit directly to `main`; no feature branches. Commit as you go.
- Push only when the user says so.
- Before pushing changes under `plugins/zimone/`, follow the `version-bump` skill: installed users
  don't receive a change until `version` in `plugin.json` is bumped. Bump in its own commit,
  `Bump zimone to X.Y.Z`, with a `CHANGELOG.md` entry.
- Changes to anything in [docs/API.md](docs/API.md) need that file updated in the same commit.
- If a UI change makes the README screenshots out of date, retake them with
  `node scripts/screenshots/take.mjs` (needs Google Chrome; it works on a scratch copy and its own
  port).
