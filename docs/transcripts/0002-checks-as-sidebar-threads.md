# 0002: Checks as sidebar threads, zimone 0.7.0

- **Date:** 2026-12-06, one Claude Code session (Claude Opus 5.5), with Sonnet subagents for
  adversarial review and a headless Sonnet session as the tutor in a live test.
- **Outcome:** the sidebar became a list of conversations with a thread view; checks moved into
  their own sidebar conversations, resolved with a summary shown under the check; the server,
  page, watcher and reference docs learned to notice version mismatches. Released as 0.7.0 and
  merged to `main` by the user.

This is a summary, not a verbatim log. For how the system works now, read
[DESIGN.md](../DESIGN.md) and [API.md](../API.md).

## 1. The proposal

The user found checks awkward: answers and feedback sat inside the check, so following the
dialogue meant scrolling between it and the unit text. They proposed:

- a check holds its problem and a button that opens a thread for it in the sidebar
- the thread starts with the problem and uses the normal message box
- a check can be marked complete, and the agent's summary of the outcome shows under the problem,
  folding the result back into the unit without the whole conversation
- the button reopens the conversation at any time

They also wanted the sidebar to work like a chat app: a list of conversations, and one opened
conversation filling the sidebar with a way back, instead of a list of fold-outs.

## 2. Workshopping

The design was settled over three rounds before any code was written:

- **Sidebar:** one message box, shown only inside a conversation; the unit's conversation pinned
  first in the list even before it has a message; the contents page opening straight into the
  workbook's conversation; Esc going back, then closing.
- **The problem in the thread** is a header copied from the rendered check, not a stored message,
  the same way a passage thread shows its quote. Nothing is created on the server until the first
  message.
- **Confidence.** Every message in a check thread used to need `fields.confidence`, which made
  "what do you mean?" impossible. Options were fully optional fields or required on the first
  message only. The user chose a hybrid: **required on the first message, optional but validated
  after**, since a typical order is attempt, question, question, attempt, attempt. So `turn` no
  longer counts attempts; `serving.md` counts messages that carry fields.
- **Resolution.** A generic `thread.resolution` (the agent's summary) rather than anything
  check-specific. The user added an explicit **Resolve button**, because a learner often just
  moves on without the agent getting a turn to notice. That led to separating **`state`** (the
  flag) from **`resolution`** (the text): the user's Resolve sets the state and raises a new
  **`thread_state`** event, mirroring `unit_state`; the agent's `zimone resolve` writes the
  summary and handles the event; writing in a resolved thread reopens it but keeps the old
  summary until a new one is written. The unit's and workbook's own threads can't be resolved.
  The API allows resolving any anchored thread; the page offers it for checks only.
- **Unit done resolves open checks**, so the next unit is planned from a complete record. The
  user wanted this specifically.
- **Upgrades must just work.** The user is the only user, so it shipped at once, but existing
  workbooks had to keep working when a session restarted the server with new code.

## 3. Making upgrades reach the agent

The user asked whether an upgraded server and skill could be guaranteed, or heavily tilted, to
change the agent's behaviour. Nothing guarantees model behaviour, but two gaps were found and
closed:

- **A stale server would be reused.** `/zimone:open` reuses a running server, so an old one would
  keep serving the old page. `server.json` now records the version, and `zimone serve` stops a
  server of another version (after checking with `ps` that the pid really is a zimone server)
  and replaces it.
- **A session with old docs in context** wouldn't know about `thread_state` or `zimone resolve`.
  `zimone watch` now starts with a `ZIMONE_INFO` line telling the session to re-read the docs if
  they came from another version. Because that instruction arrives in the Monitor output, it
  works even for a session whose docs never mentioned versions. `zimone docs` prints its version
  for the comparison, and the watcher refuses a server of another version.
- The user also chose a **version handshake** for the page: the server sends its version when the
  event stream connects, and an open page reloads itself if it changes.

Stored state stayed at version 2: older threads simply lack `state` and `resolution`, which the
server reads as unresolved.

## 4. Build, review and testing

Commits went server and API first (with `docs/API.md` in the same commit), then the page, then
the reference and design docs, screenshots, and the bump. Two Sonnet subagents reviewed the
server and page commits adversarially. Neither found a blocking bug; the fixes that came out of
them:

- reopening a thread didn't withdraw an unhandled user resolve, so the agent could re-resolve a
  thread the user was still working in
- rebuilding a check's foot on every live update took keyboard focus off its button (and sat in
  the unit's live region), so it now rebuilds only when what it shows changes
- the closed sidebar on narrow screens was still in the tab order
- smaller focus, Esc, preview and draft fixes

Testing covered the API and CLI with curl on scratch copies, a real 0.6.0 server replaced by the
new `serve` (old events redelivered), the page's version reload (a held-open page, then a server
from a runtime copy with another version), every page flow in headless Chrome at desktop and
narrow widths, and a live tutoring test.

## 5. The live tutoring test

There was no desktop-app session tool, so the tutor ran as a headless streaming `claude -p`
session (see [TESTING.md](../TESTING.md)). It handled a confidently wrong answer with a hint,
answered a clarifying question without giving the answer away, resolved one check itself,
summarised one the learner resolved within seconds, and on unit done resolved the open check
before writing unit 3. Its friction report led to two doc fixes: a summary written for the
learner's Resolve is the reply and should give the answer if they moved on before it was
explained; and `zimone threads` dropped an ambiguous status word, with `serving.md` explaining
each field and that an unattempted check has no thread.

The same setup then served a fresh demo for the user to try, which they liked.

## Lessons for future sessions

- **Skill pre-approvals cover only the skill's own turn.** In the headless test, `serve` and
  `watch` ran, but `reply` and `thread` in later turns, woken by events, were refused as needing
  approval. An interactive user sees a prompt; a headless run needs `--allowedTools`.
- **A dev install serves new page files from an old server process.** The server reads the shell
  from disk on each request, so after editing the checkout, a user's already-running server sends
  the new page to the old API until it is restarted. The version handshake doesn't catch this,
  because the version hasn't changed.
- **Put instructions for old sessions in a channel they already read.** Docs can't tell a session
  that read older docs anything; the watcher's output can.
- **Check a pid before stopping it.** `server.json` could name a reused pid; `serve` confirms the
  command line is a zimone server first.
- **Headless Chrome over DevTools is a fine stand-in** for the browser pane: run steps with
  `Runtime.evaluate`, capture screenshots, and print `Runtime.exceptionThrown`.
- **Adversarial reviewers earn their keep on the page**, where focus and accessibility bugs don't
  show in a screenshot.

## Left open

- Older dead CSS (`.cx-flash`) predates this work and was left alone.
- Drafts are keyed by thread id, which restarts if a server's state is reset while a page is
  open; judged too rare to handle.
- The reviewer's note that `replaceServer` would stop another workbook's zimone server if a stale
  pid happened to be reused by one; judged too unlikely to guard further.
