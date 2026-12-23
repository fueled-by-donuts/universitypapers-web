// Merge (M1): pick papers and the exact version of each. The Agent writes the
// merged text in the background (?proposal=<id>), you read it, and only your
// approval makes the new private draft. "Built from" (M2, ?built=<paper>)
// then shows what went in, read from papersd's lineage, for anyone who can
// open the paper. Who gets a co-author offer, and when, is papersd's rule.

import { api, paper, h, param, base, explain, ApiError, type Paper } from "./review-api";
import { words, sectionDoubt } from "./review-core";
import { parse, isReferences } from "./review-markdown";
import { build } from "./review-text";

interface Source {
  latest: Paper;
  n: number; // the chosen version
  at: Paper; // that version
  on: boolean;
}

const root = document.getElementById("review")!;
let sources: Source[] = [];
let found: Json[] = [];
let recent: Json[] = []; // your latest papers, offered before you search
let title = "";
let busy = "";
let error = "";
type Json = Record<string, any>;

async function add(id: string) {
  if (sources.some((s) => s.latest.id === id)) return;
  try {
    const p = await paper(id);
    sources.push({ latest: p, n: p.version, at: p, on: true });
    found = [];
  } catch (err) {
    error = explain(err, "that paper");
  }
  render();
}

async function choose(s: Source, n: number) {
  s.n = n;
  try {
    s.at = n === s.latest.version ? s.latest : await paper(s.latest.id, n);
  } catch (err) {
    error = explain(err, "that version");
  }
  render();
}

async function search(q: string) {
  if (!q.trim()) return;
  try {
    found = (await api(`search?q=${encodeURIComponent(q)}&n=8`)).results ?? [];
    if (!found.length) error = `Nothing you can open matches “${q}”.`;
    else error = "";
  } catch (err) {
    error = explain(err);
  }
  render();
}

/** papersd merges someone else's version only once it's published: their drafts need their permission. */
const blocked = (s: Source) => s.on && !s.latest.mine && !s.at.published;

function credit(s: Source) {
  if (s.latest.mine) return "Author";
  if (!s.at.published) return h("span", { style: "color: var(--accent)" }, "Unpublished: needs their permission. Pick a published version.");
  return "Co-author offer when you approve";
}

async function merge() {
  const chosen = sources.filter((s) => s.on);
  if (chosen.length < 2 || !title.trim() || chosen.some(blocked)) return;
  busy = "merge";
  error = "";
  render();
  try {
    const m = (await api("merges", { sources: chosen.map((s) => s.at.versionId), title: title.trim() })) as Proposal;
    history.replaceState(null, "", `?proposal=${m.id}`);
    return proposal(m);
  } catch (err) {
    error = explain(err, "one of these versions");
  }
  busy = "";
  render();
}

function head(sub: string, right?: Node) {
  return h("div.rv-head", h("div.t", h("h1", "Merge drafts"), h("span.mono", sub)), h("nav", right ?? h("a", { href: `${base}account/` }, "Cancel")));
}

function render() {
  const chosen = sources.filter((s) => s.on);
  const rows = sources.map((s) => {
    const opts = Array.from({ length: s.latest.version }, (_, i) => s.latest.version - i).map((n) =>
      h("option", { value: n, selected: n === s.n }, `V${n}${n === s.latest.version ? " · latest" : ""}${n === s.n && s.at.published ? " · published" : ""}`));
    const sel = h("select", { "aria-label": `Version of ${s.latest.title}`, onchange: (e: Event) => choose(s, Number((e.target as HTMLSelectElement).value)) }, ...opts);
    return h("div.tr",
      h("span.c0", h("input", { type: "checkbox", checked: s.on, "aria-label": `Include ${s.latest.title}`, onchange: () => { s.on = !s.on; render(); } })),
      h("span.c1", h("b", s.at.title), h("span.mono", [s.at.published ? "Published" : "Draft", `${words(s.at.body).toLocaleString("en")} words`, s.latest.mine ? "Yours" : ""].filter(Boolean).join(" · "))),
      h("span.c2", s.latest.mine ? "You" : s.latest.ownerHandle),
      h("span.c3", sel),
      h("span", { class: s.latest.mine ? "c4 muted" : "c4" }, credit(s)));
  });
  const q = h("input", { id: "find", type: "search", placeholder: "Find a paper you can open", autocomplete: "off", "aria-label": "Find a paper to add" });
  const form = h("form.field", { role: "search", onsubmit: (e: Event) => { e.preventDefault(); search(q.value); } }, q, h("button", { type: "submit" }, "Find"));
  const offer = found.length ? found : recent.filter((p) => !sources.some((s) => s.latest.id === p.id)).map((p) => ({ paperId: p.id, title: p.title, version: p.version, published: p.publishedVersion === p.version }));
  const results = offer.length
    ? h("div.found", ...offer.map((r) => h("button", { type: "button", onclick: () => add(r.paperId) }, `+ ${r.title}`, h("span", `${r.published ? "Published" : "Draft"} · V${r.version}`))))
    : null;
  const name = h("input", { id: "title", value: title, placeholder: "Title of the merged draft", "aria-label": "Title of the merged draft", oninput: (e: Event) => { title = (e.target as HTMLInputElement).value; cta.toggleAttribute("disabled", !ready()); } });
  const ready = () => chosen.length >= 2 && !!title.trim() && !busy && !chosen.some(blocked);
  const cta = h("button.rv-cta", { type: "button", disabled: !ready(), onclick: merge }, busy ? "Asking the Agent…" : "Write the merged text");
  const n = chosen.length;
  root.replaceChildren(
    head("The result is a new draft · sources are kept"),
    h("div.rv-merge",
      h("div.intro", h("h2", n >= 2 ? `Merge ${n} drafts` : "Merge drafts"),
        h("p", "Each source is pinned to the version you pick. Later versions of a source are never pulled in on their own.")),
      h("div.rv-table",
        h("div.tr.th", h("span.c0"), h("span.c1", "Draft"), h("span.c2", "Author"), h("span.c3", "Version"), h("span.c4", "Credit")),
        ...rows,
        h("div.add", h("p.mono", sources.length ? "Add a draft you can open" : "Find the drafts to merge"), form, results ?? "")),
      h("div.name", h("label.mono", { for: "title" }, "Merged draft"), h("div.field", name)),
      error && h("p.rv-err", { role: "alert" }, error)),
    h("div.rv-bar",
      h("p", "The Agent writes the merged text. ", h("b", "Nothing is saved until you approve it"), "; then it's a new private draft, owned by you."),
      cta),
  );
}

interface Proposal {
  id: string;
  title: string;
  status: "writing" | "ready" | "approved" | "discarded";
  note?: string;
  problem?: string;
  sources: { versionId: string; paper: string; title: string; version: number; ownerHandle: string; mine: boolean }[];
  sections: { heading: string; text: string; written: boolean; from: { source: number; heading: string }[]; unsupported?: string[]; claimsChecked?: boolean }[];
  paper?: string;
  updated: number;
}

/** The merged text the Agent proposes: read it, then approve, send back or discard. */
function proposal(m: Proposal, asking = false, err = "") {
  document.title = `${m.title} · merge · University Papers`;
  const url = `merges/${m.id}`;
  if (m.status === "approved") return void location.replace(`${base}account/merge/?built=${m.paper}`);
  if (m.status === "discarded") {
    return root.replaceChildren(head(m.title), h("div.rv-solo", h("div.rv-edge", h("h2", "You discarded this merge."), h("p", "The sources are unchanged."), h("p", h("a.rv-link", { href: `${base}account/merge/` }, "Start another")))));
  }
  const act = async (what: "rewrite" | "approve" | "discard", body: Json, btn: HTMLButtonElement) => {
    btn.disabled = true;
    try {
      const next = (await api(`${url}/${what}`, body)) as Proposal;
      if (what === "approve") {
        history.replaceState(null, "", `?built=${next.paper}`);
        return builtFrom(next.paper!, true);
      }
      proposal(next);
    } catch (e) {
      proposal(m, asking, explain(e, "this merge"));
    }
  };
  const button = (spec: "button.rv-cta" | "button.rv-btn" | "button.rv-link", text: string, what: "rewrite" | "approve" | "discard", body: () => Json) =>
    h(spec as "button", { type: "button", onclick: (e: Event) => act(what, body(), e.currentTarget as HTMLButtonElement) }, text);
  const list = h("ul", ...m.sources.map((s) => h("li", h("b", s.title), ` · V${s.version} · ${s.mine ? "yours" : s.ownerHandle}`)));

  if (m.status === "writing") {
    root.replaceChildren(head(m.title, h("a", { href: `${base}account/` }, "Your papers")),
      h("div.rv-solo", h("div.rv-edge.loud",
        h("p.mono.dotted", m.problem ? "Waiting" : "The Agent is writing"),
        h("h2", m.title), list,
        h("p", m.problem || "It usually takes under a minute. You can leave this page: the text waits for you under Your papers."),
        err && h("p.rv-err", { role: "alert" }, err),
        h("p", button("button.rv-link", "Discard", "discard", () => ({}))))));
    const poll = async () => {
      if (param("proposal") !== m.id) return;
      const next = document.hidden ? m : ((await api(url).catch(() => m)) as Proposal);
      if (next.status === m.status && next.problem === m.problem) setTimeout(poll, m.problem ? 20_000 : 2_000);
      else proposal(next);
    };
    setTimeout(poll, 2_000);
    return;
  }

  const doubted = m.sections.filter((s) => s.unsupported?.length).length;
  const wrote = m.sections.filter((s) => s.written).length;
  const others = new Set(m.sources.filter((s) => !s.mine).map((s) => s.ownerHandle));
  const area = h("textarea", { id: "redo", rows: 3, "aria-label": "What to do differently", placeholder: "What should the Agent do differently?" });
  const letter = (i: number) => String.fromCharCode(65 + i);
  root.replaceChildren(
    head(`${m.title} · not saved yet`, h("a", { href: `${base}account/` }, "Your papers")),
    h("div.rv-strip", { role: "status" }, h("p", h("b", "The Agent wrote the merged text. "),
      `It combined ${wrote} of ${m.sections.length} sections. The others are the sources' own words. Nothing is saved until you approve.`,
      !!doubted && h("b", ` ${doubted} section${doubted === 1 ? " has a claim" : "s have claims"} the sources don't seem to support.`))),
    h("div.rv-body",
      h("article.rv-sheet", h("h1", { class: "rv-title" }, m.title),
        ...m.sections.map((s) => h("section.rv-part", { class: s.written ? "rv-part written" : "rv-part" },
          h("p.mono", `${s.written ? "Combined by the Agent from" : s.from.length > 1 ? "Side by side from" : "Word for word from"} ${s.from.map((f) => `${letter(f.source)}, ${f.heading}`).join(" + ")}`),
          s.heading !== "Opening" && h("h2", s.heading),
          !!sectionDoubt(s) && h("p", { class: s.unsupported?.length ? "doubt" : "rv-hint" }, sectionDoubt(s)),
          h("div.rv-text", null, ...build(parse(s.text), {}, isReferences(s.heading)))))),
      h("aside.rv-margin", { "aria-label": "Sources" },
        h("p.mono", "Sources"),
        ...m.sources.map((s, i) => h("a.rv-card", { href: `${base}account/draft/?id=${s.paper}&v=${s.version}` }, h("span.who", `${letter(i)} · V${s.version} · ${s.mine ? "yours" : s.ownerHandle}`), h("span.note", s.title))),
        m.note && h("p.rv-hint", `You asked for: “${m.note}”`),
        asking && h("div.rv-note", h("div.top", area), h("div.low", h("div.rv-row", button("button.rv-btn", "Write it again", "rewrite", () => ({ note: area.value })), h("button.rv-link", { type: "button", onclick: () => proposal(m) }, "Cancel")))))),
    h("div.rv-bar",
      h("p", "Approving saves this as V1 of a new private draft.", others.size ? ` ${[...others].join(" and ")} then ${others.size > 1 ? "get" : "gets"} a co-author offer.` : ""),
      h("div.rv-row", err && h("span.rv-err", { role: "alert" }, err),
        button("button.rv-link", "Discard", "discard", () => ({})),
        !asking && h("button.rv-btn", { type: "button", onclick: () => proposal(m, true) }, "Send it back"),
        button("button.rv-cta", "Approve → new draft", "approve", () => ({ updated: m.updated })))));
  if (asking) area.focus();
}

/** A source version as GET /api/papers/{id}/lineage returns it. */
interface Lineage {
  kind: "fork" | "merge";
  sourceVersionId: string;
  sourcePaper?: string; // empty when you can't read that version
  sourceVersion?: number;
  title?: string;
  published: boolean;
  authorHandle: string;
  readable: boolean;
}

/** M2: what a paper was built from, from papersd's lineage. */
async function builtFrom(id: string, fresh = false) {
  let P: Paper;
  let list: Lineage[];
  let meHandle = "";
  try {
    [P, list, meHandle] = await Promise.all([
      paper(id),
      api(`papers/${id}/lineage`).then((r) => r.sources as Lineage[]),
      api("me").then((m) => (m.handle as string) ?? "", () => ""),
    ]);
  } catch (err) {
    root.replaceChildren(h("div.rv-solo", h("div.rv-edge.loud", h("p.mono.alert", "Built from"), h("h2", "This paper can't be opened."), h("p", explain(err, "this paper")))));
    return;
  }
  document.title = `Built from · ${P.title} · University Papers`;
  if (!list.length) {
    root.replaceChildren(head(P.title, h("a", { href: `${base}account/draft/?id=${id}` }, "Open the paper")),
      h("div.rv-solo", h("p.rv-hint", "This paper wasn't built from other papers.")));
    return;
  }
  const bodies = await Promise.all(list.map((s) =>
    s.readable && s.sourcePaper ? paper(s.sourcePaper, s.sourceVersion).then((p) => words(p.body), () => 0) : Promise.resolve(0)));
  const total = bodies.reduce((t, n) => t + n, 0) || 1;
  const yours = (s: Lineage) => !!meHandle && s.authorHandle === meHandle;
  const others = list.filter((s) => !(P.mine && yours(s))).length;
  const label = (s: Lineage) => s.title ? `${s.title}` : "A draft you can't open";
  const kind = list[0].kind;
  root.replaceChildren(
    head(`${P.title} · ${kind === "fork" ? "forked" : `merged from ${list.length}`}`, h("a", { href: `${base}account/draft/?id=${id}` }, "Open the paper")),
    fresh ? h("div.rv-strip", { role: "status" },
      h("p", h("b", "The merged draft is saved as V1. "), "It's private to you. The sources are unchanged."),
      h("a.rv-cta", { href: `${base}account/draft/?id=${id}` }, "Open the merged draft →")) : "",
    h("div.rv-split",
      h("div.side", h("span.mono", P.title), h("h2.big", "Built from"),
        h("p", "Each source is pinned to the version that went in. Nothing is pulled in on its own when a source gets a new version."),
        h("div.rv-tree", h("div.src", ...list.map((s) => h("span", `${clip(label(s), 18)}${s.sourceVersion ? ` · V${s.sourceVersion}` : ""}`))), h("span.rail"), h("span.out", kind === "fork" ? "Fork" : "Merged draft"))),
      h("ol.rv-line",
        ...list.map((s, i) => {
          const mine = yours(s);
          const share = bodies[i] ? ` · ${Math.round((bodies[i] / total) * 100)}% of the sources' text` : "";
          // Only the owner knows the paper is theirs: lineage doesn't name the merged paper's owner.
          const credit = !P.mine ? "" : mine ? "Author" : kind === "fork" ? "Cited" : "Co-author offer sent";
          return h("li", { class: P.mine && mine ? null : "new" },
            h("span.n", { style: "font: 600 12px/16px var(--mono); flex-basis: 90px" }, `${s.kind.toUpperCase()}${s.sourceVersion ? ` · V${s.sourceVersion}` : ""}`),
            h("span.what",
              s.readable && s.sourcePaper ? h("a", { href: `${base}account/draft/?id=${s.sourcePaper}&v=${s.sourceVersion}` }, h("b", label(s))) : h("b", label(s)),
              h("span.mono", `${mine ? "You" : s.authorHandle}${s.published ? " · published" : " · draft"}${share}`)),
            credit && h("span", { class: credit === "Author" ? "credit" : "credit offer" }, credit));
        }),
      )),
    P.mine && others && kind === "merge" ? h("p.rv-hint", { style: "padding: 0 72px" }, "Other authors are credited only if they accept. If they decline, their part stays cited.") : "",
  );
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

async function start() {
  const built = param("built");
  if (built) return builtFrom(built);
  const me = await api("me").catch(() => ({ signedIn: false }));
  if (!me.signedIn) {
    root.replaceChildren(h("div.rv-solo", h("div.rv-edge.loud", h("p.mono", "Merge"), h("h2", "Sign in to merge drafts."), h("p", h("a.rv-link", { href: `${base}account/` }, "Sign in")))));
    return;
  }
  const asked = param("proposal");
  if (asked) {
    try {
      return proposal((await api(`merges/${asked}`)) as Proposal);
    } catch (err) {
      return root.replaceChildren(h("div.rv-solo", h("div.rv-edge.loud", h("p.mono.alert", "Merge"), h("h2", "This merge can't be opened."), h("p", err instanceof ApiError && err.status === 404 ? "Only the person merging can see it before it's approved." : explain(err)))));
    }
  }
  recent = ((await api("papers").catch(() => ({ papers: [] }))).papers as Json[]).filter((p) => p.role === "owner").slice(0, 6);
  for (const id of (param("ids") ?? "").split(",").filter(Boolean)) await add(id);
  render();
}

start();
