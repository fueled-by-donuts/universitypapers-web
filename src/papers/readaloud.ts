/**
 * Read aloud: the browser's own speech, one sentence at a time. The sentence being read is highlighted, and the word too
 * when the voice reports word boundaries (many remote voices don't). The page scrolls to keep it in view, unless the reader
 * scrolls away; it follows again once the sentence is back on screen. Text is never rewrapped: highlights are Ranges.
 */
import { sentences, locate, wordEnd } from "./sentences";

type Line = { block: HTMLElement; nodes: Text[]; start: number; end: number; text: string };

const BLOCKS = ".front h1, .text :is(p, li, h2, h3, h4, h5, h6, dt, dd, blockquote)";
// Not read: reference lists, notes, figures, tables, code, the licence, citation marks.
const SKIP = ".references, .notes, figure, table, pre, .license, .loading, nav, .graph, #connections";
const MUTE = "sup, a.cite, a.cross, script, style, [aria-hidden='true'], .katex-mathml";
const RATES = [1, 1.25, 1.5, 2, 0.75];

function read(sheet: HTMLElement, lang: string): Line[] {
  const lines: Line[] = [];
  for (const block of sheet.querySelectorAll<HTMLElement>(BLOCKS)) {
    if (block.closest(SKIP)) continue;
    const nodes: Text[] = [];
    const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        const p = n.parentElement!;
        // A nested block (a list inside a list item) is read as its own block.
        return p.closest(MUTE) || p.closest(BLOCKS) !== block
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT;
      },
    });
    while (walk.nextNode()) nodes.push(walk.currentNode as Text);
    const joined = nodes.map((n) => n.data).join("");
    for (const s of sentences(joined, lang))
      lines.push({ block, nodes, start: s.start, end: s.end, text: s.text.replace(/\s+/g, " ") });
  }
  return lines;
}

function range(line: Line, from: number, to: number): Range {
  const lengths = line.nodes.map((n) => n.data.length);
  const [a, ao] = locate(lengths, line.start + from);
  const [b, bo] = locate(lengths, line.start + to, true);
  const r = document.createRange();
  r.setStart(line.nodes[a], ao);
  r.setEnd(line.nodes[b], bo);
  return r;
}

const highlights = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";

export function readAloud() {
  const sheet = document.querySelector<HTMLElement>(".sheet");
  const head = sheet?.querySelector(".front");
  if (!sheet || !head || !("speechSynthesis" in window) || sheet.querySelector(".listen")) return;
  const synth = speechSynthesis;
  synth.cancel(); // Chrome can carry speech over a reload.
  const lang = document.documentElement.lang || "en";

  const box = document.createElement("div");
  box.className = "listen";
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Read aloud");
  const play = button("Listen", "Read this paper aloud");
  const rate = button("1×", "Reading speed");
  const stop = button("Stop", "Stop reading");
  rate.hidden = stop.hidden = true;
  const note = document.createElement("span");
  note.className = "listen-note";
  note.setAttribute("role", "status");
  box.append(play, rate, stop, note);
  head.after(box);

  let lines: Line[] = [];
  let at = -1;
  let state: "idle" | "playing" | "paused" = "idle";
  let turn = 0; // Each speak() bumps it; events from a cancelled utterance carry an old turn and are ignored.
  let speed = 0;
  let following = true;
  let utter: SpeechSynthesisUtterance | null = null; // Held so Chrome doesn't collect it and drop onend.
  let lit: HTMLElement | null = null;

  const voice = () => {
    const all = synth.getVoices();
    const base = lang.split("-")[0];
    const mine = all.filter((v) => v.lang.toLowerCase().startsWith(base));
    return mine.find((v) => v.default) ?? mine.find((v) => v.localService) ?? mine[0] ?? null;
  };

  function show() {
    play.textContent = state === "playing" ? "Pause" : state === "paused" ? "Resume" : "Listen";
    play.setAttribute("aria-label", state === "playing" ? "Pause reading" : state === "paused" ? "Resume reading" : "Read this paper aloud");
    rate.hidden = stop.hidden = state === "idle";
    box.classList.toggle("on", state !== "idle");
    box.dataset.state = state;
  }

  function mark(line: Line | null, word?: [number, number]) {
    if (highlights) {
      if (line) CSS.highlights.set("listen-line", new Highlight(range(line, 0, line.end - line.start)));
      else CSS.highlights.delete("listen-line");
      if (line && word) CSS.highlights.set("listen-word", new Highlight(range(line, word[0], word[1])));
      else CSS.highlights.delete("listen-word");
    } else {
      // No Highlight API: mark the paragraph instead.
      if (lit !== (line?.block ?? null)) lit?.classList.remove("listen-lit");
      lit = line?.block ?? null;
      lit?.classList.add("listen-lit");
    }
  }

  const barBottom = () => document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");

  function keepInView(line: Line) {
    const r = range(line, 0, line.end - line.start).getBoundingClientRect();
    const top = Math.max(barBottom(), box.getBoundingClientRect().bottom);
    const inView = r.bottom > top && r.top < innerHeight;
    if (!following) {
      if (inView) following = true;
      else return;
    }
    if (r.top >= top + 24 && r.bottom <= innerHeight * 0.7) return;
    scrollBy({ top: r.top - top - innerHeight * 0.18, behavior: calm.matches ? "auto" : "smooth" });
  }

  const userScroll = () => {
    if (state === "playing") following = false;
  };
  addEventListener("wheel", userScroll, { passive: true });
  addEventListener("touchmove", userScroll, { passive: true });
  addEventListener("keydown", (e) => {
    if (/^(PageUp|PageDown|ArrowUp|ArrowDown|Home|End| )$/.test(e.key) && !(e.target as Element).closest?.("button, input, textarea, select"))
      userScroll();
  });

  function speak(i: number) {
    const my = ++turn;
    synth.cancel();
    at = i;
    const line = lines[i];
    if (!line) return finish();
    mark(line);
    keepInView(line);
    const u = new SpeechSynthesisUtterance(line.text);
    u.lang = lang;
    const v = voice();
    if (v) u.voice = v;
    u.rate = RATES[speed];
    u.onboundary = (e) => {
      if (my !== turn || e.name !== "word") return;
      // line.text has runs of whitespace folded; map back by walking the original.
      const original = line.nodes.map((n) => n.data).join("").slice(line.start, line.end);
      const from = unfold(original, e.charIndex);
      const to = e.charLength ? unfold(original, e.charIndex + e.charLength) : wordEnd(original, from);
      mark(line, [from, to]);
    };
    u.onend = () => {
      if (my === turn && state === "playing") speak(i + 1);
    };
    u.onerror = (e) => {
      if (my !== turn || e.error === "interrupted" || e.error === "canceled") return;
      finish();
      note.textContent = e.error === "not-allowed" ? "" : "This browser couldn't read aloud.";
    };
    utter = u;
    synth.speak(u);
  }

  function finish() {
    quiet();
    turn++;
    synth.cancel();
    utter = null;
    state = "idle";
    at = -1;
    mark(null);
    show();
  }

  /** The first sentence on screen, so Listen starts where the reader is. */
  function firstInView(): number {
    const top = barBottom();
    for (let i = 0; i < lines.length; i++) {
      const r = lines[i].block.getBoundingClientRect();
      if (r.bottom > top + 8) {
        for (let j = i; j < lines.length && lines[j].block === lines[i].block; j++)
          if (range(lines[j], 0, lines[j].end - lines[j].start).getBoundingClientRect().bottom > top + 8) return j;
        return i;
      }
    }
    return 0;
  }

  play.addEventListener("click", () => {
    note.textContent = "";
    if (state === "playing") {
      // Pause by stopping the sentence: synth.pause() is unreliable on Android and with remote voices.
      state = "paused";
      quiet();
      turn++;
      synth.cancel();
      show();
      return;
    }
    if (state === "idle") {
      lines = read(sheet, lang);
      if (!lines.length) return;
      at = firstInView();
    }
    state = "playing";
    wake();
    following = true;
    show();
    speak(at);
  });
  rate.addEventListener("click", () => {
    speed = (speed + 1) % RATES.length;
    rate.textContent = RATES[speed] + "×";
    if (state === "playing") speak(at);
  });
  stop.addEventListener("click", finish);

  // While reading, a click on a sentence jumps there.
  sheet.addEventListener("click", (e) => {
    if (state === "idle" || (e.target as Element).closest("a, button, input, .listen")) return;
    if (getSelection()?.toString()) return;
    const hit = caret(e.clientX, e.clientY);
    if (!hit) return;
    const i = lines.findIndex((l) => {
      const r = range(l, 0, l.end - l.start);
      return r.comparePoint(hit.node, hit.offset) === 0;
    });
    if (i < 0) return;
    state = "playing";
    wake();
    following = true;
    show();
    speak(i);
  });

  addEventListener("pagehide", () => synth.cancel());
  void utter;
}

/**
 * iPhone Safari mutes speech when the ring switch is on silent. Asking for the playback audio session, and holding it with
 * a looping silent sound started from the tap, makes it play like a video does. Desktop browsers don't need either.
 */
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
let hold: HTMLAudioElement | null = null;
type Session = { type: string };
const session = () => (navigator as Navigator & { audioSession?: Session }).audioSession;

function wake() {
  if (!ios) return;
  const s = session();
  if (s) s.type = "playback";
  hold ??= Object.assign(new Audio(silence()), { loop: true });
  hold.play().catch(() => {});
}

function quiet() {
  if (!ios) return;
  hold?.pause();
  const s = session();
  if (s) s.type = "auto";
}

/** A quarter second of silence as a WAV: 8 kHz, 8-bit, mono. */
function silence(): string {
  const n = 2000;
  const b = new Uint8Array(44 + n);
  const v = new DataView(b.buffer);
  const tag = (at: number, t: string) => [...t].forEach((c, i) => (b[at + i] = c.charCodeAt(0)));
  tag(0, "RIFF");
  v.setUint32(4, 36 + n, true);
  tag(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  tag(36, "data");
  v.setUint32(40, n, true);
  b.fill(128, 44);
  return URL.createObjectURL(new Blob([b], { type: "audio/wav" }));
}

function button(label: string, aria: string) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.setAttribute("aria-label", aria);
  return b;
}

/** Offset in `original` of offset `at` in the same text with whitespace runs folded to one space. */
function unfold(original: string, at: number): number {
  let folded = 0;
  for (let i = 0; i < original.length; i++) {
    if (folded >= at) return i;
    if (/\s/.test(original[i])) while (i + 1 < original.length && /\s/.test(original[i + 1])) i++;
    folded++;
  }
  return original.length;
}

function caret(x: number, y: number): { node: Node; offset: number } | null {
  const d = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  const r = document.caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, offset: r.startOffset } : null;
}
