// Versions of a paper (R4). A version never changes; each edit or approval adds one on
// top. Versions are read as ?v=1..N; the owner's revisions list says which
// version each approval added.

import { api, paper, h, param, base, explain, type Paper } from "./review-api";
import { words, made, type Annotation, type Change } from "./review-core";

const id = param("id") ?? "";
const approvedId = param("approved");
const root = document.getElementById("review")!;
const MAX = 40; // the newest; older ones are reachable by URL

interface Summary {
  id: string;
  status: "open" | "approved" | "superseded";
  baseVersion: number;
  resultVersion?: number;
  changes: number;
  approvedByHandle?: string;
  created: number;
}

interface Revision {
  id: string;
  paper: string;
  baseVersion: number;
  baseVersionId: string;
  resultVersionId?: string;
  status: string;
  changes: Change[];
}

async function load() {
  let P: Paper;
  try {
    P = await paper(id);
  } catch (err) {
    root.replaceChildren(h("div.rv-solo", h("div.rv-edge.loud", h("p.mono.alert", "Versions"), h("h2", "This paper can't be opened."), h("p", explain(err, "this paper")))));
    return;
  }
  document.title = `Versions of ${P.title} · University Papers`;
  const ns = Array.from({ length: Math.min(P.version, MAX) }, (_, i) => P.version - i);
  const [versions, anns, rev, revs] = await Promise.all([
    Promise.all(ns.map((n) => (n === P.version ? Promise.resolve(P) : paper(id, n).catch(() => null)))),
    api(`papers/${id}/annotations`).then((r) => r.annotations as Annotation[]).catch(() => [] as Annotation[]),
    approvedId ? (api(`revisions/${approvedId}`) as Promise<Revision>).catch(() => null) : Promise.resolve(null),
    P.mine ? api(`papers/${id}/revisions`).then((r) => r.revisions as Summary[]).catch(() => [] as Summary[]) : Promise.resolve([] as Summary[]),
  ]);
  const addedBy = new Map<number, Summary>();
  for (const r of revs) if (r.status === "approved" && r.resultVersion) addedBy.set(r.resultVersion, r);
  const open = revs.find((r) => r.status === "open" && r.baseVersion === P.version);
  const added = rev && rev.status === "approved" && rev.resultVersionId !== rev.baseVersionId ? rev.resultVersionId : "";

  const head = h("div.rv-head",
    h("div.t", h("h1", P.title), h("span.mono", `${P.published ? "Published" : "Draft"} V${P.version} · ${P.visibility}`)),
    h("nav", { "aria-label": "Paper" }, h("a", { href: `${base}account/draft/?id=${id}` }, "← Back to draft")));

  let strip: Node | null = null;
  if (rev && rev.status === "approved") {
    const kept = rev.changes.filter(made).length;
    const sent = rev.changes.filter((c) => c.decision === "request").length;
    const settled = rev.changes.filter((c) => c.suggestion && c.decision !== "request").length;
    const bits = [
      added ? `${kept} change${kept === 1 ? "" : "s"} kept.` : "Every change was dropped or sent back.",
      settled ? `${settled} note${settled === 1 ? "" : "s"} resolved.` : "",
      sent ? `${sent} sent back to the Agent for the next revision.` : "",
    ].filter(Boolean).join(" ");
    strip = h("div.rv-strip", { role: "status" },
      h("p", h("b", added ? `V${rev.baseVersion + 1} added. ` : "No version added. "), bits),
      h("a.rv-cta", { href: `${base}account/revision/?id=${rev.id}` }, added ? `Compare V${rev.baseVersion} ↔ V${rev.baseVersion + 1}` : "See the revision"));
  }

  const openOn = (vid: string) => anns.filter((a) => a.versionId === vid && a.status !== "resolved").length;
  const rows = versions.map((v, i) => {
    const n = ns[i];
    if (!v) return h("li", h("span.n", `V${n}`), h("span.what", h("b", "Can't be read")), h("span.act"));
    const isNew = !!added && v.versionId === added;
    const notes = openOn(v.versionId);
    const meta = [
      v.written,
      v.published ? "Published" : "Draft",
      `${words(v.body).toLocaleString("en")} words`,
      notes ? `${notes} open note${notes === 1 ? "" : "s"}` : "",
    ].filter(Boolean).join(" · ");
    const k = isNew ? rev!.changes.filter(made).length : 0;
    const by = addedBy.get(n);
    const title = isNew ? `Approved revision · ${k} change${k === 1 ? "" : "s"}` : v.title;
    const how = by ? `Added by approving a revision${by.approvedByHandle ? ` (${by.approvedByHandle})` : ""}` : n === 1 ? "First version" : P.mine ? "Added by hand" : "";
    return h("li", { class: isNew ? "new" : null },
      h("span.n", `V${n}`),
      h("span.what", h("b", title), h("span.mono", [meta, how].filter(Boolean).join(" · "))),
      h("span.act",
        by && h("a.rv-link", { href: `${base}account/revision/?id=${by.id}` }, "Revision"),
        h("a.rv-link", { href: `${base}account/draft/?id=${id}${n === P.version ? "" : `&v=${n}`}` }, "Open")));
  });
  if (P.version > MAX) rows.push(h("li", h("span.n", "…"), h("span.what", h("span.mono", `${P.version - MAX} older versions`)), h("span.act")));

  if (!strip && open) {
    strip = h("div.rv-strip", { role: "status" },
      h("p", h("b", "A revision is open. "), `${open.changes} change${open.changes === 1 ? "" : "s"} on V${open.baseVersion}, waiting for your decisions.`),
      h("a.rv-cta", { href: `${base}account/revision/?id=${open.id}` }, "Continue the open revision →"));
  }
  root.replaceChildren(head, strip ?? "",
    h("div.rv-split",
      h("div.side", h("span.mono", P.title), h("h2.big", "Versions"),
        h("p", P.mine
          ? "A version never changes. Each edit or approval adds one on top. It stays a draft until you publish it; publishing is for good."
          : "A version never changes. Each edit or approval by the author adds one on top.")),
      h("ol.rv-line", ...rows)));
}

if (!id) root.replaceChildren(h("div.rv-solo", h("p.rv-hint", "Open a paper's versions from the paper.")));
else load();
