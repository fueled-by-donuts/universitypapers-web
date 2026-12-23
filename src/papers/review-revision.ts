// A revision (R3): every pending suggestion rewritten together. The owner
// keeps, drops or sends back each change, sees the text approval would make,
// and approves. Undecided changes are kept (papersd Approve).

import { api, paper, h, param, base, explain, ApiError, type Paper } from "./review-api";
import { Offsets, blocks, section, preview, joined, made, needsDecision, doubt, tally, readerNames, type Annotation, type Change } from "./review-core";
import { parse, type MdNode } from "./review-markdown";
import { build, passage } from "./review-text";

interface Revision {
  id: string;
  paper: string;
  baseVersionId: string;
  baseVersion: number;
  status: "open" | "approved" | "superseded";
  resultVersionId?: string;
  created: number;
  text: string;
  changes: Change[];
  /** False while the Agent still has changes to check for made-up claims. */
  claimsChecked?: boolean;
}

const id = param("id") ?? "";
const root = document.getElementById("review")!;

let R: Revision;
let B: Paper; // the base version
let latest = 0;
let anns: Annotation[] = [];
let names = new Map<string, string>();
let focus = 0;
let asking = 0; // the change whose request note is being written
let full = false;
let busy = "";
let error = "";

async function load() {
  try {
    R = (await api(`revisions/${id}`)) as Revision;
    [B, latest] = await Promise.all([paper(R.paper, R.baseVersion), paper(R.paper).then((p) => p.version)]);
  } catch (err) {
    root.replaceChildren(h("div.rv-solo", h("div.rv-edge.loud", h("p.mono.alert", "Revision"), h("h2", "Only the paper's owner reviews its revisions."), h("p", explain(err, "this revision")))));
    return;
  }
  anns = ((await api(`papers/${R.paper}/annotations`).catch(() => ({ annotations: [] }))).annotations ?? []) as Annotation[];
  names = readerNames(anns);
  focus = R.changes.find((c) => !c.decision)?.seq ?? R.changes[0]?.seq ?? 0;
  document.title = `Revision of ${B.title} · University Papers`;
  render();
  setTimeout(recheck, 3_000);
}

/** Until every change is checked, look again: what the check finds needs a decision. */
async function recheck(tries = 0) {
  if (R.status !== "open" || R.claimsChecked !== false) return;
  if (!document.hidden && !busy && !asking) {
    const seen = R;
    const next = (await api(`revisions/${id}`).catch(() => null)) as Revision | null;
    // A decision or a note begun meanwhile wins: the next look has its result.
    if (next && R === seen && !busy && !asking && JSON.stringify(next) !== JSON.stringify(R)) {
      R = next;
      render();
    }
  }
  setTimeout(recheck, tries < 20 ? 3_000 : 20_000, tries + 1);
}

const stale = () => latest !== R.baseVersion;
const locked = () => R.status !== "open" || stale();

function render() {
  root.replaceChildren(head(), h("div.rv-rev", changes(), previewPane()), bar());
  document.getElementById("ask")?.focus();
}

function head() {
  const fromSugg = new Set(R.changes.map((c) => c.suggestion).filter(Boolean)).size;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return h("div.rv-head",
    h("div.t", h("h1", B.title), h("span.mono", `Revision of V${R.baseVersion} · ${plural(R.changes.length, "change")} from ${plural(fromSugg, "suggestion")}`)),
    h("nav", { "aria-label": "Paper" },
      h("a", { href: `${base}account/versions/?id=${R.paper}` }, "Versions"),
      h("a", { href: `${base}account/draft/?id=${R.paper}` }, "← Back to draft")),
  );
}

function sourceOf(c: Change) {
  return c.suggestion ? anns.find((x) => x.suggestion?.id === c.suggestion) : undefined;
}

/** A little of the base text around a change, so the card reads as a sentence. */
function context(text: string, at: Offsets, c: Change): [string, string] {
  const s = at.toChar(c.start);
  const e = at.toChar(c.stop);
  let before = text.slice(Math.max(0, s - 60), s);
  let after = text.slice(e, e + 60);
  before = before.includes("\n") ? before.slice(before.lastIndexOf("\n") + 1) : before.replace(/^\S*\s/, "");
  after = after.includes("\n") ? after.slice(0, after.indexOf("\n")) : after.replace(/\s\S*$/, "");
  return [before && (s - 60 > 0 && !text.slice(s - 60, s).includes("\n") ? "…" : "") + before, after && after + (after.length >= 40 ? "…" : "")];
}

function changes() {
  const at = new Offsets(B.body);
  const bs = blocks(B.body);
  const t = tally(R.changes);
  const label = [`Changes`, t.kept && `${t.kept} kept`, t.sent && `${t.sent} to redo`, t.dropped && `${t.dropped} dropped`, t.undecided && `${t.undecided} undecided`].filter(Boolean).join(" · ");
  const toggle = h("div.rv-toggle", { role: "group", "aria-label": "Preview" },
    h("button", { type: "button", "aria-pressed": String(!full), onclick: () => { full = false; render(); } }, "Changes"),
    h("button", { type: "button", "aria-pressed": String(full), onclick: () => { full = true; render(); } }, "Full text"));
  const cards = R.changes.map((c) => {
    const a = sourceOf(c);
    const sec = section(bs, at.toChar(c.start));
    const by = c.authorHandle || (a && names.get(a.author)) || "a reader";
    const from = !c.suggestion ? "Agent's fit change" : `From ${by}'s note${a?.intent === "clarify" ? " (clarify)" : ""}`;
    const d = c.decision || "";
    const dLabel = { keep: "✓ Kept", drop: "Dropped", request: "↺ Sent back", "": "Undecided" }[d];
    const [pre, post] = context(B.body, at, c);
    const btn = (dec: "keep" | "request" | "drop", text: string) =>
      h(`button.rv-btn${dec === "request" ? ".req" : ""}` as "button", {
        type: "button",
        "aria-pressed": String(d === dec),
        disabled: locked() || !!busy || (dec === "request" && !c.suggestion) || (dec === "keep" && !!c.gap),
        title: dec === "keep" && c.gap ? "This change leaves a gap: send it back with the missing fact, or drop it." : dec === "request" && !c.suggestion ? "This change carries out no suggestion: keep or drop it." : null,
        onclick: () => (dec === "request" ? ask(c.seq) : decide(c.seq, dec)),
      }, text);
    const kids: (Node | false)[] = [
      h("div.top", h("span", `${c.seq}${sec ? ` · ${sec}` : ""} · ${from}`), h(`span.d.${d || "none"}` as "span", dLabel)),
      h("p.diff", pre, c.old && h("del", null, ...passage(c.old)), c.old && c.new ? " " : "", c.new && h("ins", null, ...passage(c.new)), post),
      !!a?.suggestion?.noteFromAuthor && h("p.rv-hint", `↺ You sent the last one back: “${a.suggestion.noteFromAuthor}”${a.suggestion.replacement === a.suggestion.previous ? " The Agent returned the same text." : ""}`),
      d !== "drop" && d !== "request" && !!doubt(c) && h("p.doubt", doubt(c)),
      h("div.btns", btn("keep", "Keep"), btn("request", "Request a change"), btn("drop", "Drop")),
    ];
    if (asking === c.seq) {
      const area = h("textarea", { id: "ask", "aria-label": "Your note to the Agent", placeholder: "What should the Agent do instead?" });
      area.value = c.requestNote ?? "";
      kids.push(h("div.ask", h("p.mono", "Your note to the Agent"), area,
        h("div.rv-row", h("button.rv-btn.req", { type: "button", "aria-pressed": "true", disabled: !!busy, onclick: () => decide(c.seq, "request", area.value) }, "Send back"),
          h("button.rv-link", { type: "button", onclick: () => { asking = 0; render(); } }, "Cancel"))));
    } else if (d === "request") {
      kids.push(h("div.ask", h("p.mono", "Your note to the Agent"), h("p", c.requestNote ?? ""),
        h("p.rv-hint", "Stays out of this version. The new suggestion comes in the next revision.")));
    }
    return h("section.rv-change", {
      class: c.seq === focus ? "rv-change on" : "rv-change",
      "aria-label": `Change ${c.seq}`,
      onclick: () => { if (focus !== c.seq) { focus = c.seq; render(); } },
    }, ...kids);
  });
  return h("div.rv-changes", h("div.head", h("p.mono", label), toggle), ...cards);
}

function previewPane() {
  let runs;
  try {
    runs = preview(B.body, R.changes);
  } catch (err) {
    return h("div.rv-preview", h("p.rv-err", (err as Error).message));
  }
  const text = joined(runs);
  // UTF-16 ranges of new text, and where sent-back changes sit.
  const ins: { id: string; start: number; stop: number }[] = [];
  const sent: { pos: number; seq: number }[] = [];
  let pos = 0;
  for (const r of runs) {
    if (r.kind === "new") ins.push({ id: String(r.seq), start: pos, stop: pos + r.text.length });
    if (r.kind === "sent") sent.push({ pos, seq: r.seq! });
    pos += r.text.length;
  }
  const bs = blocks(text);
  const nodes = parse(text);
  const here = (n: MdNode, pos: number) => pos >= n.start && pos <= n.stop;
  const touched = (n: MdNode) => ins.some((i) => i.stop > n.start && i.start <= n.stop) || sent.some((s) => here(n, s.pos));
  // Changes view: the touched blocks, each under the heading it sits in.
  const keep = new Set<number>();
  nodes.forEach((n, i) => {
    if (!touched(n)) return;
    keep.add(i);
    for (let j = i - 1; j >= 0; j--) if (nodes[j].type === "heading") { keep.add(j); break; }
  });
  const shown = nodes.map((_, i) => i).filter((i) => full || keep.has(i));
  const els = build(nodes, { spans: ins, deeper: 1, wrap: (_, t) => h("ins", null, t) });
  const sheet = h("div.rv-text");
  for (const i of shown) {
    sheet.append(els[i]);
    for (const s of sent.filter((x) => here(nodes[i], x.pos))) {
      const mark = h("span.sent", `↺ Change ${s.seq} sent back`);
      if (/^(P|H\d)$/.test(els[i].tagName)) els[i].append(" ", mark);
      else sheet.append(h("p", mark));
    }
  }
  const secs = [...new Set(ins.map((i) => section(bs, i.start)).filter(Boolean))];
  const range = secs.length ? ` · ${secs[0]}${secs.length > 1 ? `–${secs[secs.length - 1]}` : ""}` : "";
  const nothing = !R.changes.some(made);
  return h("div.rv-preview",
    h("p.mono", locked()
      ? `What this revision would have made of V${R.baseVersion}${full ? "" : range}`
      : nothing ? `V${R.baseVersion} stays as it is` : `V${R.baseVersion + 1} if you approve now${full ? "" : range}`),
    h("div.rv-sheet", shown.length ? sheet : h("p.rv-hint", "No change would be made.")));
}

function bar() {
  if (R.status === "approved") {
    return h("div.rv-bar", h("p", h("b", "Approved. "), R.resultVersionId === R.baseVersionId ? "No version was added: nothing was kept." : "The approved text is the newest draft."),
      h("a.rv-cta", { href: `${base}account/versions/?id=${R.paper}` }, "See versions →"));
  }
  if (R.status === "superseded") {
    return h("div.rv-bar", h("p", h("b", "A newer revision replaced this one. "), "Its decisions don't carry over."),
      h("a.rv-cta", { href: `${base}account/draft/?id=${R.paper}` }, "Back to the draft →"));
  }
  if (stale()) {
    return h("div.rv-bar", h("p", h("b", `Out of date: V${latest} was added after this revision was made. `), `Approve is off. Its notes stay on V${R.baseVersion}; they don't move to V${latest} on their own.`),
      h("a.rv-cta", { href: `${base}account/draft/?id=${R.paper}` }, `Open V${latest} →`));
  }
  const n = R.changes.filter(made).length;
  const sent = R.changes.filter((c) => c.decision === "request").map((c) => c.seq);
  const next = R.baseVersion + 1;
  const blocked = R.changes.filter(needsDecision).map((c) => c.seq);
  const says: (Node | string)[] = n
    ? ["Approving adds ", h("b", `V${next} as a new draft`), `. V${R.baseVersion} stays as it is. Undecided changes are kept`]
    : [h("b", "Nothing would change"), `: approving adds no version`];
  if (sent.length) says.push(`; change${sent.length > 1 ? "s" : ""} ${sent.join(", ")} ${sent.length > 1 ? "go" : "goes"} back to the Agent`);
  says.push(".");
  if (blocked.length) says.splice(0, says.length, h("b", `Decide on change${blocked.length > 1 ? "s" : ""} ${blocked.join(", ")} first. `), "The Agent left a gap there, or wrote something neither the paper nor a note says.");
  if (R.claimsChecked === false) says.push(" The Agent hasn't checked every change for made-up claims yet.");
  return h("div.rv-bar", h("p", ...says),
    h("div.rv-row",
      error && h("span.rv-err", { role: "alert" }, error),
      h("button.rv-link", { type: "button", disabled: !!busy, onclick: dropAll }, "Drop all"),
      h("button.rv-cta", { type: "button", disabled: !!busy || !!blocked.length, onclick: approve },
        busy === "approve" ? "Approving…" : n ? `Approve ${n} change${n > 1 ? "s" : ""} → V${next}` : "Approve")));
}

// ---- Actions ----

function ask(seq: number) {
  asking = seq;
  focus = seq;
  render();
}

async function decide(seq: number, decision: "keep" | "drop" | "request", note?: string) {
  if (decision === "request" && !note?.trim()) {
    error = "A request needs a note for the Agent.";
    render();
    return;
  }
  busy = "decide";
  error = "";
  try {
    R = (await api(`revisions/${id}/changes/${seq}`, decision === "request" ? { decision, note } : { decision })) as Revision;
    asking = 0;
    focus = seq;
  } catch (err) {
    error = explain(err, "this revision");
  }
  busy = "";
  render();
}

async function dropAll() {
  busy = "decide";
  render();
  try {
    for (const c of R.changes) if (c.decision !== "drop") R = (await api(`revisions/${id}/changes/${c.seq}`, { decision: "drop" })) as Revision;
  } catch (err) {
    error = explain(err, "this revision");
  }
  busy = "";
  render();
}

async function approve() {
  busy = "approve";
  error = "";
  render();
  try {
    const done = (await api(`revisions/${id}/approve`, {})) as Revision;
    location.href = `${base}account/versions/?id=${done.paper}&approved=${done.id}`;
    return;
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      latest = await paper(R.paper).then((p) => p.version).catch(() => latest);
      // Approving finishes the check, which may have found something to decide on.
      R = (await api(`revisions/${id}`).catch(() => R)) as Revision;
    }
    error = explain(err, "this revision");
  }
  busy = "";
  render();
}

if (!id) root.replaceChildren(h("div.rv-solo", h("p.rv-hint", "Open a revision from a draft's “Review revision”.")));
else load();
