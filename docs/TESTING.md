# Testing zimone

There is no automated test suite. These are the manual checks that have worked, and the traps
that have cost time. Pick the checks that match what you changed; the HTTP API is described in
[API.md](API.md).

## Ground rules

- **Test on a scratch copy**, never on `examples/demo` itself (the server would write `.zimone/`
  into it) and never on the user's real workbooks.
- **Get the port from `zimone url`.** Each server takes the first free port from 4317, and the
  user may have a real workbook open on 4317. Never post to, screenshot or clear storage for a port
  you haven't confirmed belongs to your test server.
- **Stop what you start.** Run servers with Bash `run_in_background: true` and stop them with
  TaskStop when done.

## Setup

In zsh a command stored in a variable isn't split into words, so `Z="node …"; $Z url` fails with
"no such file or directory". Write the command out, or use a function:

```bash
zi() { node plugins/zimone/runtime/bin/zimone.mjs "$@"; }
SCRATCH=<your scratchpad folder>
B="$SCRATCH/workbook"
rm -rf "$B" && cp -R examples/demo "$B"
```

Then, in the background: `node plugins/zimone/runtime/bin/zimone.mjs serve "$B"`. In the
foreground:

```bash
U=$(zi url "$B"); U=${U%/}  # waits for the server, prints e.g. http://127.0.0.1:4318/
```

## Static checks

```bash
claude plugin validate .                 # after touching manifests or skills
zi check examples/demo                   # after touching the renderer or the example workbook
node --check plugins/zimone/runtime/shell/zimone.js   # syntax, for the page script
```

**Renderer changes** must not change the text of existing units, because user questions
are anchored to it. Before and after the change, dump each unit's HTML and compare:

```bash
node -e 'import("./plugins/zimone/runtime/lib/workbook.mjs").then(({readUnit}) => {
  for (const id of ["01-snapshots", "02-branches"]) console.log(readUnit("examples/demo", id).html);
})' > "$SCRATCH/after.html"   # and before.html, then diff them
```

## Playing the user with curl

POSTs need `Content-Type: application/json`. Each one below creates an event, except a repeated
`done` for a unit whose earlier `unit_state` event is still unhandled.

```bash
post() { curl -s -X POST -H 'Content-Type: application/json' -d "$2" "$U$1"; echo; }
post /api/messages '{"unit":"01-snapshots","anchor":{"block":"c1-p02","quote":"a SHA-1 hash"},"text":"Why SHA-1?"}'
post /api/messages '{"unit":"01-snapshots","text":"Hello from the unit"}'
post /api/messages '{"text":"Hello from the contents page"}'
post /api/messages '{"unit":"01-snapshots","anchor":{"block":"c1-chk1"},"text":"Snapshots.","fields":{"confidence":2}}'
post /api/messages '{"thread_id":"t1","text":"A follow-up"}'
post /api/messages '{"thread_id":"t7","text":"What does the question mean?"}'   # the check's thread: no fields needed now
post /api/threads/t7/state '{"state":"resolved"}'                                # raises thread_state
post /api/units/01-snapshots/state '{"state":"done"}'
curl -s "$U/api/threads?unit=01-snapshots"
curl -s "$U/api/threads?unit="          # the workbook's thread
```

The error paths are worth a pass too: a first check answer without `fields`, invalid `fields` on a
later one, `fields` on an ordinary message, an anchor without a unit, an unknown state, and
resolving a unit's own thread should each return a 400 with a message that says what's wrong.

## Playing the session with the CLI

```bash
timeout 4 zi watch "$B"                      # prints ZIMONE_EVENT lines, then stops
echo '**Answer**' | zi reply "$B" e2         # use an event id from the watch output
echo 'Unprompted note' | zi post "$B" --unit 01-snapshots
zi ack "$B" e5
echo '**Solid.** A summary' | zi resolve "$B" t7   # resolves the check's thread, handles its thread_state
zi threads "$B" --unit 01-snapshots
zi thread "$B" t1
```

**Always run `watch` under `timeout`** (or as its own background task). It never exits on its own.
Started with `&` inside a compound command, it keeps the command's output open and the Bash call
hangs until its two-minute timeout.

Event ids share a counter with thread ids (`t1`, `e2`, `t3`, …), so gaps are normal. Events stay
unhandled, and are redelivered with `"redelivered": true`, until they get a `reply` or `ack`.

## In the browser

Use the built-in browser pane on the URL from `zimone url`. `javascript_tool` is the quickest way
to drive the page and read its state. It gives up after 45 seconds, so to wait for an agent's
reply (writing a unit takes a minute or more), poll in several calls of under 40 seconds each
rather than one long loop. For example:

```js
// Ask about a passage the way a user would: select text, click "Ask about this", submit.
const p = document.querySelector('[data-block-id="c2-p06"]');
const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
let n; while ((n = w.nextNode()) && !n.data.includes('only HEAD'));
const r = document.createRange(); const i = n.data.indexOf('only HEAD');
r.setStart(n, i); r.setEnd(n, i + 9);
getSelection().removeAllRanges(); getSelection().addRange(r);
document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
document.getElementById('cx-ask-sel').click();
document.getElementById('cx-compose-text').value = 'A question';
document.getElementById('cx-compose').requestSubmit();
```

Useful state: `#cx-conn` (header status: `live`, `zimone away`, `disconnected`), `#cx-threads`
rows (`.cx-thread`, `data-key` naming the conversation) while the list shows, `#cx-view` and
`#cx-back` while a conversation is open, `.cx-status` (waiting text), and `.cx-check-foot` inside
a check (its button, status and summary). The contents rail is `#cx-rail`: `cx-rail-open` while
expanded, `.cx-current` on the current section's row, and `data-state` (`open`, `active`,
`resolved`) on each check's link. Reload the page after editing `zimone.js` or
`zimone.css`; the server sends them with `no-store`.

If the built-in browser isn't available, drive headless Chrome over the DevTools protocol, as
`scripts/screenshots/take.mjs` does: navigate, run `Runtime.evaluate` steps, and capture
screenshots. Enable `Runtime` and print `Runtime.exceptionThrown` so page errors show up.

To see "zimone away", serve with no watcher running; it shows once the page connects. Run
`timeout 4 zi watch "$B"` and the header turns `live` within a second, then back to away about
five seconds after the watcher stops.

## Upgrading a running workbook

A change that should "just work" on existing workbooks needs a check against the previous release:

1. Extract it: `git archive <last release tag or commit> plugins/zimone | tar -x -C "$SCRATCH/old"`.
2. Serve a scratch copy with the old runtime, and create activity with curl (check answers, a
   passage question, a unit thread message).
3. Run `zimone serve` from this checkout on the same copy. It should say it is stopping the old
   server and replacing it; then `zimone watch` (under `timeout`) should redeliver the old events,
   and `zimone threads` should list the old threads.
4. For the page's version reload, hold a page open (in headless Chrome, set a marker on `window`),
   then serve the copy from a runtime whose `plugin.json` has another `version`. The marker should
   be gone once the page reconnects.

## Screenshots

`node scripts/screenshots/take.mjs` retakes `docs/screenshots/*.png` (needs Google Chrome; set
`CHROME` if it isn't at the macOS default). It uses its own scratch copy and port. Unchanged UI
gives byte-identical images, or near enough, so a large diff means the UI changed.

## A live tutoring test

The strongest check, and the only one that tests the skills and reference docs, is a real
session tutoring a scratch workbook while you play the user. Each of the first two runs found
four or five real problems.

1. Copy `examples/demo` to a scratch folder and add a `.gitignore` containing `.zimone/`. Set
   `terms` in its `workbook.json` (say `"unit": ["chapter", "chapters"]`), so the same run checks
   that the page and the agent use the workbook's words.
2. Make sure the installed plugin reads from this checkout (`claude plugin list` shows
   `Read from: …/plugins/zimone`). If the repo folder moved, remove and re-add the marketplace
   (`claude plugin marketplace add ./`) and reinstall.
3. Start a separate session in the scratch folder (in the desktop app, `start_session` with
   `cwd`; anywhere else, headless as below) whose prompt is `/zimone:open` plus "tutor the user
   on the page; keep serving until told to stop". Tell it not to open a browser if you'll drive
   the page yourself.
4. When it reports the workbook is served, confirm the port with `zimone url <scratch workbook>`,
   then act as the user in the browser: ask about a passage, answer a check, send a unit message,
   and mark a unit done.
5. Check the results: `zi check` passes for the new unit, `.zimone/state.json` has no
   unhandled events, and `learner.md` and `plan.md` record what happened.
6. Ask the session to stop its server and Monitor, and to list anything in the skill, the
   references or the CLI that was unclear or needed a workaround. Always ask: this report is
   where the problems show up. Read the full report with the session tools (the note you get
   when its turn ends is cut short), and fix what it reports.

### Running the tutor headless

Without the desktop app, run the tutor as a streaming `claude -p` session. Its input is a file
you append messages to, and it stays alive while `tail -f` keeps that open, so Monitor
notifications keep waking it:

```bash
msg() { python3 -c 'import json,sys; print(json.dumps({"type":"user","message":{"role":"user","content":sys.argv[1]}}))' "$1" >> "$SCRATCH/in.jsonl"; }
: > "$SCRATCH/in.jsonl"
msg "/zimone:open . — tutor the user on the page; keep serving until told to stop. Don't open a browser."
# In the background (Bash run_in_background), from inside the scratch workbook:
cd "$SCRATCH/workbook" && tail -n +1 -f ../in.jsonl | claude -p --input-format stream-json \
  --output-format stream-json --verbose --permission-mode acceptEdits \
  --allowedTools "Bash(node <this checkout>/plugins/zimone/runtime/bin/zimone.mjs *)" > ../out.jsonl
```

- **`--allowedTools` is needed.** The skill's pre-approval of the CLI covers only the skill's own
  turn. Later turns, woken by events, would have `reply`, `resolve` and `thread` refused as
  needing approval, because nobody is there to approve them.
- Watch what it does by following `out.jsonl` with a filter that prints the assistant's text and
  tool calls, and the `result` line that ends each turn. Wait for a step to finish by counting
  `result` lines.
- When done, ask for the friction report with `msg`, read the last `result`, then stop the
  background task. Its server and watcher stop with it; check that `.zimone/server.json` is gone.
- The same setup gives the user a demo to try: serve a fresh scratch copy this way and `open` its
  URL.
