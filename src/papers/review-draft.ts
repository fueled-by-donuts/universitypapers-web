// A paper from papersd, read and annotated (R1), or reviewed by its owner (R2).
// Select text, write a note; the Agent reads its intent at once and, for a
// Rewrite or Clarify, writes a suggestion. The owner turns the ready
// suggestions into one revision.

import { api, paper, h, param, base, explain, dialog, ApiError, type Json, type Paper } from "./review-api";
import {
  Offsets, blocks, section, segments, state, stateLabel, intentMeaning, readerNames, words, when, doubt, ending,
  type Annotation, type Intent, type Block,
} from "./review-core";

let id = param("id") ?? "";
// A shared link: the token sits after #, so it reaches no log and no Referer.
const token = new URLSearchParams(location.hash.slice(1)).get("link") ?? "";
const askedV = Number(param("v")) || undefined;
const root = document.getElementById("review")!;

let P: Paper;
let latest = 0;
let signedIn = false;
let me = ""; // the signed-in account's id
let at: Offsets;
let bs: Block[];
let anns: Annotation[] = [];
let names = new Map<string, string>();
let active = "";
let pending: { start: number; stop: number } | null = null; // UTF-16
let busy = "";
let error = "";
let openRev: { id: string; created: number } | null = null; // the open revision on this version
let sources = 0; // versions this paper was built from (lineage)

const isMine = (a: Annotation) => !P.mine || a.author === me;

const here = (a: Annotation) => a.versionId === P.versionId;
const onLatest = () => P.version === latest;

async function load() {
  try {
    if (token) {
      P = (await api("links/open", { token })) as Paper;
      id = P.id;
    } else P = await paper(id, askedV);
  } catch (err) {
    return token && err instanceof ApiError && err.status === 404
      ? edge("Link off", "This link doesn't work any more.", "The author turned it off, or it was cut short when it was copied. Ask them for a new one.")
      : edge("Can't open", "Only people who can open this draft can annotate it.", explain(err, "this draft"));
  }
  latest = askedV ? (await paper(id).catch(() => P)).version : P.version;
  at = new Offsets(P.body);
  bs = blocks(P.body);
  document.title = `${P.title} · University Papers`;
  const who: Json = await api("me").catch(() => ({ signedIn: false }));
  signedIn = !!who.signedIn;
  me = who.id ?? "";
  // Signed in, the paper is in Your papers from now on and the link has done its job.
  if (token && signedIn) history.replaceState(null, "", `?id=${id}`);
  if (P.mine || P.role === "coauthor" || !token) active = param("note") ?? "";
  const [, lineage] = await Promise.all([
    loadAnnotations(),
    api(`papers/${id}/lineage`).then((r) => r.sources as unknown[]).catch(() => []),
  ]);
  sources = lineage.length;
  if (P.mine && onLatest()) {
    const list = (await api(`papers/${id}/revisions`).catch(() => ({ revisions: [] }))).revisions as Json[];
    const r = list.find((x) => x.status === "open" && x.baseVersion === P.version);
    if (r) openRev = { id: r.id, created: r.created };
  }
  render();
  if (active) document.querySelector(`mark[data-ann="${active}"]`)?.scrollIntoView({ block: "center" });
  if (signedIn) setInterval(poll, 20_000);
}

async function loadAnnotations() {
  if (!signedIn) return;
  try {
    anns = (await api(`papers/${id}/annotations`)).annotations as Annotation[];
    names = readerNames(anns);
  } catch (err) {
    error = explain(err);
  }
}

// The server retries waiting notes on its own loop; pick up what it finished.
async function poll() {
  if (document.hidden || busy || pending) return;
  if (!anns.some((a) => ["waiting", "writing", "reading"].includes(state(a)))) return;
  await loadAnnotations();
  render();
}

function edge(label: string, title: string, body: string) {
  root.replaceChildren(
    h("div.rv-solo", h("div.rv-edge.loud", h("p.mono.alert", label), h("h2", title), h("p", body),
      h("p", h("a.rv-link", { href: `${base}account/` }, "Your papers")))),
  );
}

// ---- Render ----

function render() {
  const focus = document.activeElement?.id;
  root.replaceChildren(head(), strip() ?? "", h("div.rv-body", sheet(), margin()));
  if (focus) document.getElementById(focus)?.focus();
}

function head() {
  const vis = P.published ? "Published" : "Draft";
  const whose = P.mine ? "yours" : P.role === "coauthor" ? `you co-author this with ${P.ownerHandle}` : `by ${P.ownerHandle}`;
  const open = P.mine && !P.published ? { private: "only you", link: "shared by link", team: "shared with your team", public: "public" }[P.visibility] : "";
  const meta = [`${vis} V${P.version}`, open, whose].filter(Boolean).join(" · ");
  return h("div.rv-head",
    h("div.t", h("h1", P.title), h("span.mono", meta)),
    h("nav", { "aria-label": "Paper" },
      !onLatest() && h("a", { href: `?id=${id}` }, `Latest is V${latest} →`),
      sources > 0 && h("a", { href: `${base}account/merge/?built=${id}` }, `Built from ${sources}`),
      signedIn && (P.mine || P.published) && h("a", { href: `${base}account/merge/?ids=${id}` }, "Merge…"),
      P.mine && onLatest() && h("a", { href: `${base}account/write/?id=${id}` }, "Edit"),
      P.mine && h("button", { type: "button", onclick: share }, "Share"),
      P.mine && onLatest() && !P.published && h("button", { type: "button", onclick: publish }, `Publish V${P.version}`),
      P.mine && h("a", { href: `${base}account/versions/?id=${id}` }, `Versions (${latest})`),
      !P.mine && signedIn && h("span.mono", "Select text to annotate"),
    ),
  );
}

/** The owner's band: what is ready and the one thing to do next (R2, E1). */
function strip() {
  if (!P.mine || !onLatest()) return null;
  const open = anns.filter((a) => here(a) && a.status !== "resolved");
  if (!open.length) return null;
  const by = (s: string) => open.filter((a) => state(a) === s).length;
  const ready = by("ready");
  const waiting = by("waiting");
  const writing = by("writing") + by("reading");
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const text: (Node | string)[] = [];
  let action: Node | null = null;
  if (ready) {
    text.push(h("b", `${plural(ready, "suggestion is", "suggestions are")} ready.`),
      ready > 1 ? " The Agent combines them into one revision so they fit together." : " The Agent turns it into a revision for you to approve.");
    if (writing) text.push(` ${plural(writing, "more is", "more are")} still being written.`);
    if (waiting) text.push(` ${plural(waiting, "note waits", "notes wait")} for the Agent and ${waiting === 1 ? "joins" : "join"} the next one.`);
    // An open revision holds the owner's decisions; asking for a new one supersedes it and drops them.
    action = openRev
      ? h("span.rv-row",
          h("button.rv-link", { type: "button", onclick: rebuild, disabled: !!busy }, busy === "revision" ? "The Agent is combining them…" : "Start over (drops your decisions)"),
          h("a.rv-cta", { href: `${base}account/revision/?id=${openRev.id}` }, "Continue the open revision →"))
      : h("button.rv-cta", { type: "button", onclick: rebuild, disabled: !!busy }, busy === "revision" ? "The Agent is combining them…" : "Review revision →");
  } else if (waiting) {
    text.push(h("b", `${plural(waiting, "note is", "notes are")} waiting for the Agent.`), " Nothing is lost. They join the next revision once the Agent is back.");
    action = h("button.rv-link", { type: "button", onclick: retry, disabled: !!busy }, busy === "retry" ? "Asking…" : "Try the Agent again");
  } else if (writing) {
    text.push(h("b", `The Agent is writing ${plural(writing, "suggestion", "suggestions")}.`), " They show up here when they're ready.");
  } else {
    text.push(h("b", `${plural(open.length, "note", "notes")}, nothing to change.`), " Remarks don't make a revision.");
  }
  return h("div.rv-strip", { role: "status" }, h("p", ...text), action);
}

function sheet() {
  const spans = anns
    .filter((a) => here(a) && a.status !== "resolved")
    .map((a) => ({ id: a.id, start: at.toChar(a.start), stop: at.toChar(a.stop) }));
  if (pending) spans.unshift({ id: "", ...pending });
  const first = bs[0];
  const titled = first?.kind === "h" && first.level === 1;
  const text = h("div.rv-text", { "data-text": true });
  for (const b of bs) {
    const el = b.kind === "h" ? h(`h${Math.min(b.level + (titled ? 0 : 1), 6)}` as "h2") : h("p");
    el.dataset.start = String(b.start);
    for (const s of segments(b.start, b.start + b.text.length, spans)) {
      const t = P.body.slice(s.start, s.stop);
      if (s.id === undefined) el.append(t);
      else el.append(h("mark", { "data-ann": s.id, class: s.id === active || (s.id === "" && pending) ? "on" : null }, t));
    }
    text.append(el);
  }
  const meta = [P.level, `${words(P.body).toLocaleString("en")} words`, P.written].filter(Boolean).join(" · ");
  return h("article.rv-sheet", h("span.mono", meta), !titled && h("h1", { class: "rv-title" }, P.title), text);
}

function margin() {
  const list = anns.filter(here);
  const openCount = list.filter((a) => a.status !== "resolved").length;
  const label = P.mine ? `Annotations on V${P.version} · ${openCount} open` : `Your notes on V${P.version} · ${list.length}`;
  const kids: (Node | null | false)[] = [];
  if (!signedIn) {
    kids.push(h("div.rv-edge", h("p.mono", "Annotate"), h("h2", "Sign in to annotate."),
      h("p", "Notes are tied to your passkey, so the author knows who wrote them."),
      h("p", h("a.rv-link", { href: `${base}account/`, onclick: comeBack }, "Sign in"))));
  } else if (pending) {
    kids.push(composer());
  } else {
    const a = anns.find((x) => x.id === active);
    if (a && isMine(a) && !P.mine) kids.push(detail(a));
  }
  if (error) kids.push(h("p.rv-err", { role: "alert" }, error));
  if (signedIn) {
    kids.push(h("p.mono", label));
    if (!list.length && !pending) kids.push(h("p.rv-hint", P.mine ? "No notes on this version yet. Readers annotate by selecting text." : "Select any passage to write a note on it."));
    for (const a of list) kids.push(card(a));
    const elsewhere = anns.filter((a) => !here(a)).sort((a, b) => b.version - a.version || b.created - a.created);
    if (elsewhere.length) {
      kids.push(h("p.mono", "On other versions"));
      for (const a of elsewhere) kids.push(past(a));
    }
  }
  return h("aside.rv-margin", { "aria-label": "Annotations" }, ...kids);
}

/** A note on another version, with how it ended. */
function past(a: Annotation) {
  const done = a.status === "resolved";
  return h("a.rv-card", { href: `?id=${id}&v=${a.version}&note=${a.id}` },
    h("span.who", `${who(a)} · on V${a.version}`),
    h("span.note", a.note),
    a.outcome === "made" && a.outcomeText && h("span.note", h("ins", a.outcomeText)),
    h(`span.st.${done && a.outcome === "made" ? "resolved" : "remark"}` as "span", done ? ending(a) : stateLabel[state(a)]));
}

function who(a: Annotation) {
  if (!P.mine) return "You";
  return a.author === me ? "You" : names.get(a.author) ?? "Reader";
}

function card(a: Annotation) {
  const s = state(a);
  const on = a.id === active;
  const intent = a.intent ? ` · ${a.intent}` : "";
  const sec = section(bs, at.toChar(a.start));
  const kids: (Node | string | false)[] = [
    h("span.who", `${who(a)}${intent}${sec ? ` · ${sec}` : ""}`),
    h("span.note", a.note),
  ];
  if (on && P.mine) {
    kids.push(h("span.rv-hint", `On “${clip(a.quote, 120)}”`));
    if (a.suggestion?.replacement != null) kids.push(h("span.note", h("ins", a.suggestion.replacement)));
  }
  const g = a.suggestion;
  if (P.mine && s !== "resolved" && g?.noteFromAuthor) {
    kids.push(h("span.rv-hint", `↺ You sent it back: “${clip(g.noteFromAuthor, 120)}”${g.replacement != null && g.replacement === g.previous ? " The Agent returned the same text." : ""}`));
  }
  if (P.mine && s === "ready" && doubt(g!)) kids.push(h("span.doubt", doubt(g!)));
  kids.push(h(`span.st.${s}`, s === "resolved" ? ending(a) : stateLabel[s]));
  return h("button.rv-card", { type: "button", class: on ? "rv-card on" : "rv-card", "aria-pressed": String(on), onclick: () => pick(a.id) }, ...kids);
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Writing a note on the selected text. */
function composer() {
  const quote = P.body.slice(pending!.start, pending!.stop);
  const area = h("textarea", { id: "note", "aria-label": "Your note", placeholder: "What should change, or what's unclear?", rows: 4 });
  const post = h("button.rv-cta", { type: "button", disabled: !!busy, onclick: () => submit(area.value) }, busy === "post" ? "The Agent is reading it…" : "Post note");
  area.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(area.value); });
  queueMicrotask(() => area.focus());
  return h("div", { style: "display:flex;flex-direction:column;gap:10px" },
    h("p.mono", "Your note"),
    h("div.rv-note", h("div.top", h("p.quote", clip(quote, 280)), area)),
    h("div.rv-row", post, h("button.rv-link", { type: "button", onclick: cancel }, "Cancel")),
    h("p.rv-hint", P.published
      ? "Published text never changes. A Rewrite here becomes a suggestion for the author's next draft."
      : P.mine ? "Your note goes to the Agent like anyone's. Nothing changes until you approve a revision."
      : "Only the author can change the paper. Your note and the Agent's suggestion go to them for approval."),
  );
}

/** A note just posted, or one of yours picked: the Agent's reading and the override (R1, E1). */
function detail(a: Annotation) {
  const s = state(a);
  const seg = h("div.rv-seg", { role: "group", "aria-label": "Intent" },
    ...(["remark", "rewrite", "clarify"] as const).map((i) =>
      h("button", { type: "button", "aria-pressed": String(a.intent === i), disabled: !!busy || a.status === "resolved", onclick: () => override(a, i) }, i[0].toUpperCase() + i.slice(1))),
  );
  const low: (Node | false)[] = [];
  if (s === "waiting") {
    low.push(h("p.mono.dotted", "Agent unavailable"),
      h("p", h("b", "Your note is saved. "), "The Agent will read it when it's back."),
      seg,
      h("p.rv-hint", "Pick Remark, Rewrite or Clarify yourself if you want; it won't be overwritten. Nothing is lost."));
  } else {
    low.push(h("p.mono.dotted", a.intentBy === "reader" ? "You marked this as" : "The Agent read this as"), seg);
    if (a.intent) low.push(h("p", intentMeaning[a.intent as Exclude<Intent, "">]));
    if (s === "ready") low.push(h("p.mono", "Suggested text"), h("p.sugg", a.suggestion!.replacement!));
    if (s === "ready" && a.suggestion!.gap) low.push(h("p.rv-hint", "The Agent left a gap where it had no fact to go on. The author fills it in."));
    if (s === "writing") low.push(h("p.rv-hint", "The Agent is writing the suggestion."));
    if (a.status !== "resolved") low.push(h("p.rv-hint", "Wrong reading? Tap another one."));
    else {
      if (a.outcome === "made" && a.outcomeText) low.push(h("p.mono", "It now reads"), h("p.sugg", a.outcomeText));
      low.push(h("p.rv-hint", ending(a)));
    }
  }
  return h("div", { style: "display:flex;flex-direction:column;gap:10px" },
    h("p.mono", `Your note · posted ${when(a.created)}`),
    h("div.rv-note", { class: busy === "intent" ? "rv-note rv-busy" : "rv-note" }, h("div.top", a.note), h("div.low", ...low)),
    h("div.rv-row", h("button.rv-cta", { type: "button", onclick: () => pick("") }, "Done")),
  );
}

// ---- Sharing and publishing ----

/** Signing in from a shared link comes back to it. The token stays in this tab. */
function comeBack() {
  if (token) sessionStorage.setItem("after-sign-in", `${base}account/draft/#link=${token}`);
}

interface Sharing {
  visibility: string;
  token?: string;
  people: { handle: string; role: "reader" | "coauthor" }[];
}

async function share() {
  let s: Sharing;
  let err = "";
  let copied = false;
  let off = false; // asked to turn it off, not yet confirmed
  try {
    s = (await api(`papers/${id}/share`)) as Sharing;
  } catch (e) {
    error = explain(e);
    return render();
  }
  dialog("Share the draft", (redraw) => {
    const set = async (link: boolean) => {
      try {
        s = (await api(`papers/${id}/share`, { link })) as Sharing;
        P.visibility = s.visibility;
        err = "";
      } catch (e) {
        err = explain(e);
      }
      off = copied = false;
      redraw();
      render();
    };
    const kids: (Node | string)[] = [];
    if (s.token) {
      const url = `${location.origin}${base}account/draft/#link=${s.token}`;
      const field = h("input", { readonly: true, value: url, "aria-label": "Link to the draft", onfocus: (e: Event) => (e.target as HTMLInputElement).select() });
      const copy = async () => {
        try {
          await navigator.clipboard.writeText(url);
          copied = true;
          redraw();
        } catch {
          field.focus(); // selected, ready to copy by hand
        }
      };
      kids.push(h("p", "Anyone with this link can read the drafts. To leave notes they sign in."),
        h("div.rv-row.link", field, h("button.rv-cta", { type: "button", onclick: copy }, copied ? "Copied" : "Copy link")));
    } else if (s.visibility === "private") {
      kids.push(h("p", P.published ? "The published version is open to anyone. Only you can open the drafts after it." : "Only you can open this draft."),
        h("div.rv-row", h("button.rv-cta", { type: "button", onclick: () => set(true) }, "Create a link")));
    } else kids.push(h("p", `The drafts are open to ${s.visibility === "team" ? "your team" : "anyone"}.`));
    if (s.people.length) {
      kids.push(h("p.mono", "Who has it"), h("ul", ...s.people.map((p) => h("li", h("b", p.handle), p.role === "coauthor" ? " · co-author" : " · opened the link"))));
    }
    if (s.token) {
      kids.push(off
        ? h("div.rv-row", h("p", "The link stops working for everyone who has it. Co-authors keep their access."),
            h("button.rv-btn", { type: "button", onclick: () => set(false) }, "Turn it off"), h("button.rv-link", { type: "button", onclick: () => { off = false; redraw(); } }, "Keep it"))
        : h("div.rv-row", h("button.rv-link", { type: "button", onclick: () => { off = true; redraw(); } }, "Turn the link off")));
    }
    if (err) kids.push(h("p.rv-err", { role: "alert" }, err));
    return kids;
  });
}

function publish() {
  let err = "";
  let sending = false;
  const open = anns.filter((a) => here(a) && a.status !== "resolved").length;
  dialog(`Publish V${P.version}?`, (redraw) => {
    const go = async () => {
      sending = true;
      redraw();
      try {
        await api(`papers/${id}/publish`, { version: P.version });
        location.href = `${base}account/draft/?id=${id}`;
        location.reload();
      } catch (e) {
        err = explain(e);
        sending = false;
        redraw();
      }
    };
    return [
      h("p", "Anyone can read it from then on, and it's for good: a published version can't be edited, made private again or deleted. You can still add new drafts and publish them later."),
      open ? h("p", h("b", `${open} note${open === 1 ? " is" : "s are"} still open on this version.`)) : "",
      h("div.rv-row", h("button.rv-cta", { type: "button", disabled: sending, onclick: go }, sending ? "Publishing…" : `Publish V${P.version} for good`)),
      err ? h("p.rv-err", { role: "alert" }, err) : "",
    ];
  });
}

// ---- Actions ----

function pick(aid: string) {
  active = active === aid ? "" : aid;
  pending = null;
  error = "";
  render();
  if (active) document.querySelector(`mark[data-ann="${active}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
}

function cancel() {
  pending = null;
  render();
}

async function submit(note: string) {
  if (!note.trim() || !pending || busy) return;
  busy = "post";
  error = "";
  render();
  try {
    const a = (await api(`papers/${id}/annotations`, {
      version: P.version, start: at.toByte(pending.start), stop: at.toByte(pending.stop), note,
    })) as Annotation;
    anns.push(a);
    names = readerNames(anns);
    active = a.id;
    pending = null;
  } catch (err) {
    error = explain(err, "this draft");
  }
  busy = "";
  render();
}

async function override(a: Annotation, intent: Intent) {
  if (a.intent === intent || busy) return;
  busy = "intent";
  error = "";
  render();
  try {
    const next = (await api(`annotations/${a.id}`, { intent }, "PATCH")) as Annotation;
    anns = anns.map((x) => (x.id === a.id ? next : x));
  } catch (err) {
    error = explain(err);
  }
  busy = "";
  render();
}

async function retry() {
  busy = "retry";
  render();
  try {
    const r = await api("agent/retry", {});
    await loadAnnotations();
    if (r.waiting) error = `${r.waiting} still waiting: the Agent is unavailable. papersd keeps retrying on its own.`;
  } catch (err) {
    error = explain(err);
  }
  busy = "";
  render();
}

/** Asks the Agent for a revision of every ready suggestion. It supersedes the open one. */
async function rebuild() {
  busy = "revision";
  error = "";
  render();
  try {
    const r = await api(`papers/${id}/revisions`, {});
    location.href = `${base}account/revision/?id=${r.id}`;
    return;
  } catch (err) {
    error = err instanceof ApiError && err.status === 503
      ? "The Agent couldn't build the revision right now. Your notes and suggestions are kept; try again in a minute."
      : explain(err);
  }
  busy = "";
  render();
}

// ---- Selecting text ----

/** The UTF-16 offset in the paper's text of a DOM point inside the text. */
function offsetOf(node: Node, off: number): number | null {
  const el = (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement)?.closest<HTMLElement>("[data-start]");
  if (!el) return null;
  const r = document.createRange();
  r.setStart(el, 0);
  r.setEnd(node, off);
  return Number(el.dataset.start) + r.toString().length;
}

function selected() {
  if (!signedIn || busy) return;
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const r = sel.getRangeAt(0);
  const text = root.querySelector("[data-text]");
  if (!text || !text.contains(r.commonAncestorContainer)) return;
  let s = offsetOf(r.startContainer, r.startOffset);
  let e = offsetOf(r.endContainer, r.endOffset);
  if (s == null || e == null) return;
  while (s < e && /\s/.test(P.body[s])) s++;
  while (e > s && /\s/.test(P.body[e - 1])) e--;
  if (e - s < 2) return;
  pending = { start: s, stop: e };
  active = "";
  error = "";
  sel.removeAllRanges();
  render();
}

root.addEventListener("mouseup", () => setTimeout(selected));
root.addEventListener("keyup", (e) => { if (e.shiftKey) selected(); });
root.addEventListener("click", (e) => {
  const m = (e.target as Element).closest<HTMLElement>("mark[data-ann]");
  if (m && m.dataset.ann && getSelection()?.isCollapsed) pick(m.dataset.ann);
});

if (!id && !token) edge("No paper", "Open a paper from Your papers.", "This page shows one paper at a time.");
else load();
