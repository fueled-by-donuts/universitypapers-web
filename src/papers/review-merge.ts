// Merge (M1): pick drafts you can open and the exact version of each; the
// result is a new private draft that records those versions (lineage). Then
// "Built from" (M2, ?built=<paper>) shows what went in, read from papersd's
// lineage, so it works for anyone who can open the paper, any time after. papersd takes the merged text from
// the page: the starting text is the chosen versions one after another, and
// the Agent's work on it goes through annotations and revisions as usual.
// Who gets a co-author offer is papersd's rule (every other source owner, at
// merge time); this page only reports it.

import { api, paper, h, param, base, explain, type Paper } from "./review-api";
import { words } from "./review-core";

interface Source {
  latest: Paper;
  n: number; // the chosen version
  at: Paper; // that version
  on: boolean;
}

const root = document.getElementById("review")!;
let sources: Source[] = [];
let found: Json[] = [];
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
  return "Co-author offer when you merge";
}

/** The merged draft's starting text: each source under its own heading, without its title line. */
function compose(t: string, chosen: Source[]) {
  const parts = chosen.map((s) => {
    const body = s.at.body.replace(/^\s*#\s[^\n]*\n+/, "");
    return `## ${s.at.title} (V${s.n})\n\n${body.trim()}`;
  });
  return `# ${t}\n\n${parts.join("\n\n")}\n`;
}

async function merge() {
  const chosen = sources.filter((s) => s.on);
  if (chosen.length < 2 || !title.trim() || chosen.some(blocked)) return;
  busy = "merge";
  error = "";
  render();
  try {
    const { id } = await api("papers/merge", { sources: chosen.map((s) => s.at.versionId), title: title.trim(), body: compose(title.trim(), chosen) });
    history.replaceState(null, "", `?built=${id}`);
    await builtFrom(id, true);
    return;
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
      h("span.c2", s.latest.mine ? "You" : "Another author"),
      h("span.c3", sel),
      h("span", { class: s.latest.mine ? "c4 muted" : "c4" }, credit(s)));
  });
  const q = h("input", { id: "find", type: "search", placeholder: "Find a paper you can open", autocomplete: "off", "aria-label": "Find a paper to add" });
  const form = h("form.field", { role: "search", onsubmit: (e: Event) => { e.preventDefault(); search(q.value); } }, q, h("button", { type: "submit" }, "Find"));
  const results = found.length
    ? h("div.found", ...found.map((r) => h("button", { type: "button", onclick: () => add(r.paperId) }, `+ ${r.title}`, h("span", `${r.published ? "Published" : "Draft"} · V${r.version}`))))
    : null;
  const name = h("input", { id: "title", value: title, placeholder: "Title of the merged draft", "aria-label": "Title of the merged draft", oninput: (e: Event) => { title = (e.target as HTMLInputElement).value; cta.toggleAttribute("disabled", !ready()); } });
  const ready = () => chosen.length >= 2 && !!title.trim() && !busy && !chosen.some(blocked);
  const cta = h("button.rv-cta", { type: "button", disabled: !ready(), onclick: merge }, busy ? "Merging…" : "Merge into a new draft");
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
      h("p", "The merged draft starts as the chosen versions one after another. It starts ", h("b", "Private"), ", owned by you; annotate it and the Agent's rewrites come as revisions you approve."),
      cta),
  );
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
          const share = bodies[i] ? ` · ${Math.round((bodies[i] / total) * 100)}% of the starting text` : "";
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
  for (const id of (param("ids") ?? "").split(",").filter(Boolean)) await add(id);
  render();
}

start();
