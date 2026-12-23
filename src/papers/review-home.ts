// Your papers: the ones you own, co-author or were let into, with what waits
// on each, and the merges the Agent is writing for you.

import { api, h, base, ApiError } from "./review-api";
import { when } from "./review-core";

export interface Summary {
  id: string;
  title: string;
  level?: string;
  version: number;
  publishedVersion?: number;
  visibility: string;
  role: "owner" | "coauthor" | "reader";
  ownerHandle: string;
  openNotes: number;
  openRevision?: string;
  updated: number;
}

interface Merge {
  id: string;
  title: string;
  status: "writing" | "ready";
  problem?: string;
}

const FEW = 20;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Where a paper stands: "Published V2 · draft V3 · shared by link". */
export function standing(p: Summary): string {
  const bits = [];
  if (p.publishedVersion) bits.push(`Published V${p.publishedVersion}`);
  if (p.version !== p.publishedVersion) bits.push(`Draft V${p.version}`);
  if (p.role === "owner") {
    if (p.visibility === "link") bits.push("shared by link");
    else if (p.visibility === "team") bits.push("shared with your team");
    else if (!p.publishedVersion) bits.push("private");
  } else bits.push(p.role === "coauthor" ? `co-author, with ${p.ownerHandle}` : `by ${p.ownerHandle}`);
  return bits.join(" · ");
}

function row(p: Summary) {
  const draft = `${base}account/draft/?id=${p.id}`;
  const todo = p.openRevision
    ? h("a.todo", { href: `${base}account/revision/?id=${p.openRevision}` }, "Revision to approve")
    : p.openNotes
      ? h("a.todo", { href: draft }, p.role === "owner" ? plural(p.openNotes, "open note") : `${plural(p.openNotes, "note")} of yours open`)
      : null;
  return h("li",
    h("a.title", { href: draft }, p.title),
    h("p.meta", `${standing(p)} · ${when(p.updated)}`),
    todo);
}

/** Fills root with the lists. Returns how many papers are the viewer's own, and how many things are listed. */
export async function home(root: HTMLElement): Promise<{ own: number; all: number }> {
  const [papers, merges] = await Promise.all([
    api("papers").then((r) => r.papers as Summary[]),
    api("merges").then((r) => r.merges as Merge[]).catch(() => [] as Merge[]),
  ]);
  const kids: Node[] = [];
  if (merges.length) {
    kids.push(h("h2", "Merges"), h("ol.papers", ...merges.map((m) =>
      h("li", h("a.title", { href: `${base}account/merge/?proposal=${m.id}` }, m.title),
        h("p.meta", m.status === "ready" ? "The Agent wrote it. Not saved until you approve." : m.problem || "The Agent is writing it."),
        m.status === "ready" && h("a.todo", { href: `${base}account/merge/?proposal=${m.id}` }, "Text to approve")))));
  }
  const section = (title: string, list: Summary[], none?: string) => {
    if (!list.length && !none) return;
    kids.push(h("h2", list.length ? `${title} (${list.length})` : title));
    if (!list.length) return void kids.push(h("p.meta", none!));
    // What waits on you first; the server already sorts by latest activity.
    const sorted = [...list].sort((a, b) => Number(!!(b.openRevision || b.openNotes)) - Number(!!(a.openRevision || a.openNotes)));
    const ol = h("ol.papers", ...sorted.slice(0, FEW).map(row));
    kids.push(ol);
    if (sorted.length > FEW) {
      const more = h("button", { type: "button", onclick: () => { ol.append(...sorted.slice(FEW).map(row)); more.remove(); } }, `Show all ${sorted.length}`);
      kids.push(more);
    }
  };
  section("Yours", papers.filter((p) => p.role === "owner"), "Nothing yet. Start with New paper.");
  section("Shared with you", papers.filter((p) => p.role !== "owner"));
  root.replaceChildren(...kids);
  return { own: papers.filter((p) => p.role === "owner").length, all: papers.length + merges.length };
}

/** Downloads every version of the viewer's own papers, as Markdown files in a zip. */
export async function exportPapers() {
  const res = await fetch("/api/export", { credentials: "same-origin", cache: "no-store" });
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).error || `The server answered ${res.status}.`);
  const url = URL.createObjectURL(await res.blob());
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "university-papers.zip";
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
