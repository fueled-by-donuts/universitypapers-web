// Review pages: calls to papersd (/api on this origin) and small DOM helpers.

export type Json = Record<string, any>;

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Calls papersd. A body makes it a POST unless method says otherwise. */
export async function api(path: string, body?: unknown, method?: string): Promise<Json> {
  const res = await fetch(`/api/${path}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
    cache: "no-store",
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, out.error || `The server answered ${res.status}.`);
  return out;
}

/** A paper version as GET /api/papers/{id} returns it. */
export interface Paper {
  id: string;
  version: number;
  versionId: string;
  title: string;
  level: string;
  written: string;
  origin: string;
  published: boolean;
  visibility: string;
  mine: boolean;
  role: "owner" | "coauthor" | "reader";
  ownerHandle: string;
  body: string;
}

export const paper = (id: string, v?: number) => api(`papers/${id}${v ? `?v=${v}` : ""}`) as Promise<Paper>;

/** Builds an element: h("p.meta", "text") or h("a", { href }, child, …). */
export function h<K extends keyof HTMLElementTagNameMap>(
  spec: K | `${K}.${string}`,
  attrs?: Record<string, any> | Node | string | null | false,
  ...kids: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const [tag, ...cls] = spec.split(".");
  const el = document.createElement(tag) as HTMLElementTagNameMap[K];
  if (cls.length) el.className = cls.join(" ");
  if (attrs instanceof Node || typeof attrs === "string") kids.unshift(attrs);
  else if (attrs)
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v === true ? "" : String(v));
    }
  for (const k of kids) if (k != null && k !== false) el.append(k);
  return el;
}

/** Opens a modal dialog with a title and what fill puts in it. fill gets close, and is called again by redraw. */
export function dialog(title: string, fill: (redraw: () => void, close: () => void) => (Node | string)[]) {
  const body = h("div.in");
  const box = h("dialog.rv-dialog", { "aria-label": title }, body);
  const close = () => box.close();
  const redraw = () => body.replaceChildren(h("div.rv-row.head", h("h2", title), h("button.rv-link", { type: "button", onclick: close }, "Close")), ...fill(redraw, close));
  box.addEventListener("close", () => box.remove());
  box.addEventListener("click", (e) => { if (e.target === box) close(); });
  redraw();
  document.body.append(box);
  box.showModal();
}

export const param = (name: string) => new URLSearchParams(location.search).get(name);

export const base: string = import.meta.env.BASE_URL.replace(/\/?$/, "/");

/** The message for a failed call, with the edge states the designs name. */
export function explain(err: unknown, what = "this paper"): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return "Sign in first: your papers and notes are tied to your passkey.";
    if (err.status === 404) return `Only people who can open ${what} can see it. Ask the author for the link or a team invite.`;
    if (err.status === 503) return "The Agent is unavailable right now. Nothing is lost; try again in a minute.";
    return err.message;
  }
  return (err as Error)?.message || "Something went wrong. Try again.";
}
