// Inbox (M3): co-author offers made to you when someone merged a draft of
// yours. Accept or decline; your own draft is untouched either way.
// Accepting lets you open the merged paper's drafts; its owner still approves
// changes and publishes.

import { api, paper, h, base, explain } from "./review-api";

interface Offer {
  paper: string;
  user: string;
  sourceVersionId: string;
  status: "offered" | "accepted" | "declined";
  created: number;
  decided?: number;
  handle: string;
  ownerHandle: string;
  paperTitle: string;
  sourceTitle: string;
  sourceVersion: number;
}

const root = document.getElementById("review")!;

async function load() {
  let offers: Offer[];
  try {
    offers = (await api("coauthor-offers")).offers;
  } catch (err) {
    root.replaceChildren(h("div.rv-solo", h("div.rv-edge.loud", h("p.mono", "Inbox"), h("h2", "Sign in to see your inbox."), h("p", explain(err)), h("p", h("a.rv-link", { href: `${base}account/` }, "Sign in")))));
    return;
  }
  // Whether the merged draft opens for this person: once they accept, it does.
  const opens = await Promise.all(offers.map((o) => paper(o.paper).then(() => true, () => false)));
  const head = h("div.rv-head", h("div.t", h("h1", "Inbox"), h("span.mono", `${offers.filter((o) => o.status === "offered").length} open`)),
    h("nav", h("a", { href: `${base}account/` }, "Your papers"), h("a", { href: `${base}account/merge/` }, "Merge drafts")));
  const list = offers.length
    ? offers.map((o, i) => card(o, opens[i]))
    : [h("div.rv-edge", h("p.mono", "Inbox"), h("h2", "Nothing here."), h("p", "When someone merges a draft of yours into a new paper, the offer to co-author it shows up here."))];
  root.replaceChildren(head, h("div.rv-split", h("div", { style: "display:flex;flex-direction:column;gap:24px;flex:1" }, ...list)));
}

function card(o: Offer, canOpen: boolean) {
  const named = o.paperTitle ? h("b", o.paperTitle) : "a new paper";
  const top = h("div.top",
    h("p.mono", `Co-author offer · ${new Date(o.created).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`),
    h("h3", "A draft of yours is part of a new paper."),
    h("p", h("b", o.ownerHandle || "Someone"), " merged ", o.sourceTitle ? h("b", `${o.sourceTitle} (V${o.sourceVersion})`) : "a version of your draft", " into ", named, "."));
  if (o.status !== "offered") {
    return h("section.rv-offer", top, h("div.low", h("p", h("b", o.status === "accepted" ? "You accepted this offer." : "You declined this offer."),
      o.status === "accepted" ? "" : " Your own draft is untouched."),
      o.status === "accepted" && canOpen && h("div.rv-row", h("a.rv-link", { href: `${base}account/draft/?id=${o.paper}` }, "Read the merged draft"))));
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
      h("p", "Your name goes on the paper as co-author and you can read its drafts. Only its owner approves changes and publishes."),
      h("p.mono", "If you decline"),
      h("p", "Your draft stays cited and you're acknowledged. Your own draft is untouched either way."),
      h("div.rv-row", accept, decline, canOpen ? h("a.rv-link", { href: `${base}account/draft/?id=${o.paper}` }, "Read the merged draft") : h("span.rv-hint", "You can't open the merged draft yet.")),
      err));
}

load();
