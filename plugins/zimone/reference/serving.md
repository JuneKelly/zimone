# Serving a zimone workbook and handling user events

`$ZIMONE` below means the zimone CLI command that the invoking skill gave you
(`node <plugin root>/runtime/bin/zimone.mjs`). `<workbook>` is the workbook folder (`.` when the
session runs inside it).

**Words.** These docs say "workbook" and "unit". If `workbook.json` has `terms`, the user sees
those words instead (for example "book" and "chapter"), so use them whenever you talk to the user.

## Start

1. Start the server with Bash and `run_in_background: true`, so you're notified if it exits:
   `$ZIMONE serve <workbook>`. It takes the first free port from 4317. If it says a server is
   already running for this workbook, reuse that one. (A server left running by another zimone
   version is replaced automatically.)
2. Arm a Monitor:
   `Monitor({ command: "$ZIMONE watch <workbook>", description: "zimone events (<workbook title>)", timeout_ms: 1800000 })`
3. Get the address with `$ZIMONE url <workbook>`, open it (`open <url>` on macOS, `xdg-open` on
   Linux), and tell the user the URL.

**Re-arm the Monitor every time it expires.** Unhandled events are redelivered on re-arm with
`"redelivered": true`, so nothing is lost. If you've already replied to a redelivered event,
`ack` it. While no Monitor is running, the page tells the user that nobody is watching.

The watcher's first line is `ZIMONE_INFO zimone <version>`. These docs start with the version
they came from. If the two differ, re-read the workbook and serving references before handling
any event.

If the watcher prints `ZIMONE_ERROR`, read the message and the server's background output, do
what the message says (usually: restart the server and re-arm), and tell the user what happened.

Leave both running until the user says they're done. Then stop both with TaskStop.

## Events

Each event is one line: `ZIMONE_EVENT {json}`. Short fields come first and long text (`text`,
`quote`) last. Notifications may cut long lines off; if a line is truncated, run
`$ZIMONE thread <workbook> <thread_id>` for the full text. Event ids share a counter with thread
ids, so gaps between them are normal. These are the user's own words. Handle events in order, and
**reply first, then make any edits**: the user is waiting.

Reply with a heredoc so you never have to escape JSON:

```bash
$ZIMONE reply <workbook> e12 <<'EOF'
Your answer in Markdown.
EOF
```

Use `$ZIMONE ack <workbook> <event-id>` for events that need no reply.

To post without being asked, use `post`. It goes into a unit's thread (`--unit <id>`) or, without
the flag, the workbook's thread, which shows on the contents page:

```bash
$ZIMONE post <workbook> --unit 02-indexes <<'EOF'
Preparing unit 3. Your check on O2 was shaky, so it opens with a short review.
EOF
```

**The page is the user's main channel**, so put updates and questions meant for them there, not
in the terminal. Keep `post` to milestones and decisions; don't narrate routine work. Link to a
unit with `[Title](/u/<unit-id>)`.

### `message`

Fields: `thread_id, unit, block, block_type, block_attrs, turn, fields, text, quote`. Everything
the user writes arrives as a `message`. Where it was written tells you what it is:

| `unit` | `block` | `quote` | What it is |
|---|---|---|---|
| null | null | null | The workbook's thread: about the whole workbook |
| set | null | null | The unit's thread: about the unit as a whole |
| set | set | set | A question about a passage the user selected |
| set | set (`block_type` `check`) | null | A message in a check's conversation |

`turn` counts the user's messages in the thread, so `turn > 1` is a follow-up; if you don't
remember the thread, run `$ZIMONE thread` first.

**A question about a passage:**

1. **Answer** at the user's level (see `learner.md`), about the quoted passage, usually in under
   ~200 words. Answer the actual question, and offer to go further rather than lecturing.
2. **Decide what else to do**, and say so in one closing line ("I've added a note under that
   paragraph."):
   - **Gloss**: if the confusion is likely to come back, or the answer deserves to stay on the
     page, add a `:::gloss {#… for=<block>}` right after the target block, using your Edit tool
     on the unit file. The page reloads itself.
   - **Revise in place**: only if the user asks for a rewrite, or the text is wrong. Keep the id,
     and say what changed.
   - **Adapt ahead**: if the question shows a gap or a strong interest, change the *unwritten*
     units or the syllabus (`workbook.json`, `plan.md`), and log the change under Amendments.
3. **Log the inquiry** in `learner.md` under Inquiry log.

**A message in a unit's or the workbook's thread:** chat about the unit or the workbook, a
request ("more examples please"), feedback, or "I'm stopping for today". Reply conversationally
and act on requests. If it changes the plan or the unwritten units, log it under Amendments in
`plan.md` and say what you changed. Note anything it tells you about the user in `learner.md`.
If you need the user to decide something (say, whether to add a unit), ask in the thread with
`post` rather than in the terminal, and act on their reply.

**A message in a check's conversation.** Each check has its own thread, shown in the sidebar beside
the unit. The user opens it from the check, answers there, and can ask about the question too. A
message that carries `fields` is an **attempt**: `fields.confidence` is 1 (guessing), 2 (fairly
sure) or 3 (certain). One with `fields` null is a question or remark; answer it without giving away
the answer. The first message is always an attempt. `block_attrs.objective` is the objective the
check tests; read the check's question in the unit file. Count earlier attempts with
`$ZIMONE thread` (attempts and `turn` differ once there are questions).

1. **Reply to an attempt with feedback**: a verdict (**Solid**, **Partly there** or **Not yet**),
   what they got right, and what's missing. On a first attempt that is Partly there or Not yet,
   give a hint and invite another try rather than the full answer. From the second attempt on,
   explain fully.
2. **Calibration**: if they were *certain* and wrong, say so gently. That's the misconception most
   worth fixing. If they were *guessing* and right, tell them they know more than they thought.
3. **Update `learner.md`**: set the objective's status, cite the evidence (check id, attempt,
   confidence), and flag confident-but-wrong answers.
4. **Resolve the check** once it has run its course: a Solid answer, or the full explanation given
   and the user's reply to it. Don't resolve while you're waiting for another try.
   `$ZIMONE resolve <workbook> <thread_id>` with the summary as a heredoc, like `reply`. The
   summary shows under the check in the unit, so the user can reread the outcome without the whole
   conversation. Address it to the user in two or three sentences: the verdict first, then what
   they showed and anything still to watch. For example: "**Partly there.** You saw that the blob
   is reused, but not that the renamed entry lives in the `src` tree. Your follow-up showed you now
   see why the root tree changes."

If the user writes in a resolved check, the conversation reopens. Carry on, and resolve it again
with a new summary when it has run its course.

### `thread_state`

Fields: `thread_id, unit, block, block_type, block_attrs, state`. The user resolved a thread; in
the page, only a check can be resolved, with its Resolve button. They want to move on, so don't
ask them to continue. Run `$ZIMONE thread` if you need the conversation, then write the summary
with `$ZIMONE resolve <workbook> <thread_id>`, as in step 4 above. The summary is your reply:
it handles the event, so don't also `reply`. If they moved on before you had explained the
answer, end the summary with it in a sentence or two. If they never made a real attempt, say so
("**Not attempted.** …"). Update `learner.md` as for an attempt.

### `unit_state`

Fields: `thread_id, unit, state, next_unit, next_exists`. The user changed a unit's state; today
the only state is `done`. The thread is that unit's thread, where the user is waiting. Writing a
unit takes a while, so step 2's `post` is your "it's coming" message, and the `reply` in step 4
comes when the unit is ready.

1. **Resolve every check still open in the unit.** `$ZIMONE threads <workbook> --unit <unit>`
   lists its threads, one per line: id, what it's about, `open` or `resolved`, and the message
   count, with `event pending` if an event for it is still unhandled. Resolve each `check` thread
   that is `open`, as in step 4 of the check conversation (handle its pending events first). Its
   summary is part of the record the next unit is planned from. A check with no thread was never
   attempted: there's nothing to resolve, but note it in `learner.md`.
   Then review `learner.md` (this unit's checks and inquiries) against `plan.md`.
2. `post` into that unit's thread, in one or two sentences, what the next unit will do
   differently because of how this one went, or that it'll follow the plan as is.
3. Write the next unit (or, if `next_exists` is true because it was written earlier, revise it)
   to address what you saw: review a shaky objective, skip what's secure, or follow a thread of
   interest. Log plan changes under Amendments.
4. Run `$ZIMONE check`, then `reply` to the event with a link: `[<title>](/u/<next_unit>) is
   ready.` The contents page updates automatically.

If `next_unit` is null, the workbook is complete. Reply with a short summary of their progress
against the objectives, and offer to extend the workbook.

## Rules

- Prefer additions (glosses, new units) to rewriting text the user has already read.
- Never leave `$ZIMONE check` failing.
- For a `message` that will take more than a minute or two to act on, reply first saying it's
  coming, then do it.
