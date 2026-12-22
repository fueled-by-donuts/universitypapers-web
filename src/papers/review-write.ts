// Writing a paper: a new one, or an edit of one of yours (?id=). Saving a new
// paper makes a private draft. Saving an edit adds a version on top; the ones
// before it stay as they are. If a newer version was saved in the meantime,
// nothing is overwritten and the text stays on the page.

import { api, paper, h, param, base, explain, ApiError, type Json, type Paper } from "./review-api";
import { closedBy, sameText, today, words, type Annotation } from "./review-core";

const id = param("id") ?? "";
const root = document.getElementById("review")!;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const LEVELS = [["", "No level"], ["high-school", "High school"], ["college", "College"], ["university", "University"], ["phd", "PhD"]];

let P: Paper | null = null; // the version being edited; null for a new paper
let notes: Annotation[] = []; // open notes on it
let revision = false; // an open revision waits on it
let saving = false;
let stale = false; // a newer version exists, and the person hasn't said what to do about it
let writing = false; // the form is up and its text isn't saved

const title = h("input", { id: "title", autocomplete: "off", maxlength: 300, oninput: refresh });
const level = h("select", { id: "level", onchange: refresh }, ...LEVELS.map(([v, t]) => h("option", { value: v }, t)));
const body = h("textarea", { id: "body", spellcheck: "true", oninput: refresh });
const line = h("div.says");
const alert = h("div.says", { role: "alert" });
const button = h("button.rv-cta", { type: "submit" });

const dirty = () => P
  ? title.value.trim() !== P.title || level.value !== P.level || !sameText(body.value, P.body)
  : !!(title.value.trim() || body.value.trim());

/** What saving does, said before it is done. */
function refresh() {
  const changed = dirty();
  const said: (Node | string)[] = [];
  if (!P) said.push("Saved as a draft only you can open. You choose who else reads it afterwards.");
  else if (!changed) said.push(`This is V${P.version}. Nothing changed yet.`);
  else {
    const reach = { private: "only you can open", link: "anyone with the link can read", team: "your team can read", public: "anyone can read" }[P.visibility];
    said.push(h("b", `Saving adds V${P.version + 1}`), P.published
      ? `, a draft ${reach}. V${P.version} stays published as it is.`
      : `, which ${reach}. V${P.version} stays as it is.`);
    const gone = closedBy(P.body, notes, body.value).length;
    if (gone) said.push(` ${plural(gone, "open note")} ${gone === 1 ? "is" : "are"} on text you changed: saving closes ${gone === 1 ? "it" : "them"} and tells whoever wrote ${gone === 1 ? "it" : "them"}.`);
    if (revision) said.push(" The open revision was written for the old text: saving drops it, with your decisions on it.");
  }
  line.replaceChildren(stale ? "" : h("p", ...said), h("p.mono", `${words(body.value).toLocaleString("en")} words`));
  button.textContent = saving ? "Saving…" : P ? `Save V${P.version + 1}` : "Save draft";
  button.disabled = saving || stale || !changed || !title.value.trim() || !body.value.trim();
}

function render() {
  const back = P ? `${base}account/draft/?id=${P.id}` : `${base}account/`;
  root.replaceChildren(
    h("div.rv-head",
      h("div.t", h("h1", P ? P.title : "New paper"), h("span.mono", P ? `Editing V${P.version}` : "Private until you share it")),
      h("nav", { "aria-label": "Paper" }, h("a", { href: back }, P ? "← Back to the paper" : "← Your papers"))),
    h("form.rv-write", { onsubmit: (e: Event) => { e.preventDefault(); save(); } },
      h("div.rv-sheet",
        h("label.mono", { for: "title" }, "Title"), title,
        h("label.mono", { for: "level" }, "Level"), level,
        h("label.mono", { for: "body" }, "Text, in Markdown"), body),
      h("div.rv-bar", h("div.what", line, alert), button)));
  refresh();
}

async function save() {
  if (button.disabled) return;
  saving = true;
  alert.replaceChildren();
  refresh();
  const text = { title: title.value, level: level.value, date: today(), body: body.value };
  try {
    const r = P ? await api(`papers/${P.id}/versions`, { base: P.version, ...text }) : await api("papers", text);
    writing = false;
    location.assign(`${base}account/draft/?id=${r.id}`);
    return;
  } catch (err) {
    await refused(err);
  }
  saving = false;
  refresh();
}

/** Says why nothing was saved. The text stays in the page whatever happens. */
async function refused(err: unknown) {
  const status = err instanceof ApiError ? err.status : 0;
  if (status === 401) {
    alert.replaceChildren(h("p.rv-err", "You're signed out, so nothing was saved. Your text is still here. ",
      h("a.rv-link", { href: `${base}account/`, target: "_blank" }, "Sign in in another tab"), ", then save again."));
  } else if (status === 409 && P) {
    const newer = await paper(P.id).catch(() => null);
    stale = !!newer;
    alert.replaceChildren(
      h("p.rv-err", newer
        ? `V${newer.version} was saved after you started from V${P.version}. Nothing was overwritten, and your text is still here.`
        : "A newer version was saved after you started. Nothing was overwritten, and your text is still here."),
      newer ? h("div.rv-row",
        h("a.rv-link", { href: `${base}account/draft/?id=${newer.id}`, target: "_blank" }, `Read V${newer.version}`),
        h("button.rv-link", { type: "button", onclick: () => onTop(newer) }, `Keep mine, to save as V${newer.version + 1}`)) : "");
  } else if (status === 0 || status === 503) {
    // The answer was lost, not necessarily the save. An edit can be sent
    // again: papersd adds nothing when the latest version already says it.
    alert.replaceChildren(h("p.rv-err", P
      ? "The server didn't answer. Your text is still here; save again in a minute."
      : "The server didn't answer, so this may or may not be saved. Your text is still here. Look in Your papers before you save again."),
      P ? "" : h("a.rv-link", { href: `${base}account/`, target: "_blank" }, "Your papers"));
  } else alert.replaceChildren(h("p.rv-err", explain(err)));
}

/** The person has seen there is a newer version and goes on from it. */
async function onTop(newer: Paper) {
  P = newer;
  stale = false;
  notes = [];
  await waiting().catch(() => {}); // saving still works; only the forecast is missing
  alert.replaceChildren();
  render();
}

/** What hangs on the version being edited, to say what saving does to it. */
async function waiting() {
  const [a, r] = await Promise.all([
    api(`papers/${P!.id}/annotations`).then((x) => x.annotations as Annotation[]),
    api(`papers/${P!.id}/revisions`).then((x) => x.revisions as Json[]),
  ]);
  notes = a.filter((x) => x.versionId === P!.versionId && x.status !== "resolved");
  revision = r.some((x) => x.status === "open");
}

function edge(label: string, head: string, text: string, href = `${base}account/`, link = "Your papers") {
  root.replaceChildren(h("div.rv-solo", h("div.rv-edge.loud", h("p.mono.alert", label), h("h2", head), h("p", text), h("p", h("a.rv-link", { href }, link)))));
}

async function load() {
  try {
    if (!(await api("me")).signedIn) return edge("Signed out", "Sign in to write.", "A paper belongs to the account that writes it.", undefined, "Sign in");
    if (id) {
      P = await paper(id);
      if (!P.mine) return edge("Not yours", "Only its author edits this paper.", "You can leave notes on it. The author decides what changes.", `${base}account/draft/?id=${id}`, "Open the paper");
      await waiting();
      title.value = P.title;
      level.value = P.level;
      body.value = P.body;
      document.title = `Editing ${P.title} · University Papers`;
    } else document.title = "New paper · University Papers";
  } catch (err) {
    return edge("Can't open", "This paper can't be edited right now.", explain(err));
  }
  render();
  writing = true;
  if (!P) title.focus();
}

addEventListener("beforeunload", (e) => { if (writing && dirty()) e.preventDefault(); });
load();
