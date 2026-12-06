// zimone page: renders a unit, anchors questions to passages, and talks to the zimone server.

const $ = (id) => document.getElementById(id);
const els = {
  title: $('cx-workbook-title'),
  conn: $('cx-conn'),
  toggle: $('cx-toggle-side'),
  side: $('cx-side'),
  sideTitle: $('cx-side-title'),
  back: $('cx-back'),
  closeSide: $('cx-close-side'),
  sideScroll: $('cx-side-scroll'),
  banner: $('cx-banner'),
  content: $('cx-content'),
  rail: $('cx-rail'),
  railList: $('cx-rail-list'),
  finish: $('cx-finish'),
  finishBtn: $('cx-finish-btn'),
  finishNote: $('cx-finish-note'),
  pager: $('cx-pager'),
  compose: $('cx-compose'),
  composeConf: $('cx-compose-conf'),
  composeConfLegend: $('cx-compose-conf-legend'),
  composeText: $('cx-compose-text'),
  resolve: $('cx-resolve'),
  threads: $('cx-threads'),
  empty: $('cx-threads-empty'),
  view: $('cx-view'),
  askSel: $('cx-ask-sel'),
  toast: $('cx-toast'),
};

const state = {
  unitId: null, // the unit on screen, or null on the contents page
  terms: null, // workbook.json's display terms: { unit: [singular, plural], workbook: [...] }
  threads: new Map(), // id -> thread
  anchors: new Map(), // thread id -> 'ok' | 'block' | 'scope' | 'quote-changed' | 'block-missing'
  selAnchor: null, // anchor for the floating button
  // What the sidebar shows: null for the list of conversations, else one conversation (see viewThread).
  view: null,
  drafts: new Map(), // viewKey -> unsent message text
  confDrafts: new Map(), // viewKey -> picked confidence ('1'–'3')
  wasDown: false,
  streamLive: false,
  agentOnline: null, // whether a session is watching this workbook; null until the server says
  serverVersion: null, // the zimone version of the server this page first connected to
};

// ---------------------------------------------------------------- utilities

async function api(path, body) {
  const opts = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const res = await fetch(path, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c) n.append(c);
  return n;
}

let toastTimer;
// action: optional {label, run} rendered as a button in the toast.
function toast(msg, action) {
  els.toast.replaceChildren(document.createTextNode(msg));
  if (action) {
    els.toast.append(
      el('button', {
        type: 'button',
        class: 'cx-toast-action',
        text: action.label,
        onclick: () => {
          els.toast.hidden = true;
          action.run();
        },
      }),
    );
  }
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (els.toast.hidden = true), action ? 6000 : 3500);
}

function reportError(err) {
  console.error(err);
  toast(err.message);
}

// Display terms from workbook.json: term('unit') is "unit" (or "chapter", …), term('unit', true) its plural.
const term = (key, plural = false) => (state.terms ? state.terms[key][plural ? 1 : 0] : key);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const awayHint = () => `No Claude session is watching this ${term('workbook')}. Run /zimone:open in its folder; messages wait until then.`;

// The header shows the page's link to the server and, when that's up, whether a session is watching.
function renderConn() {
  const s = !state.streamLive ? (state.wasDown ? 'down' : 'connecting') : state.agentOnline === false ? 'away' : 'live';
  els.conn.dataset.state = s;
  els.conn.textContent = { live: 'live', away: 'zimone away', down: 'disconnected', connecting: 'connecting' }[s];
  els.conn.title = s === 'away' ? awayHint() : 'Connection to the zimone server';
}

// Text for a thread still waiting on zimone: queued (not yet seen) or delivered (seen, no reply yet).
function pendingText(status) {
  if (state.agentOnline === false) return `Waiting for zimone. ${awayHint()}`;
  return status === 'queued' ? 'Waiting for zimone…' : 'zimone is thinking…';
}

// Sidebar state. Wide screens default to open and remember the user's choice; narrow screens
// show it as an overlay that starts closed. Both classes are set so either layout reads them.
const SIDE_KEY = 'zimone.sideClosed';
const narrow = window.matchMedia('(max-width: 900px)');

function setSide(open, { remember = false } = {}) {
  document.body.classList.toggle('cx-side-open', open);
  document.body.classList.toggle('cx-side-closed', !open);
  els.toggle.setAttribute('aria-expanded', String(open));
  if (remember && !narrow.matches) {
    try {
      localStorage.setItem(SIDE_KEY, open ? '0' : '1');
    } catch {
      // Storage unavailable (private window, blocked site data): the choice lasts for this page only.
    }
  }
}

function initialSideOpen() {
  if (narrow.matches) return false;
  try {
    return localStorage.getItem(SIDE_KEY) !== '1';
  } catch {
    return true; // storage unavailable: use the wide-screen default
  }
}

setSide(initialSideOpen());

// Sidebar width (wide screens only): drag the left edge, use arrow keys on it, double-click to reset.
const WIDTH_KEY = 'zimone.sideWidth';
const MIN_SIDE_W = 280;
const maxSideWidth = () => Math.max(MIN_SIDE_W, Math.min(760, Math.round(window.innerWidth * 0.6)));
const resizer = $('cx-resize');
let sideWidth = null; // null: the stylesheet's default width

function setSideWidth(w, { remember = false } = {}) {
  sideWidth = Math.round(Math.min(maxSideWidth(), Math.max(MIN_SIDE_W, w)));
  document.documentElement.style.setProperty('--side-w', `${sideWidth}px`);
  if (remember) {
    try {
      localStorage.setItem(WIDTH_KEY, String(sideWidth));
    } catch {
      // Storage unavailable: the width lasts for this page only.
    }
  }
}

function resetSideWidth() {
  sideWidth = null;
  document.documentElement.style.removeProperty('--side-w');
  try {
    localStorage.removeItem(WIDTH_KEY);
  } catch {
    // Storage unavailable: nothing was saved.
  }
}

try {
  const saved = Number(localStorage.getItem(WIDTH_KEY));
  if (saved > 0) setSideWidth(saved);
} catch {
  // Storage unavailable: start at the default width.
}

resizer.addEventListener('pointerdown', (ev) => {
  if (narrow.matches || ev.button !== 0) return;
  ev.preventDefault();
  resizer.setPointerCapture(ev.pointerId);
  document.body.classList.add('cx-resizing');
  const move = (e) => setSideWidth(window.innerWidth - e.clientX);
  const up = () => {
    resizer.removeEventListener('pointermove', move);
    document.body.classList.remove('cx-resizing');
    if (sideWidth !== null) setSideWidth(sideWidth, { remember: true });
  };
  resizer.addEventListener('pointermove', move);
  resizer.addEventListener('pointerup', up, { once: true });
  resizer.addEventListener('pointercancel', up, { once: true });
});
resizer.addEventListener('keydown', (ev) => {
  if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
  ev.preventDefault();
  const current = sideWidth ?? els.side.getBoundingClientRect().width;
  setSideWidth(current + (ev.key === 'ArrowLeft' ? 24 : -24), { remember: true });
});
resizer.addEventListener('dblclick', resetSideWidth);
window.addEventListener('resize', () => {
  if (sideWidth !== null) setSideWidth(sideWidth); // keep within the new window's limits
});

// ---------------------------------------------------------------- text anchoring

function textNodes(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n);
  return out;
}

const blockText = (root) => textNodes(root).map((n) => n.data).join('');

function offsetIn(root, container, offset) {
  const r = document.createRange();
  r.selectNodeContents(root);
  r.setEnd(container, offset);
  return r.toString().length;
}

// The part of a block that questions can anchor to (a check excludes its button and summary).
const anchorRoot = (block) => block.querySelector(':scope > .cx-check-q') || block;

const blockEl = (id) => els.content.querySelector(`[data-block-id="${CSS.escape(id)}"]`);

function commonPrefixLen(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}
function commonSuffixLen(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return i;
}

function locate(root, quote, prefix, suffix) {
  const text = blockText(root);
  let best = -1;
  let bestScore = -1;
  for (let i = text.indexOf(quote); i !== -1; i = text.indexOf(quote, i + 1)) {
    const score = commonSuffixLen(text.slice(0, i), prefix) + commonPrefixLen(text.slice(i + quote.length), suffix);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return best;
}

function wrapRange(root, start, end, threadId) {
  const segs = [];
  let pos = 0;
  for (const n of textNodes(root)) {
    const s = Math.max(start, pos);
    const e = Math.min(end, pos + n.data.length);
    if (s < e) segs.push([n, s - pos, e - pos]);
    pos += n.data.length;
  }
  for (const [n, s, e] of segs) {
    let target = n;
    if (s > 0) target = target.splitText(s);
    if (e - s < target.data.length) target.splitText(e - s);
    if (!target.data.trim()) continue;
    const mark = el('mark', { class: 'cx-mark', 'data-thread-id': threadId });
    target.parentNode.replaceChild(mark, target);
    mark.append(target);
  }
}

function applyMark(t) {
  if (!t.anchor) return 'scope';
  const block = blockEl(t.anchor.block);
  if (!block) return 'block-missing';
  if (!t.anchor.quote) return 'block';
  const root = anchorRoot(block);
  const start = locate(root, t.anchor.quote, t.anchor.prefix, t.anchor.suffix);
  if (start === -1) return 'quote-changed';
  wrapRange(root, start, start + t.anchor.quote.length, t.id);
  return 'ok';
}

function selectionAnchor() {
  const sel = getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!els.content.contains(range.commonAncestorContainer)) return null;
  const startEl = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
  const block = startEl.closest('[data-block-id]');
  if (!block || !els.content.contains(block)) return null;
  const root = anchorRoot(block);
  if (!root.contains(range.startContainer)) return null;
  const r = range.cloneRange();
  if (!root.contains(r.endContainer)) r.setEnd(root, root.childNodes.length);
  const raw = r.toString();
  const quote = raw.trim();
  if (!quote) return null;
  const start = offsetIn(root, r.startContainer, r.startOffset) + (raw.length - raw.trimStart().length);
  const text = blockText(root);
  return {
    block: block.dataset.blockId,
    quote,
    prefix: text.slice(Math.max(0, start - 40), start),
    suffix: text.slice(start + quote.length, start + quote.length + 40),
    rect: range.getBoundingClientRect(),
  };
}

// ---------------------------------------------------------------- threads

function statusLine(t) {
  if (t.status === 'queued' || t.status === 'delivered') return el('div', { class: 'cx-status', 'data-status': t.status, text: pendingText(t.status) });
  return null;
}

// System messages carry a structured notice; the page words it with the workbook's terms.
function noticeText(n) {
  if (n.type === 'unit_state' && n.state === 'done') {
    return n.next_unit ? `You marked this ${term('unit')} done. zimone will prepare the next one.` : `You marked the last ${term('unit')} done.`;
  }
  if (n.type === 'thread_state' && n.state === 'resolved') return n.by === 'agent' ? 'zimone marked this resolved.' : 'You marked this resolved.';
  return `${n.type}: ${n.state}`;
}

const CONFIDENCE = ['', 'guessing', 'fairly sure', 'certain'];

function messageEl(m) {
  if (m.role === 'system') return el('div', { class: 'cx-msg cx-msg-system', text: m.notice ? noticeText(m.notice) : m.text });
  if (m.role === 'agent') {
    return el('div', { class: 'cx-msg cx-msg-agent' }, el('div', { class: 'cx-msg-label', text: 'zimone' }), el('div', { html: m.html }));
  }
  const conf = m.fields?.confidence ? ` · ${CONFIDENCE[m.fields.confidence]}` : '';
  return el('div', { class: 'cx-msg' }, conf ? el('div', { class: 'cx-msg-label', text: `Your answer${conf}` }) : null, el('div', { class: 'cx-msg-user', text: m.text }));
}

function resolutionEl(t) {
  const label = t.state === 'resolved' ? 'Summary' : 'Earlier summary (you have written since)';
  return el('div', { class: 'cx-resolution' }, el('div', { class: 'cx-msg-label', text: label }), el('div', { html: t.resolution.html }));
}

// Threads come in three shapes: the unit's (or workbook's) own thread, which has no anchor; a
// question about a passage (anchored with a quote); and responses to a whole block such as a check.
const isScopeThread = (t) => t.anchor === null;
const isBlockThread = (t) => Boolean(t.anchor && !t.anchor.quote);
const isCheckBlock = (id) => Boolean(blockEl(id)?.classList.contains('cx-check'));

// The sidebar's views. Each but 'thread' can be open before its thread exists: the first message
// creates it, and the view then shows it.
//   { type: 'scope' }                the unit's (or workbook's) own conversation
//   { type: 'block', block }         the responses to a whole block (a check)
//   { type: 'passage', anchor }      a new question about a selected passage
//   { type: 'thread', id }           an existing passage question
const viewKey = (v) => (v.type === 'scope' ? 'scope' : v.type === 'block' ? `block:${v.block}` : v.type === 'thread' ? `thread:${v.id}` : 'passage');
const viewFor = (t) => (isScopeThread(t) ? { type: 'scope' } : isBlockThread(t) ? { type: 'block', block: t.anchor.block } : { type: 'thread', id: t.id });

// The thread a view shows, or null while it has none yet.
function viewThread(v) {
  if (!v || v.type === 'passage') return null;
  if (v.type === 'thread') return state.threads.get(v.id) ?? null;
  for (const t of state.threads.values()) {
    if (v.type === 'scope' ? isScopeThread(t) : isBlockThread(t) && t.anchor.block === v.block) return t;
  }
  return null;
}

const sideOpen = () => document.body.classList.contains('cx-side-open');
const isShown = (t) => sideOpen() && viewThread(state.view)?.id === t.id;

// Which replies the user has seen, per browser: {"<thread id>@<created>": agent reply count}.
// Keyed with the creation time because thread ids restart when a workbook's server state is reset.
const SEEN_KEY = 'zimone.seenReplies';
const threadKey = (t) => `${t.id}@${t.created}`;
const replyCount = (t) => t.messages.filter((m) => m.role === 'agent').length;
const seen = (() => {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}');
  } catch {
    return {}; // storage unavailable or unreadable: unread dots last for this page only
  }
})();
const isUnread = (t) => replyCount(t) > (seen[threadKey(t)] ?? 0);

function markSeen(t) {
  const n = replyCount(t);
  if ((seen[threadKey(t)] ?? 0) >= n) return;
  seen[threadKey(t)] = n;
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // storage unavailable: the read state lasts for this page only
  }
}

// Scrolls the unit to a thread's passage or block.
function jumpToBlock(blockId, threadId) {
  const target = (threadId && els.content.querySelector(`mark[data-thread-id="${threadId}"]`)) || blockEl(blockId);
  if (!target) return;
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// Highlights the passage or check of the conversation open in the sidebar.
function setActive() {
  for (const n of els.content.querySelectorAll('.cx-active')) n.classList.remove('cx-active');
  const v = state.view;
  if (!v || !sideOpen()) return;
  if (v.type === 'block') blockEl(v.block)?.classList.add('cx-active');
  const t = viewThread(v);
  if (t) for (const n of els.content.querySelectorAll(`mark[data-thread-id="${t.id}"]`)) n.classList.add('cx-active');
}

function chipText(t) {
  if (t.status === 'queued') return 'waiting';
  if (t.status === 'delivered') return state.agentOnline === false ? 'waiting' : 'thinking…';
  if (isScopeThread(t)) return t.messages.length === 1 ? '1 message' : `${t.messages.length} messages`;
  const n = replyCount(t);
  return n === 0 ? 'no reply' : n === 1 ? '1 reply' : `${n} replies`;
}

const anchorNotes = (t) =>
  t.anchor?.quote
    ? {
        'quote-changed': ['passage revised', 'This passage has been revised since you asked.'],
        'block-missing': ['passage removed', `This passage is no longer in the ${term('unit')}.`],
      }
    : { 'block-missing': ['removed', `This is no longer in the ${term('unit')}.`] };

const oneLine = (s) => s.replace(/\s+/g, ' ').trim();
// zimone's messages are Markdown; show links and emphasis as plain text in one-line previews.
const plain = (s) => oneLine(s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`#>]/g, ''));
const previewText = (m) => (m.notice ? noticeText(m.notice) : m.role === 'agent' ? plain(m.text) : oneLine(m.text));
const scopeLabel = () => (state.unitId ? `Conversation about this ${term('unit')}` : `Conversation about the ${term('workbook')}`);

// The line naming what a thread is about.
function threadLabel(t) {
  if (!t || isScopeThread(t)) return scopeLabel();
  if (t.anchor.quote) return t.anchor.quote;
  const q = blockEl(t.anchor.block)?.querySelector(':scope > .cx-check-q');
  return q ? `Check: ${oneLine(q.textContent)}` : `About #${t.anchor.block}`;
}

// One row of the list: t is null for the unit's conversation before it has a message.
function listRow(t) {
  const v = t ? viewFor(t) : { type: 'scope' };
  const scope = v.type === 'scope';
  const note = t && anchorNotes(t)[state.anchors.get(t.id)];
  const latest = t?.messages[t.messages.length - 1];
  const preview = latest ? previewText(latest) : `Message zimone about this ${term(state.unitId ? 'unit' : 'workbook')}`;
  const tags = t
    ? [
        el('span', { class: `cx-chip cx-chip-${t.status}`, text: chipText(t) }),
        t.state === 'resolved' ? el('span', { class: 'cx-chip cx-chip-resolved', text: 'resolved' }) : null,
        isUnread(t) ? el('span', { class: 'cx-new', text: 'new' }) : null,
        note ? el('span', { class: 'cx-detached', text: note[0] }) : null,
      ]
    : [];
  const quoted = Boolean(t?.anchor?.quote);
  return el(
    'button',
    { type: 'button', class: scope ? 'cx-thread cx-thread-convo' : 'cx-thread', 'data-key': viewKey(v), onclick: () => showView(v, { focus: true }) },
    el('span', { class: quoted ? 'cx-thread-quote' : 'cx-thread-quote cx-thread-scope', text: threadLabel(t) }),
    el('span', { class: latest ? 'cx-thread-q' : 'cx-thread-q cx-muted', text: preview }),
    tags.length ? el('span', { class: 'cx-thread-tags' }, ...tags) : null,
  );
}

function blockOrder() {
  const order = new Map();
  els.content.querySelectorAll('[data-block-id]').forEach((n, i) => order.set(n.dataset.blockId, i));
  return order;
}

function renderList() {
  const order = blockOrder();
  const all = [...state.threads.values()];
  const anchored = all.filter((t) => !isScopeThread(t));
  anchored.sort((a, b) => (order.get(a.anchor.block) ?? -1) - (order.get(b.anchor.block) ?? -1) || a.created.localeCompare(b.created));
  const focusedKey = els.threads.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  els.threads.replaceChildren(listRow(all.find(isScopeThread) ?? null), ...anchored.map(listRow));
  if (focusedKey) els.threads.querySelector(`[data-key="${CSS.escape(focusedKey)}"]`)?.focus();
  els.empty.textContent = 'Select a passage in the text to ask about it.';
}

// What the open conversation is about: the passage, the check's problem, or the unit.
function viewContext(v, t) {
  if (v.type === 'scope') return el('div', { class: 'cx-view-title', text: scopeLabel() });
  const note = t && anchorNotes(t)[state.anchors.get(t.id)];
  const noteEl = note ? el('div', { class: 'cx-thread-meta cx-detached', text: note[1] }) : null;
  if (v.type === 'passage' || t?.anchor.quote) {
    const quote = v.type === 'passage' ? v.anchor.quote : t.anchor.quote;
    const block = v.type === 'passage' ? v.anchor.block : t.anchor.block;
    return el('div', { class: 'cx-view-context' }, jumpable(el('blockquote', { class: 'cx-quote', text: quote }), () => jumpToBlock(block, t?.id)), noteEl);
  }
  const block = blockEl(v.block);
  if (!block) return el('div', { class: 'cx-view-context' }, noteEl);
  // A copy of the block as the unit shows it, without the passage highlights.
  const body = anchorRoot(block).cloneNode(true);
  for (const m of body.querySelectorAll('mark')) m.replaceWith(...m.childNodes);
  body.className = 'cx-view-problem';
  return el(
    'div',
    { class: 'cx-view-context' },
    jumpable(el('div', { class: 'cx-view-block' }, isCheckBlock(v.block) ? el('div', { class: 'cx-check-label', text: 'Check your understanding' }) : null, body), () => jumpToBlock(v.block)),
    noteEl,
  );
}

// Makes n a control that scrolls the unit to what the conversation is about.
function jumpable(n, jump) {
  n.dataset.jump = '';
  n.title = 'Show in text';
  n.tabIndex = 0;
  n.setAttribute('role', 'button');
  n.addEventListener('click', jump);
  n.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      jump();
    }
  });
  return n;
}

const viewHint = (v) =>
  v.type === 'scope'
    ? `Message zimone about this ${term(state.unitId ? 'unit' : 'workbook')}: a question, a request, how it’s going.`
    : v.type === 'block' && isCheckBlock(v.block)
      ? 'Answer in your own words below and say how sure you are. You can ask zimone about the question here too.'
      : null;

function renderView() {
  const v = state.view;
  const t = viewThread(v);
  const parts = [viewContext(v, t)];
  if (!t || t.messages.length === 0) {
    const hint = viewHint(v);
    if (hint) parts.push(el('p', { class: 'cx-empty', text: hint }));
  } else {
    // The summary sits where it was written in the conversation.
    let summaryShown = !t.resolution;
    for (const m of t.messages) {
      if (!summaryShown && m.at > t.resolution.at) {
        parts.push(resolutionEl(t));
        summaryShown = true;
      }
      parts.push(messageEl(m));
    }
    if (!summaryShown) parts.push(resolutionEl(t));
  }
  if (t) parts.push(statusLine(t));
  els.view.replaceChildren(...parts.filter(Boolean));
}

function composeFor(v) {
  const t = viewThread(v);
  const check = v.type === 'block' && isCheckBlock(v.block);
  const first = !t || !t.messages.some((m) => m.role === 'user');
  return { t, check, first };
}

// Fits the message box to the open conversation: placeholder, confidence choices, resolve button.
function renderCompose() {
  const v = state.view;
  if (!v) return;
  const { t, check, first } = composeFor(v);
  els.composeConf.hidden = !check;
  els.composeConfLegend.textContent = first ? 'How sure are you?' : 'If this is another answer, how sure are you?';
  els.composeText.placeholder =
    v.type === 'scope'
      ? `Message zimone about this ${term(state.unitId ? 'unit' : 'workbook')}…`
      : v.type === 'passage'
        ? 'Ask about this passage…'
        : check
          ? first
            ? 'Answer in your own words…'
            : 'Ask, reply, or try again…'
          : 'Follow up…';
  els.resolve.hidden = !(check && t && t.messages.length && t.state !== 'resolved');
}

// Redraws the sidebar, keeping the reader's place: a conversation scrolled to its end stays there.
function renderSide() {
  const v = state.view;
  const sc = els.sideScroll;
  const atEnd = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 40;
  const top = sc.scrollTop;
  els.threads.hidden = els.empty.hidden = v !== null;
  els.view.hidden = els.compose.hidden = v === null;
  els.back.hidden = v === null || !state.unitId; // the contents page has only its own conversation
  els.sideTitle.hidden = !els.back.hidden;
  const t = viewThread(v);
  if (t && sideOpen()) markSeen(t);
  if (v) {
    renderView();
    renderCompose();
  } else renderList();
  sc.scrollTop = v && atEnd ? sc.scrollHeight : top;
  renderCheckBoxes();
  renderRailChecks();
  setActive();
}

// Opens a conversation in the sidebar (or, with null, the list), with its unsent draft.
function showView(v, { focus = false } = {}) {
  state.view = v;
  if (v) {
    setSide(true);
    els.composeText.value = state.drafts.get(viewKey(v)) ?? '';
    const conf = state.confDrafts.get(viewKey(v));
    for (const r of els.composeConf.querySelectorAll('input')) r.checked = r.value === conf;
  }
  renderSide();
  els.sideScroll.scrollTop = v ? els.sideScroll.scrollHeight : 0;
  if (focus && v) els.composeText.focus();
}

function upsertThread(t) {
  const prev = state.threads.get(t.id);
  state.threads.set(t.id, t);
  if (!prev) state.anchors.set(t.id, applyMark(t));
  const visible = isShown(t);
  renderSide();
  if (prev && replyCount(t) > replyCount(prev) && !visible) {
    toast(isScopeThread(t) ? 'New message from zimone' : 'zimone answered', { label: 'Show', run: () => showView(viewFor(t)) });
  } else if (t.resolution && t.resolution.at !== prev?.resolution?.at && !visible) {
    toast('zimone summarised how it went', { label: 'Show', run: () => jumpToBlock(t.anchor.block, t.id) });
  }
}

// ---------------------------------------------------------------- checks

// A check shows its question, a button that opens its conversation in the sidebar, and, once
// resolved, zimone's summary of how it went.
function decorateChecks() {
  for (const check of els.content.querySelectorAll('.cx-check')) {
    if (check.dataset.blockId) check.append(el('div', { class: 'cx-check-foot' }));
  }
}

function checkStatus(t) {
  if (!t || t.messages.length === 0) return null;
  const waiting = t.status === 'queued' || t.status === 'delivered';
  if (waiting && t.state === 'resolved') {
    return el('span', { class: 'cx-status', text: state.agentOnline === false ? `Resolved. ${pendingText(t.status)}` : 'Resolved. zimone is writing a summary…' });
  }
  if (waiting) return el('span', { class: 'cx-status', text: pendingText(t.status) });
  const n = t.messages.filter((m) => m.role !== 'system').length;
  return el('span', { class: 'cx-hint' }, document.createTextNode(n === 1 ? '1 message' : `${n} messages`), isUnread(t) ? el('span', { class: 'cx-new', text: 'new' }) : null);
}

// Rebuilds a check's foot only when what it shows has changed: it sits in the unit's live region,
// and rebuilding would also take keyboard focus off its button.
function renderCheckBoxes() {
  for (const foot of els.content.querySelectorAll('.cx-check > .cx-check-foot')) {
    const id = foot.parentElement.dataset.blockId;
    const v = { type: 'block', block: id };
    const t = viewThread(v);
    const started = Boolean(t?.messages.some((m) => m.role === 'user'));
    const label = !started ? 'Answer' : t.state === 'resolved' ? 'Reopen' : 'Continue';
    const resolution = t?.resolution ? resolutionEl(t) : null;
    const status = checkStatus(t);
    const sig = JSON.stringify([label, resolution?.outerHTML ?? null, status?.outerHTML ?? null]);
    if (foot.dataset.sig === sig) continue;
    foot.dataset.sig = sig;
    const hadFocus = foot.contains(document.activeElement);
    const btn = el('button', { type: 'button', class: started ? 'cx-btn cx-btn-quiet' : 'cx-btn', text: label, onclick: () => showView(v, { focus: true }) });
    foot.replaceChildren(...(resolution ? [resolution] : []), el('div', { class: 'cx-row' }, btn, status));
    if (hadFocus) btn.focus();
  }
}

// ---------------------------------------------------------------- contents rail

// The unit's headings and checks as a strip of marks in the left margin, the section on screen
// highlighted. Hovering or tabbing in expands it into a list of links; on touch, a tap on the strip
// expands it. Hidden for a unit with no `##` heading.
const RAIL_OPEN_DELAY = 120;
const RAIL_CLOSE_DELAY = 300;
// target: the block last jumped to, kept as the current section until the reader scrolls (a short
// last section can't scroll to the top, so the usual rule would pick the one after it).
const rail = { items: [], open: false, hovering: false, pressing: false, pointer: 'mouse', openTimer: 0, closeTimer: 0, frame: 0, target: null };
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const CHECK_STATUS = { open: 'Check, not answered: ', active: 'Check, in conversation: ', resolved: 'Check, resolved: ' };

// Rebuilt when a unit (re)loads. A live update leaves an open rail open, with focus where it was.
function buildRail() {
  const items = [];
  // Glosses and invalid blocks render their Markdown directly inside, so a heading there is no section.
  for (const b of els.content.querySelectorAll(':scope > [data-block-id]:not(.cx-gloss, .cx-invalid)')) {
    const h = b.querySelector(':scope > h1, :scope > h2, :scope > h3');
    const q = b.classList.contains('cx-check') ? b.querySelector(':scope > .cx-check-q') : null;
    if (h) items.push({ id: b.dataset.blockId, kind: h.localName, text: oneLine(h.textContent) });
    else if (q) items.push({ id: b.dataset.blockId, kind: 'check', text: oneLine(q.textContent) });
  }
  if (JSON.stringify(items) !== JSON.stringify(rail.items)) {
    const focused = els.rail.contains(document.activeElement) ? document.activeElement.dataset.block : null;
    rail.items = items;
    const show = items.some((i) => i.kind === 'h2');
    els.rail.hidden = !show;
    document.body.classList.toggle('cx-has-rail', show);
    els.railList.replaceChildren(...(show ? items.map(railRow) : []));
    els.rail.style.setProperty('--rail-n', String(items.length));
    if (!show) closeRail();
    if (focused) els.railList.querySelector(`a[data-block="${CSS.escape(focused)}"]`)?.focus();
  }
  if (rail.target && !items.some((i) => i.id === rail.target)) rail.target = null;
  renderRailChecks();
  updateRailCurrent();
}

function railRow(item) {
  return el(
    'li',
    { class: `cx-rail-item cx-rail-${item.kind}` },
    el(
      'a',
      { href: `#${item.id}`, 'data-block': item.id },
      el('span', { class: 'cx-rail-mark', 'aria-hidden': 'true' }),
      el('span', { class: 'cx-rail-text' }, item.kind === 'check' ? el('span', { class: 'cx-sr' }) : null, document.createTextNode(item.text)),
    ),
  );
}

// A check's dot: hollow until answered, accent while its conversation is open, green once resolved.
function renderRailChecks() {
  for (const a of els.railList.querySelectorAll('.cx-rail-check > a')) {
    const t = viewThread({ type: 'block', block: a.dataset.block });
    const s = !t?.messages.some((m) => m.role === 'user') ? 'open' : t.state === 'resolved' ? 'resolved' : 'active';
    if (a.dataset.state === s) continue;
    a.dataset.state = s;
    a.querySelector('.cx-sr').textContent = CHECK_STATUS[s];
  }
}

// The current section is the last heading above a line a quarter of the way down the reading
// area; at the end of the page, the last heading on screen.
function updateRailCurrent() {
  if (els.rail.hidden) return;
  const headerBottom = document.querySelector('.cx-top').getBoundingClientRect().bottom;
  const line = headerBottom + (window.innerHeight - headerBottom) / 4;
  const doc = document.documentElement;
  const atEnd = doc.scrollHeight > window.innerHeight && window.scrollY + window.innerHeight >= doc.scrollHeight - 2;
  let current = null;
  for (const item of rail.items) {
    if (item.kind === 'check') continue;
    const top = blockEl(item.id).getBoundingClientRect().top;
    if (current === null || top <= line || (atEnd && top < window.innerHeight)) current = item.id;
  }
  if (rail.target) {
    const top = blockEl(rail.target).getBoundingClientRect().top;
    if (top >= headerBottom - 1 && top < window.innerHeight) current = rail.target;
  }
  for (const a of els.railList.querySelectorAll('a')) {
    const on = a.dataset.block === current;
    a.parentElement.classList.toggle('cx-current', on);
    if (on) a.setAttribute('aria-current', 'location');
    else a.removeAttribute('aria-current');
  }
}

function scheduleRailCurrent() {
  if (!rail.frame) rail.frame = requestAnimationFrame(() => ((rail.frame = 0), updateRailCurrent()));
}

function openRail() {
  clearTimeout(rail.openTimer);
  clearTimeout(rail.closeTimer);
  if (rail.open || els.rail.hidden) return;
  rail.open = true;
  els.rail.classList.add('cx-rail-open');
  // A list taller than the screen scrolls; start it at the current section.
  const cur = els.railList.querySelector('.cx-current');
  if (cur && els.rail.scrollHeight > els.rail.clientHeight) els.rail.scrollTop = cur.offsetTop - els.rail.clientHeight / 2;
}

function closeRail() {
  clearTimeout(rail.openTimer);
  clearTimeout(rail.closeTimer);
  if (!rail.open) return;
  rail.open = false;
  els.rail.classList.remove('cx-rail-open');
  els.rail.scrollTop = 0;
}

// The block a #fragment names, or null if there's none or it isn't valid percent-encoding.
function hashBlockId() {
  try {
    return decodeURIComponent(location.hash.slice(1)) || null;
  } catch {
    return null; // a hand-typed or truncated link: nothing to scroll to
  }
}

// Scrolls to a heading or check and flashes it. From the keyboard, focus moves there too.
function goToBlock(id, { smooth = true, focus = false } = {}) {
  const b = blockEl(id);
  if (!b) return;
  rail.target = rail.items.some((i) => i.id === id && i.kind !== 'check') ? id : null;
  b.scrollIntoView({ behavior: smooth && !reducedMotion.matches ? 'smooth' : 'auto', block: 'start' });
  b.classList.remove('cx-flash');
  void b.offsetWidth; // restart the animation
  b.classList.add('cx-flash');
  if (focus) {
    b.tabIndex = -1;
    b.focus({ preventScroll: true });
  }
}

// A press inside the rail can move focus to the page (a tap on the panel's padding): not a reason to close.
els.rail.addEventListener('pointerdown', (ev) => {
  rail.pointer = ev.pointerType;
  rail.pressing = true;
});
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => (rail.pressing = false), true);
els.rail.addEventListener('pointerenter', (ev) => {
  if (ev.pointerType === 'touch') return;
  rail.hovering = true;
  clearTimeout(rail.closeTimer);
  if (!rail.open) rail.openTimer = setTimeout(openRail, RAIL_OPEN_DELAY);
});
els.rail.addEventListener('pointerleave', (ev) => {
  if (ev.pointerType === 'touch') return;
  rail.hovering = false;
  clearTimeout(rail.openTimer);
  if (els.rail.querySelector(':focus-visible')) return; // the keyboard is still in the list
  rail.closeTimer = setTimeout(closeRail, RAIL_CLOSE_DELAY);
});
// Opens for keyboard focus only: a tap or click also focuses a link, and the click decides those.
els.rail.addEventListener('focusin', (ev) => ev.target.matches(':focus-visible') && openRail());
els.rail.addEventListener('focusout', (ev) => {
  if (!rail.hovering && !rail.pressing && !els.rail.contains(ev.relatedTarget)) closeRail();
});
els.rail.addEventListener('click', (ev) => {
  const a = ev.target.closest('a[data-block]');
  const keyboard = ev.detail === 0;
  const touch = !keyboard && rail.pointer !== 'mouse';
  // A tap on the closed strip only opens it: its marks are too small to aim at.
  if (!rail.open && !keyboard && (touch || !a)) {
    ev.preventDefault();
    a?.blur();
    openRail();
    return;
  }
  if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return; // let the browser open it elsewhere
  ev.preventDefault();
  if (!keyboard) a.blur();
  if (touch) closeRail();
  goToBlock(a.dataset.block, { focus: keyboard });
});
document.addEventListener('pointerdown', (ev) => {
  if (rail.open && !els.rail.contains(ev.target)) closeRail();
});
// The reader scrolling on their own ends a jump's hold on the current section.
for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) {
  window.addEventListener(type, () => (rail.target = null), { capture: true, passive: true });
}
els.content.addEventListener('animationend', (ev) => ev.target.classList.remove('cx-flash'));
// A link to a section of the unit on screen only changes the hash.
window.addEventListener('hashchange', () => {
  const id = hashBlockId();
  if (state.unitId && id) goToBlock(id);
});
window.addEventListener('scroll', scheduleRailCurrent, { passive: true });
window.addEventListener('resize', scheduleRailCurrent);

// ---------------------------------------------------------------- views

function scrollAnchor() {
  for (const n of els.content.querySelectorAll('[data-block-id]')) {
    const r = n.getBoundingClientRect();
    if (r.bottom > 60) return { id: n.dataset.blockId, top: r.top };
  }
  return null;
}

function renderPager(u) {
  const side = (n, prev) => {
    if (!n) return el('span');
    if (!n.exists) return el('span', { text: `${prev ? 'Previous' : 'Next'}: ${n.title} (not written yet)` });
    return el('a', { href: `/u/${n.id}`, text: prev ? `← ${n.title}` : `${n.title} →` });
  };
  els.pager.replaceChildren(side(u.prev, true), side(u.next, false));
}

// Drops a view whose thread or passage is gone (after a reload or a reset of the server's state).
function viewStillValid(v) {
  if (!v) return true;
  if (v.type === 'thread') return state.threads.has(v.id);
  if (v.type === 'passage') return Boolean(blockEl(v.anchor.block));
  if (v.type === 'block') return Boolean(blockEl(v.block)) || Boolean(viewThread(v));
  return true;
}

async function loadUnit(id, { preserve = false } = {}) {
  const anchor = preserve ? scrollAnchor() : null;
  let wb, unit, threads;
  try {
    [wb, unit, { threads }] = await Promise.all([api('/api/workbook'), api(`/api/units/${id}`), api(`/api/threads?unit=${encodeURIComponent(id)}`)]);
  } catch (err) {
    els.banner.hidden = false;
    els.banner.textContent = err.message;
    els.content.replaceChildren();
    buildRail();
    els.finish.hidden = true;
    return;
  }
  state.unitId = id;
  state.terms = wb.terms;
  renderConn();
  els.title.textContent = wb.title;
  document.title = `${unit.title} · ${wb.title}`;

  els.banner.hidden = unit.errors.length === 0;
  if (unit.errors.length) {
    els.banner.replaceChildren(
      document.createTextNode(`This ${term('unit')} has formatting errors (zimone has been asked to keep them valid):`),
      el('ul', {}, ...unit.errors.map((e) => el('li', { text: `line ${e.line}: ${e.message}` }))),
    );
  }

  els.content.innerHTML = unit.html;
  decorateChecks();
  state.threads = new Map(threads.map((t) => [t.id, t]));
  state.anchors = new Map();
  for (const t of threads) state.anchors.set(t.id, applyMark(t));
  if (!viewStillValid(state.view)) state.view = null;
  renderSide();
  buildRail();

  renderPager(unit);
  els.finish.hidden = false;
  els.finishBtn.textContent = `I've finished this ${term('unit')}`;
  els.finishNote.textContent =
    unit.state === 'done' ? `You marked this ${term('unit')} done.` : `Tells zimone to prepare the next ${term('unit')} based on how this one went.`;

  if (anchor) {
    const n = blockEl(anchor.id);
    if (n) window.scrollBy(0, n.getBoundingClientRect().top - anchor.top);
  } else if (!preserve && hashBlockId()) {
    // A link to a section, such as one opened from the contents rail in a new tab.
    goToBlock(hashBlockId(), { smooth: false });
  }
  updateRailCurrent();
}

async function loadToc() {
  document.body.classList.add('cx-toc-view');
  let wb, threads;
  try {
    [wb, { threads }] = await Promise.all([api('/api/workbook'), api('/api/threads?unit=')]);
  } catch (err) {
    els.banner.hidden = false;
    els.banner.textContent = err.message;
    return;
  }
  state.terms = wb.terms;
  renderConn();
  els.title.textContent = wb.title;
  document.title = wb.title;
  const items = wb.units.map((u) => {
    const tag = u.state ? el('span', { class: 'cx-tag', text: u.state }) : null;
    if (!u.exists) return el('li', { class: 'cx-pending' }, document.createTextNode(u.title), el('span', { class: 'cx-tag', text: 'not written yet' }));
    return el('li', {}, el('a', { href: `/u/${u.id}`, text: u.title }), tag);
  });
  els.content.replaceChildren(
    el('div', { class: 'cx-toc' }, el('h1', { text: wb.title }), wb.subtitle ? el('p', { class: 'cx-subtitle', text: wb.subtitle }) : null, el('h2', { text: 'Contents' }), el('ol', {}, ...items)),
  );
  state.threads = new Map(threads.map((t) => [t.id, t]));
  // The contents page has one conversation, the workbook's, so the sidebar shows it directly.
  const first = state.view === null;
  state.view = { type: 'scope' };
  renderSide();
  if (first) els.sideScroll.scrollTop = els.sideScroll.scrollHeight;
}

// ---------------------------------------------------------------- compose

els.composeText.addEventListener('input', () => {
  if (state.view) state.drafts.set(viewKey(state.view), els.composeText.value);
});
els.composeConf.addEventListener('change', () => {
  const picked = els.composeConf.querySelector('input:checked');
  if (state.view && picked) state.confDrafts.set(viewKey(state.view), picked.value);
});

els.compose.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const v = state.view;
  const text = els.composeText.value.trim();
  if (!v || !text) return;
  const { t, check, first } = composeFor(v);
  const picked = check ? els.composeConf.querySelector('input:checked') : null;
  if (check && first && !picked) return toast('Say how sure you are.');
  const fields = picked ? { confidence: Number(picked.value) } : undefined;
  let body;
  if (t) body = { thread_id: t.id, text, fields };
  else if (v.type === 'scope') body = { unit: state.unitId, text };
  else if (v.type === 'block') body = { unit: state.unitId, anchor: { block: v.block }, text, fields };
  else {
    const a = v.anchor;
    // A passage question always starts its own thread.
    body = { unit: state.unitId, anchor: { block: a.block, quote: a.quote, prefix: a.prefix, suffix: a.suffix }, text };
  }
  const key = viewKey(v);
  const btn = els.compose.querySelector('button[type=submit]');
  // Clear first: a live update may redraw the sidebar before the request returns.
  els.composeText.value = '';
  if (picked) picked.checked = false;
  state.drafts.delete(key);
  state.confDrafts.delete(key);
  btn.disabled = true;
  try {
    const nt = await api('/api/messages', body);
    if (v.type === 'passage') getSelection().removeAllRanges();
    if (v.type === 'passage' && state.view === v) state.view = { type: 'thread', id: nt.id };
    upsertThread(nt);
    if (state.view?.type === 'thread' && state.view.id === nt.id) els.sideScroll.scrollTop = els.sideScroll.scrollHeight;
  } catch (err) {
    reportError(err);
    if (state.drafts.get(key)) return; // the user has written something newer since
    state.drafts.set(key, text);
    if (picked) state.confDrafts.set(key, picked.value);
    if (state.view && viewKey(state.view) === key) {
      els.composeText.value = text;
      if (picked) picked.checked = true;
    }
  } finally {
    btn.disabled = false;
  }
});
els.composeText.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) els.compose.requestSubmit();
  if (ev.key === 'Escape') els.composeText.blur();
});

els.resolve.addEventListener('click', async () => {
  const t = viewThread(state.view);
  if (!t) return;
  els.resolve.disabled = true;
  try {
    const { thread } = await api(`/api/threads/${encodeURIComponent(t.id)}/state`, { state: 'resolved' });
    upsertThread(thread);
  } catch (err) {
    reportError(err);
  } finally {
    els.resolve.disabled = false;
  }
});

els.back.addEventListener('click', () => {
  const left = state.view;
  showView(null);
  // Back to the row just left, or the first row if that conversation never started.
  if (left) (els.threads.querySelector(`[data-key="${CSS.escape(viewKey(left))}"]`) ?? els.threads.querySelector('.cx-thread'))?.focus();
});
els.toggle.addEventListener('click', () => {
  setSide(!sideOpen(), { remember: true });
  renderSide();
});
els.closeSide.addEventListener('click', () => {
  setSide(false, { remember: true });
  setActive();
  els.toggle.focus();
});
// Esc closes the contents rail if it's open; otherwise it goes back from a conversation to the
// list, then closes the sidebar. In a text field it only leaves the field (the message box blurs
// itself).
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape' || (ev.target instanceof Element && ev.target.closest('textarea, input:not([type=radio])'))) return;
  if (rail.open) {
    closeRail(); // focus stays on its link, so the keyboard keeps its place
    return;
  }
  if (!sideOpen()) return;
  if (state.view && state.unitId) els.back.click();
  else els.closeSide.click();
});

// Floating "Ask about this" button for selections.
function updateAskButton() {
  const a = state.unitId ? selectionAnchor() : null;
  state.selAnchor = a;
  if (!a) {
    els.askSel.hidden = true;
    return;
  }
  els.askSel.hidden = false;
  const w = els.askSel.offsetWidth;
  const x = Math.min(Math.max(8, a.rect.right - w), window.innerWidth - w - 8);
  const y = a.rect.bottom + 8 > window.innerHeight - 40 ? a.rect.top - 40 : a.rect.bottom + 8;
  els.askSel.style.left = `${x}px`;
  els.askSel.style.top = `${y}px`;
}
document.addEventListener('mouseup', () => setTimeout(updateAskButton, 0));
document.addEventListener('keyup', (ev) => ev.shiftKey && updateAskButton());
document.addEventListener('selectionchange', () => {
  if (getSelection().isCollapsed) els.askSel.hidden = true;
});
window.addEventListener('scroll', () => (els.askSel.hidden = true), { passive: true });
els.askSel.addEventListener('mousedown', (ev) => ev.preventDefault());
els.askSel.addEventListener('click', () => {
  els.askSel.hidden = true;
  if (!state.selAnchor) return;
  const { rect, ...anchor } = state.selAnchor;
  state.drafts.delete('passage'); // a new passage starts a new question
  showView({ type: 'passage', anchor }, { focus: true });
});

els.content.addEventListener('click', (ev) => {
  const mark = ev.target.closest('mark.cx-mark');
  if (!mark || !getSelection().isCollapsed) return;
  const t = state.threads.get(mark.dataset.threadId);
  if (t) showView(viewFor(t));
});

els.finishBtn.addEventListener('click', async () => {
  els.finishBtn.disabled = true;
  try {
    const { thread } = await api(`/api/units/${encodeURIComponent(state.unitId)}/state`, { state: 'done' });
    els.finishNote.textContent = 'Marked done. zimone will prepare what comes next.';
    if (thread) {
      upsertThread(thread);
      showView({ type: 'scope' });
    }
  } catch (err) {
    reportError(err);
  } finally {
    els.finishBtn.disabled = false;
  }
});

// ---------------------------------------------------------------- live updates

function connectStream() {
  const es = new EventSource('/api/stream');
  es.onopen = () => {
    state.streamLive = true;
    renderConn();
    if (state.wasDown) {
      state.wasDown = false;
      resync();
    }
  };
  es.onerror = () => {
    state.streamLive = false;
    state.wasDown = true;
    renderConn();
  };
  es.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'server') {
      // A server of another zimone version serves another version of this page: load it.
      if (state.serverVersion !== null && msg.version !== state.serverVersion) location.reload();
      state.serverVersion = msg.version;
    } else if (msg.type === 'agent') {
      state.agentOnline = msg.online;
      renderConn();
      renderSide();
    } else if (msg.type === 'thread' && msg.thread.unit === state.unitId) upsertThread(msg.thread);
    else if (msg.type === 'unit' && msg.id === state.unitId) {
      loadUnit(state.unitId, { preserve: true }).then(() => toast(`zimone updated this ${term('unit')}`), reportError);
    } else if (msg.type === 'workbook' || msg.type === 'unit') resync();
  };
}

function resync() {
  if (state.unitId) loadUnit(state.unitId, { preserve: true }).catch(reportError);
  else if (document.body.classList.contains('cx-toc-view')) loadToc().catch(reportError);
}

const route = location.pathname.match(/^\/u\/([\w-]+)\/?$/);
connectStream();
if (route) loadUnit(route[1]).catch(reportError);
else loadToc().catch(reportError);
