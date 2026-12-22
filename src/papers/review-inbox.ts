// Inbox (M3): notes on your papers, how your own notes ended, and co-author
// offers. An offer is answered here; the rest links to where it happened.

import { api, h, base, explain } from "./review-api";
import { groups, when, type InboxItem } from "./review-core";

interface Offer {
  paper: string;
  user: string;
  status: "offered" | "accepted" | "declined";
  created: number;
  ownerHandle: string;
  paperTitle: string;
  sourceTitle: string;
  sourceVersion: number;
}

const root = document.getElementById("review")!;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

async function load() {
  let offers: Offer[];
  let items: InboxItem[];
  try {
    [offers, items] = await Promise.all([api("coauthor-offers").then((r) => r.offers), api("inbox").then((r) => r.items)]);
  } catch (err) {
    root.replaceChildren(h("div.rv-solo", h("div.rv-edge.loud", h("p.mono", "Inbox"), h("h2", "Your inbox can't be opened."), h("p", explain(err)), h("p", h("a.rv-link", { href: `${base}account/` }, "Sign in")))));
    return;
  }
  const open = offers.filter((o) => o.status === "offered");
  const settled = offers.filter((o) => o.status !== "offered");
  const fresh = items.filter((i) => !i.seen).length + open.length;
  const list = groups(items);
  root.replaceChildren(
    h("div.rv-head", h("div.t", h("h1", "Inbox"), h("span.mono", fresh ? `${fresh} new` : "Nothing new")),
      h("nav", h("a", { href: `${base}account/` }, "Your papers"))),
    h("div.rv-inbox",
      ...open.map(offer),
      list.length ? h("ol.rv-news", ...list.map(news)) : "",
      ...settled.map(offer),
      !offers.length && !list.length
        ? h("div.rv-edge", h("h2", "Nothing here."), h("p", "Notes on your papers, answers to your own notes and co-author offers show up here."))
        : ""));
  if (items.some((i) => !i.seen)) api("inbox/seen", { through: items[0].created }).catch(() => {});
}

function news(g: InboxItem[]) {
  const i = g[0];
  const title = h("b", i.title || "a paper you can no longer open");
  const says: Record<InboxItem["kind"], (Node | string)[]> = {
    note: [h("b", i.actorHandle), ` left ${g.length === 1 ? "a note" : `${g.length} notes`} on `, title],
    made: [h("b", i.actorHandle), " made the change you asked for in ", title, i.version ? ` · V${i.version}` : ""],
    dropped: [h("b", i.actorHandle), " read your note on ", title, " and kept the text as it was"],
    gone: ["The passage you noted is no longer in ", title, i.version ? ` · V${i.version}` : ""],
    accepted: [h("b", i.actorHandle), " accepted co-authorship of ", title],
    declined: [h("b", i.actorHandle), " declined co-authorship of ", title, ". They stay cited."],
  };
  const inner = [
    h("p.says", ...says[i.kind]),
    ...g.slice(0, 3).filter((x) => x.note).map((x) => h("p.note", `“${clip(x.note!, 160)}”`)),
    g.length > 3 && h("p.note", `and ${g.length - 3} more`),
    h("p.mono", when(i.created)),
  ];
  const fresh = g.some((x) => !x.seen);
  return h("li", { class: fresh ? "new" : null },
    i.title ? h("a", { href: `${base}account/draft/?id=${i.paper}${i.annotation && g.length === 1 ? `&note=${i.annotation}` : ""}` }, ...inner) : h("div", ...inner));
}

function offer(o: Offer) {
  const top = h("div.top",
    h("p.mono", `Co-author offer · ${when(o.created)}`),
    h("h3", "A paper of yours is part of a new one."),
    h("p", h("b", o.ownerHandle || "Someone"), " merged ", h("b", `${o.sourceTitle} (V${o.sourceVersion})`), " into ", h("b", o.paperTitle), "."));
  if (o.status !== "offered") {
    return h("section.rv-offer", top, h("div.low", h("p", h("b", o.status === "accepted" ? "You accepted this offer." : "You declined this offer."),
      o.status === "accepted" ? "" : " Your own paper is untouched."),
      o.status === "accepted" && h("div.rv-row", h("a.rv-link", { href: `${base}account/draft/?id=${o.paper}` }, "Read the merged draft"))));
  }
  const err = h("p.rv-err", { role: "alert" });
  const answer = async (a: "accept" | "decline", btn: HTMLButtonElement) => {
    btn.disabled = true;
    try {
      await api(`coauthor-offers/${o.paper}/${o.user}/${a}`, {});
      await load();
    } catch (e) {
      err.textContent = explain(e);
      btn.disabled = false;
    }
  };
  const accept = h("button.rv-cta", { type: "button" }, "Accept co-authorship");
  const decline = h("button.rv-btn", { type: "button" }, "Decline");
  accept.addEventListener("click", () => answer("accept", accept));
  decline.addEventListener("click", () => answer("decline", decline));
  return h("section.rv-offer", top,
    h("div.low",
      h("p.mono", "If you accept"),
      h("p", "Your name goes on the paper as co-author and you can read its drafts from then on. Only its owner approves changes and publishes."),
      h("p.mono", "If you decline"),
      h("p", "Your paper stays cited and you're acknowledged. It is untouched either way."),
      h("div.rv-row", accept, decline),
      err));
}

load();
