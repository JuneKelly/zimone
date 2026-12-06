# Changelog

What each version of the plugin gave its users. Installed users get a change only when
`version` in `plugins/zimone/.claude-plugin/plugin.json` is bumped; see the `version-bump` skill.
Add an entry with each bump.

## 0.8.0

- **Contents rail.** A strip of marks in a unit's left margin maps it: a line per heading, a dot
  per check showing whether you've answered it, and the section you're reading highlighted.
  Hover over it, tab into it or tap it for the list of sections, and pick one to jump there. On
  narrow screens it shrinks into the margin and opens as a panel from the left. Units with no
  `##` heading don't show it.
- **Section links.** `/u/<unit>#<block-id>` opens a unit at that block.
- **Upgrading:** no migration is needed. Run `/zimone:open` in the workbook after updating: it
  replaces the old server, and an open page reloads itself.

## 0.7.0

- **Conversations as a list.** The sidebar lists your conversations: the unit's own, then
  passage questions and checks in reading order. Open one and it fills the sidebar, with a link
  back to the list and one message box for it. The contents page opens straight into the
  workbook's conversation. Esc goes back, then closes.
- **Checks in the sidebar.** A check shows its question and an Answer / Continue / Reopen button.
  Its conversation opens beside the unit and starts with the question, so you needn't scroll
  between the two. Say how sure you are on your first answer; after that you can ask questions
  about the check, or try again with a new rating. This replaces the inline answer form and its
  Hide responses toggle.
- **Resolving checks.** zimone resolves a check when it has run its course, or you can press
  **Resolve** to move on. Either way zimone writes a short summary, shown under the check in the
  unit. When you mark a unit done, zimone resolves any checks still open before planning the next
  one. Writing in a resolved check reopens it.
- **Version checks.** `zimone serve` replaces a server left running by another zimone version, an
  open page reloads itself when the server's version changes, and `zimone watch` tells the
  session to re-read the reference docs if they came from another version.
- New API: thread `state` and `resolution`, `POST /api/threads/:id/state`, `POST /api/resolve`,
  the `thread_state` event, the `server` stream message, and the `zimone resolve` and
  `zimone threads` commands. A check's first message must carry `fields`; later ones may.
- **Upgrading:** no migration is needed. Existing state (version 2) is read as is, with older
  threads unresolved. After updating, start a new session in the workbook and run
  `/zimone:open`: it replaces the old server and reads the new reference docs.

## 0.6.0

- **Collapsible check responses.** Each "Check your understanding" box has a Hide/Show responses
  link, so a long thread of attempts no longer interrupts the unit when you scroll back to reread.
  The answer form and any waiting status stay visible.
- Fixes from the 0.5.0 live tutoring test.

## 0.5.0

- **Workbooks and units.** What were books and chapters are now workbooks and units:
  `workbook.json` lists `units`, unit files live in `units/`, pages are at `/u/<id>`, and the
  skills, references and page use the new words.
- **Display terms.** `workbook.json` can set `terms` so the page shows other words, for example
  `"unit": ["chapter", "chapters"]`.
- **A generic API.** One thread model (an optional anchor instead of thread kinds), messages with
  optional validated `fields`, roles `user`/`agent`/`system`, and two events, `message` and
  `unit_state`. Routes: `POST /api/messages`, `POST /api/units/:id/state`, `POST /api/post`.
  `zimone say` is now `zimone post`; `zimone docs book` is now `zimone docs workbook`.
- Clearer reference docs from a live test: fetch each doc in its own call, draw diagrams in
  fenced `text` blocks, and how to handle a finished unit whose successor already exists.
- **Clean break:** no migration. Folders with `book.json` aren't recognised, and state from
  earlier versions is refused (state version 2).

## 0.4.0

- The page shows **zimone away** when no session is watching the book, and waiting questions
  say how to start one. (New `tutor` event-stream message.)
- `zimone docs` accepts several names at once.
- Clearer skill and reference instructions, from a live tutoring test: write the CLI command out
  in full rather than in a shell variable, edit chapters with the Edit and Write tools, and
  expect gaps in event ids.
- MIT licence.

## 0.3.0

- **Renamed from codie to zimone.** The plugin is `zimone@zimone-marketplace`, the skills are
  `/zimone:new` and `/zimone:open`, and the repository is `JuneKelly/zimone`. Installs of
  `codie@codie-marketplace` don't update; install zimone instead.
- **Clean break for stored data:** books use `zimone_format` in `book.json` and a `.zimone/`
  state folder, and replies are stored with role `zimone`. A codie book is refused with a message
  naming the three things to rename. The library setting doesn't carry over.

## 0.2.1

- Chapters and replies are rendered by a vendored markdown-it 14.1.0, so nested lists, tables,
  and links containing parentheses display correctly.

## 0.2.0

- `/codie:open` picks up a commissioned book (a folder with `brief.md`) and plans it.
- The sidebar can be closed and resized, and threads collapse until opened.
- A message box on every page, with one conversation per chapter and one for the book, and
  `codie say` for the session to post unprompted.
- Tables in replies scroll instead of widening the sidebar.

## 0.1.0

- First release as a Claude Code plugin with its own marketplace: `/codie:new` (interview, or
  commission a book from another project), `/codie:open` for an existing book, and the reader,
  CLI and server.
