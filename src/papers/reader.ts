import {
  paper,
  citing,
  byIds,
  byline,
  cite,
  typeName,
  type Paper,
} from "./openalex";
import { fullText, type Article } from "./jats";
import { Graph } from "./graph";
import { readAloud } from "./readaloud";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...children);
  return e;
}
function out(href: string, label: string, cls = "") {
  const a = el("a", cls, label);
  a.href = href;
  a.rel = "noopener";
  return a;
}

/** Marks the section being read, and opens a citation's reference in place. */
export function follow() {
  const links = new Map(
    [...document.querySelectorAll<HTMLAnchorElement>(".toc a")].map((a) => [
      decodeURIComponent(a.hash.slice(1)),
      a,
    ])
  );
  const heads = [...links.keys()]
    .map((id) => document.getElementById(id))
    .filter((x): x is HTMLElement => !!x);
  let queued = false;
  const mark = () => {
    queued = false;
    let now = heads[0];
    for (const h of heads)
      if (h.getBoundingClientRect().top < innerHeight * 0.3) now = h;
    for (const [id, a] of links)
      id === now?.id
        ? a.setAttribute("aria-current", "true")
        : a.removeAttribute("aria-current");
  };
  addEventListener(
    "scroll",
    () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(mark);
      }
    },
    { passive: true }
  );
  mark();

  const card = el("div", "ref-card");
  card.popover = "auto";
  document.body.append(card);
  document.querySelector(".sheet")!.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>("a[href^='#']");
    const ref =
      a && document.getElementById(decodeURIComponent(a.hash.slice(1)));
    if (!a || !ref || !ref.closest(".references, .notes")) return;
    e.preventDefault();
    const jump = el(
      "a",
      "jump",
      ref.closest(".notes") ? "Show in notes" : "Show in references"
    );
    jump.href = a.hash;
    jump.addEventListener("click", () => card.hidePopover());
    const copy = el("div", "");
    copy.append(...[...ref.childNodes].map((n) => n.cloneNode(true)));
    card.replaceChildren(copy, jump);
    card.showPopover();
    const r = a.getBoundingClientRect(),
      c = card.getBoundingClientRect();
    card.style.left =
      Math.max(12, Math.min(innerWidth - c.width - 12, r.left - 20)) + "px";
    card.style.top =
      (r.bottom + c.height + 12 > innerHeight
        ? Math.max(12, r.top - c.height - 8)
        : r.bottom + 8) + "px";
  });
}

function front(p: Paper): HTMLElement {
  const head = el("header", "front");
  if (p.retracted)
    head.append(
      el(
        "p",
        "retracted",
        "This paper was retracted. Its findings should not be relied on."
      )
    );
  const h1 = el("h1", "", p.title);
  h1.dir = "auto";
  head.append(h1);
  const places = [...new Set(p.authors.flatMap((a) => a.places))];
  if (p.authors.length) {
    head.append(el("p", "authors", byline(p, 12)));
    if (places.length)
      head.append(
        el(
          "p",
          "places",
          places.slice(0, 4).join("; ") +
            (places.length > 4
              ? ` and ${places.length - 4} more institutions`
              : "")
        )
      );
  }
  const where = [
    p.venue,
    p.volume && `volume ${p.volume}`,
    p.year,
    typeName(p.type).toLowerCase(),
  ]
    .filter(Boolean)
    .join(", ");
  head.append(
    el(
      "p",
      "source",
      where +
        (p.cited
          ? `. Cited ${p.cited.toLocaleString("en")} ${p.cited === 1 ? "time" : "times"}.`
          : "")
    )
  );
  return head;
}

function actions(p: Paper, readable: boolean): HTMLElement {
  const row = el("div", "actions");
  const page = p.doi ? "https://doi.org/" + p.doi : "";
  if (!readable && p.openUrl)
    row.append(out(p.openUrl, "Read it free at the source", "primary"));
  if (page && (readable || page !== p.openUrl))
    row.append(
      out(page, "Publisher's page", readable || p.openUrl ? "" : "primary")
    );
  const copy = el("button", "", "Copy citation");
  copy.type = "button";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(cite(p));
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Couldn't copy";
    }
    setTimeout(() => {
      copy.textContent = "Copy citation";
    }, 1800);
  });
  row.append(copy);
  return row;
}

/**
 * Pointing at a link to another paper for a moment fetches that paper and its most-cited citers
 * into the session cache, so the hop opens from cache. References wait for the paper's record,
 * so they are left to the page itself; that keeps a hover to two requests.
 */
function prefetch() {
  if ((navigator as any).connection?.saveData) return;
  const done = new Set<string>();
  let timer = 0;
  const target = (e: Event) =>
    (e.target as Element | null)?.closest?.<Element>(
      'a[href*="papers/read/?id=W"]'
    );
  const start = (e: Event) => {
    const a = target(e);
    if (!a) return;
    const id = new URL(a.getAttribute("href")!, location.href).searchParams.get("id")!;
    if (done.has(id) || id === new URLSearchParams(location.search).get("id"))
      return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      done.add(id);
      paper(id).catch(() => {});
      citing(id).catch(() => {});
    }, 90);
  };
  const stop = (e: Event) => {
    if (target(e)) clearTimeout(timer);
  };
  document.addEventListener("pointerover", start);
  // Keyboard focus only: a click focuses the link too, and that hop is already under way.
  document.addEventListener("focusin", (e) => {
    if ((e.target as Element).matches?.(":focus-visible")) start(e);
  });
  document.addEventListener("pointerout", stop);
  // A click inside the delay is a navigation already; a prefetch then would only double the request.
  document.addEventListener("pointerdown", () => clearTimeout(timer));
}

/** Surname of the first author, for ordering a reference list the way a bibliography is. */
const surname = (p: Paper) =>
  (p.authors[0]?.name.split(" ").pop() ?? "").toLowerCase();

function shelf(
  title: string,
  papers: Paper[],
  note = "",
  id = ""
): HTMLElement | null {
  if (!papers.length) return null;
  const list = el("ul", "shelf");
  for (const p of papers) {
    const a = el("a", "", p.title);
    a.href = BASE + "papers/read/?id=" + p.id;
    list.append(
      el(
        "li",
        "",
        a,
        el("span", "", [byline(p, 2), p.year].filter(Boolean).join(", "))
      )
    );
  }
  const sec = el(
    "section",
    "more",
    el("h2", "", title),
    ...(note ? [el("p", "shelf-note", note)] : []),
    list
  );
  if (id) sec.id = id;
  return sec;
}

/** Points each JATS reference that OpenAlex also knows at its reader page by OpenAlex ID instead of DOI. */
function linkReferences(list: HTMLElement, refs: Paper[]) {
  const byDoi = new Map(
    refs.filter((r) => r.doi).map((r) => [r.doi.toLowerCase(), r.id])
  );
  for (const a of list.querySelectorAll<HTMLAnchorElement>("a.ref-open")) {
    const doi = new URL(a.href).searchParams.get("id")?.replace(/^doi:/, "");
    const w = doi && byDoi.get(doi.toLowerCase());
    if (w) a.href = BASE + "papers/read/?id=" + w;
  }
}

const BASE = import.meta.env.BASE_URL;

export async function open() {
  const sheet = document.querySelector<HTMLElement>(".sheet")!;
  const toc = document.querySelector<HTMLElement>(".toc")!;
  const id = new URLSearchParams(location.search).get("id") ?? "";
  const fail = (title: string, body: string, link?: HTMLElement) => {
    sheet.replaceChildren(
      el("header", "front", el("h1", "", title)),
      el("div", "text", el("p", "", body), ...(link ? [el("p", "", link)] : []))
    );
    sheet.setAttribute("aria-busy", "false");
  };
  const doi = id.match(/^doi:(10\.\d{4,}\/.+)$/i)?.[1];
  if (!/^W\d+$/i.test(id) && !doi)
    return fail(
      "No paper here",
      "This link doesn't name a paper.",
      out(BASE + "papers/", "Search for one")
    );

  prefetch();
  // The neighbours start with the paper, not after it: citing papers need only the ID,
  // the reference list only the paper's record, and neither waits on the full text.
  const pending = paper(id);
  const known = /^W\d+$/i.test(id) ? id.toUpperCase() : "";
  const later = (known ? Promise.resolve(known) : pending.then((p) => p.id)).then(
    (w) => citing(w)
  );
  const earlier = pending.then((p) => byIds(p.references));
  const graph = new Graph();
  later.then(
    (r) => graph.side("cited", r.papers, r.total),
    () => graph.side("cited", null)
  );
  earlier.then(
    async (r) =>
      graph.side("cites", byCitations(r), (await pending).references.length),
    () => graph.side("cites", null)
  );

  let p: Paper;
  try {
    p = await pending;
  } catch {
    return fail(
      "This paper didn't open",
      "It may not be in the index, or the service may be busy.",
      doi
        ? out("https://doi.org/" + doi, "Try the publisher's page")
        : out(BASE + "papers/", "Search for another")
    );
  }
  document.title = `${p.title} · Papers`;
  graph.centre(p);

  let full: Article | null = null;
  if (p.pmcid) {
    const early = el("div", "text");
    if (p.abstract)
      early.append(el("div", "abstract", el("p", "", p.abstract)));
    sheet.replaceChildren(
      front(p),
      actions(p, true),
      early,
      graph.el,
      el("p", "loading", "Typesetting the full text…")
    );
    full = await fullText(p.pmcid);
  }

  // The graph goes straight after the abstract, so it is seen before the full text, not after it.
  const top = el("div", "text");
  if (full?.abstract || p.abstract)
    top.append(
      el("div", "abstract", full?.abstract ?? el("p", "", p.abstract))
    );
  const text = el("div", "text");
  if (full) {
    text.append(full.body);
    if (full.references) {
      const h = el("h2", "", "References");
      h.id = "references";
      text.append(h, full.references);
      full.toc.push({ id: h.id, text: "References" });
    }
    if (full.license) text.append(el("p", "license", full.license));
  } else {
    top.append(
      el(
        "p",
        "only",
        p.openUrl
          ? "The full text of this paper can't be shown here, but it is free at the source above."
          : p.abstract
            ? "Only the abstract is open. The full paper is on the publisher's page."
            : "No abstract or open copy is listed for this paper. The publisher's page may have more."
      )
    );
  }
  sheet.replaceChildren(front(p), actions(p, !!full), top, graph.el, ...(full ? [text] : []));
  sheet.setAttribute("aria-busy", "false");

  if (full && full.toc.length > 1) {
    full.toc.unshift({ id: graph.el.id, text: "Connections" });
    toc.querySelector("ol")!.replaceChildren(
      ...full.toc.map((t) => {
        const a = el("a", "", t.text);
        a.href = "#" + t.id;
        return el("li", "", a);
      })
    );
    toc.hidden = false;
  }
  follow();
  readAloud();
  if (location.hash)
    document
      .getElementById(decodeURIComponent(location.hash.slice(1)))
      ?.scrollIntoView();

  const [refs, cites] = await Promise.allSettled([earlier, later]);
  const listed = refs.status === "fulfilled" ? refs.value : [];
  if (full?.references) linkReferences(full.references, listed);
  else {
    // byIds fetches the first 200; of those, OpenAlex may not return every ID.
    const unfetched = Math.max(0, p.references.length - 200);
    const missing = p.references.length - unfetched - listed.length;
    const s = shelf(
      "References",
      [...listed].sort(
        (a, b) =>
          surname(a).localeCompare(surname(b)) || (a.year ?? 0) - (b.year ?? 0)
      ),
      [
        missing > 0 &&
          `${missing.toLocaleString("en")} more ${missing === 1 ? "reference isn't" : "references aren't"} listed in the index.`,
        unfetched > 0 &&
          `The last ${unfetched.toLocaleString("en")} aren't shown here.`,
      ]
        .filter(Boolean)
        .join(" "),
      "references"
    );
    if (s) sheet.append(s);
  }
  if (cites.status === "fulfilled") {
    const { papers, total } = cites.value;
    const s = shelf(
      "Cited by",
      papers,
      total > papers.length
        ? `The ${papers.length} most cited of ${total.toLocaleString("en")}.`
        : ""
    );
    if (s) sheet.append(s);
  }
}

const byCitations = (ps: Paper[]) => [...ps].sort((a, b) => b.cited - a.cited);
