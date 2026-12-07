// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Decorates a multiline prompt textarea with @-mentions: a highlight layer over
// the text (blue = resolves, red = missing or disabled) and a
// dropdown of references with previews (arrows, Enter/Tab insert, Esc closes).
import { h, injectStyle } from "../core/dom.js";
import { tokenAtCaret, candidates, filterCandidates, insertCandidate, highlightSpans, cardForMention } from "./mention_core.js";

// 0.1.2 (D11.11): the mention layer sits ABOVE the textarea (pointer-events:none,
// transparent text, translucent marks) instead of behind a transparent textarea.
// The textarea keeps its own background, so it looks the same focused or not,
// and the colours follow every keystroke even while the frontend styles the
// focused field.
const CSS = `
.ndm-back{position:absolute;pointer-events:none !important;overflow:hidden;white-space:pre-wrap;word-wrap:break-word;color:transparent;box-sizing:border-box;z-index:2;background:transparent}
.ndm-back mark{color:transparent;border-radius:3px;pointer-events:none !important}
.ndm-back mark.ok,.ndm-back mark.ambiguous{background:rgba(47,125,225,.36);box-shadow:inset 0 -1.5px 0 rgba(47,125,225,.95)}
.ndm-back mark.missing,.ndm-back mark.disabled{background:rgba(229,72,77,.36);box-shadow:inset 0 -1.5px 0 rgba(229,72,77,.95)}
textarea.ndm-on{position:relative;z-index:1}
.ndm-pop{position:fixed;z-index:10000;min-width:480px;max-width:720px;max-height:630px;overflow:auto;background:var(--rl-s1,#202329);
  color:var(--rl-text,#ddd);border:1px solid var(--rl-border,#3a3e48);border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.5);font-size:20px;padding:6px}
.ndm-item{display:flex;gap:15px;align-items:center;padding:8px 12px;border-radius:9px;cursor:pointer}
.ndm-item:hover{background:var(--rl-s2,#282b32)}
.ndm-item.sel{background:var(--rl-s3,#2f323a);box-shadow:inset 4px 0 0 var(--rl-accent,#2f7de1)}
.ndm-thumb,.ndm-item .ndm-ph{width:66px;height:66px;border-radius:6px;flex:none;background:var(--rl-field-bg,#15171b)}
.ndm-item .ndm-ph{display:flex;align-items:center;justify-content:center;font-size:17px;color:var(--rl-muted,#9aa0a8)}
.ndm-thumb{position:relative;overflow:hidden}
.ndm-thumb .ndm-blur{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:blur(10px);transform:scale(1.35)}
.ndm-thumb .ndm-fit{position:relative;z-index:1;display:block;width:100%;height:100%;object-fit:contain}
.ndm-item .ndm-t{flex:1;min-width:0}
.ndm-item .ndm-t b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600}
.ndm-item .ndm-t span{color:var(--rl-muted,#9aa0a8);font-size:18px}
.ndm-empty{padding:12px;color:var(--rl-muted,#9aa0a8)}
.ndm-hover{position:fixed;z-index:10001;pointer-events:none;min-width:420px;max-width:660px;background:var(--rl-s1,#202329);
  color:var(--rl-text,#ddd);border:1px solid var(--rl-border,#3a3e48);border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.5);font-size:20px;padding:6px}
.ndm-hover .ndm-item{cursor:default}
.ndm-hover .ndm-thumb,.ndm-hover .ndm-ph{width:calc(66px * 1.65);height:calc(66px * 1.65)}
.ndm-hover .ndm-ph{font-size:calc(17px * 1.65)}
`;
const KIND_ICON = { image: "IMG", video: "VID", audio: "AUD", character: "CHR", outfit: "OUT", location: "LOC", style: "STY",
  motion: "MOT", item: "ITM", subject: "SUB", reference: "REF" };
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

/** Viewport box of the caret, measured on the highlight layer (it sits on the real text). */
function markerBox(root, index) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let seen = 0;
  let node = walker.nextNode();
  let last = null;
  const place = (span) => {
    const r = span.getBoundingClientRect();
    const lh = parseFloat(getComputedStyle(root).lineHeight) || r.height || 18;
    const top = (r.width || r.height) ? r.top : (last?.getBoundingClientRect().top || root.getBoundingClientRect().top);
    const left = (r.width || r.height) ? r.left : root.getBoundingClientRect().left;
    span.remove();
    root.normalize();
    return { left, top, right: left + 2, bottom: top + Math.max(r.height, lh) };
  };
  while (node) {
    const len = node.textContent.length;
    if (seen + len >= index) {
      const span = document.createElement("span");
      span.textContent = "\u200b";
      const at = index - seen;
      if (at >= len) node.parentNode.insertBefore(span, node.nextSibling);
      else node.parentNode.insertBefore(span, node.splitText(at));
      return place(span);
    }
    seen += len;
    last = node;
    node = walker.nextNode();
  }
  const box = (last || root).getBoundingClientRect();
  return { left: last ? box.right : box.left, top: box.top, right: (last ? box.right : box.left) + 2, bottom: box.bottom || box.top + 18 };
}

/** The @ list stays off the caret line: below it when that side has more room, otherwise above.
 *  A list that does not fit is shortened (it scrolls) instead of covering the line. */
export function placeMenu(box, avoid, view, gap = 14) {
  const spaceBelow = Math.max(0, view.height - avoid.bottom - gap - 4);
  const spaceAbove = Math.max(0, avoid.top - gap - 4);
  const useBelow = spaceBelow >= box.height || spaceBelow >= spaceAbove;
  const room = Math.max(48, useBelow ? spaceBelow : spaceAbove);
  const height = Math.min(box.height, room);
  const top = useBelow ? avoid.bottom + gap : Math.max(4, avoid.top - gap - height);
  return {
    left: Math.max(4, Math.min(avoid.left, view.width - box.width - 4)),
    top,
    maxHeight: height < box.height ? height : 0,
  };
}

/** Put a card above or below `avoid` so that line stays readable. */
export function placeBox(box, avoid, view, gap = 14) {
  const h = box.height, w = box.width;
  const below = avoid.bottom + gap;
  const above = avoid.top - gap - h;
  const fitsBelow = below + h <= view.height - 4;
  const fitsAbove = above >= 4;
  let top = fitsBelow ? below : fitsAbove ? above : (view.height - avoid.bottom >= avoid.top ? Math.max(4, view.height - h - 4) : 4);
  const hits = (t) => t < avoid.bottom && t + h > avoid.top;
  if (hits(top)) {
    const alt = top <= avoid.top ? below : above;
    if (!hits(alt)) top = alt;
  }
  return {
    left: Math.max(4, Math.min(avoid.left, view.width - w - 4)),
    top: Math.max(4, top),
  };
}

function placeClear(el, avoid) {
  const at = placeBox(
    { width: el.offsetWidth, height: el.offsetHeight },
    avoid,
    { width: innerWidth, height: innerHeight },
  );
  el.style.left = `${at.left}px`;
  el.style.top = `${at.top}px`;
}

function placeMenuEl(el, avoid) {
  el.style.maxHeight = "";
  const at = placeMenu(
    { width: el.offsetWidth, height: el.offsetHeight },
    avoid,
    { width: innerWidth, height: innerHeight },
  );
  if (at.maxHeight) el.style.maxHeight = `${Math.floor(at.maxHeight)}px`;
  el.style.left = `${at.left}px`;
  el.style.top = `${at.top}px`;
}

export class MentionDecorator {
  /** ctx: {getIndex() -> index, previews(index) -> {key: url}, onPick?()} */
  constructor(textarea, ctx) {
    injectStyle("ndh3rl-mentions", CSS);
    this.ta = textarea;
    this.ctx = ctx;
    this.sel = 0;
    this.list = [];
    this.tok = null;
    textarea.classList.add("ndm-on");
    textarea.dataset.ndhMentions = "1";
    this.back = h("div", { class: "ndm-back" });
    textarea.parentElement?.insertBefore(this.back, textarea);
    this.pop = h("div", { class: "ndh3rl-root ndm-pop", style: "display:none" });
    document.body.append(this.pop);
    this.hoverPop = h("div", { class: "ndh3rl-root ndm-hover", style: "display:none" });
    document.body.append(this.hoverPop);
    this.hoverMark = null;
    this.onInput = () => { this.highlight(); this.suggest(); };
    this.onKey = (e) => this.key(e);
    this.onCaret = (e) => { if (e.key !== "Escape" && this.pop.style.display !== "none") this.positionSuggest(); };
    this.onBlur = () => setTimeout(() => this.close(), 150);
    this.onScroll = () => { this.sync(); this.hideHover(); };
    this.onMove = (e) => this.hover(e);
    textarea.addEventListener("input", this.onInput);
    textarea.addEventListener("keydown", this.onKey, true);
    textarea.addEventListener("keyup", this.onCaret);
    textarea.addEventListener("blur", this.onBlur);
    textarea.addEventListener("scroll", this.onScroll);
    textarea.addEventListener("click", this.onInput);
    // The blue marks sit on top of the field. Hit-test their boxes from a
    // document move: a move listener on the textarea never fires while the
    // pointer is over a mark, and elementFromPoint hits the textarea instead.
    document.addEventListener("mousemove", this.onMove, true);
    const loop = () => {
      if (this.dead) return;
      if (!this.ta.isConnected) { this.destroy(); return; }
      this.sync();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    this.highlight();
  }

  index() { try { return this.ctx.getIndex(); } catch (e) { return { entries: [], groups: [] }; } }

  /** Keep the highlight layer on top of the textarea, scrolled with it. */
  sync() {
    const ta = this.ta, b = this.back;
    if (b.parentElement !== ta.parentElement && ta.parentElement) ta.parentElement.insertBefore(b, ta);
    b.style.display = ta.style.display === "none" || !ta.offsetParent ? "none" : "";
    const cs = getComputedStyle(ta);
    b.style.left = `${ta.offsetLeft}px`; b.style.top = `${ta.offsetTop}px`;
    b.style.width = `${ta.offsetWidth}px`; b.style.height = `${ta.offsetHeight}px`;
    b.style.transform = ta.style.transform || ""; b.style.transformOrigin = ta.style.transformOrigin || "";
    for (const p of ["fontFamily", "fontSize", "lineHeight", "letterSpacing", "padding", "borderWidth", "borderStyle", "textAlign"]) b.style[p] = cs[p];
    b.style.borderColor = "transparent";
    b.scrollTop = ta.scrollTop; b.scrollLeft = ta.scrollLeft;
    if (this.lastValue !== ta.value) this.highlight();
  }

  highlight() {
    const text = this.ta.value || "";
    this.lastValue = text;
    let spans = [];
    try { spans = highlightSpans(text, this.index()); } catch (e) { spans = []; }
    let html = "", pos = 0;
    for (const s of spans) {
      html += esc(text.slice(pos, s.start)) + `<mark class="${s.status}">${esc(text.slice(s.start, s.end))}</mark>`;
      pos = s.end;
    }
    this.back.innerHTML = html + esc(text.slice(pos)) + "\n";
    this.spans = spans;
    this.hideHover();
  }

  suggest() {
    const tok = tokenAtCaret(this.ta.value, this.ta.selectionStart);
    if (!tok || this.ta.selectionStart !== this.ta.selectionEnd) { this.close(); return; }
    const index = this.index();
    let previews = {};
    try { previews = this.ctx.previews?.(index) || {}; } catch (e) { previews = {}; }
    this.tok = tok;
    this.list = filterCandidates(candidates(index, previews), tok.query).slice(0, 50);
    this.sel = Math.min(this.sel, Math.max(0, this.list.length - 1));
    this.render();
    this.pop.style.display = "";
    this.positionSuggest();
    this.hideHover();
  }

  /** Line the caret is on, from the highlight layer that already matches the text. */
  caretBox() {
    this.sync();
    const back = this.back;
    if (!back || back.style.display === "none") {
      const r = this.ta.getBoundingClientRect();
      return { left: r.left + 8, top: r.top + 8, right: r.left + 10, bottom: r.top + 28 };
    }
    return markerBox(back, this.ta.selectionStart || 0);
  }

  positionSuggest() {
    if (this.pop.style.display === "none") return;
    placeMenuEl(this.pop, this.caretBox());
  }

  cardRow(c, extra = {}) {
    const ph = () => h("div", { class: "ndm-ph" }, KIND_ICON[c.role || c.kind] || "REF");
    let thumb = ph();
    if (c.preview) {
      const src = c.preview;
      const blur = h("img", { class: "ndm-blur", src, alt: "", "aria-hidden": "true" });
      const fit = h("img", { class: "ndm-fit", src, alt: "" });
      thumb = h("div", { class: "ndm-thumb" }, blur, fit);
      const fail = () => { if (thumb.isConnected) thumb.replaceWith(ph()); };
      blur.addEventListener("error", fail, { once: true });
      fit.addEventListener("error", fail, { once: true });
    }
    return h("div", { class: "ndm-item", ...extra },
      thumb, h("div", { class: "ndm-t" }, h("b", {}, c.title), h("span", {}, `${c.token} → ${c.tags}`)));
  }

  /** The blue mark whose box contains the pointer, or null. */
  markAt(x, y) {
    const b = this.back;
    if (!b || b.style.display === "none") return null;
    const box = b.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
    let hit = null;
    for (const mark of b.querySelectorAll("mark.ok, mark.ambiguous")) {
      const r = mark.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) hit = mark;
    }
    return hit;
  }

  hover(e) {
    if (this.pop.style.display !== "none") { this.hideHover(); return; }
    if (e.buttons) { this.hideHover(); return; }
    const mark = this.markAt(e.clientX, e.clientY);
    this.ta.style.cursor = mark ? "pointer" : "";
    if (!mark) { this.hideHover(); return; }
    if (mark === this.hoverMark && this.hoverPop.style.display === "block") return;
    const index = this.index();
    let previews = {};
    try { previews = this.ctx.previews?.(index) || {}; } catch (err) { previews = {}; }
    const card = cardForMention(mark.textContent || "", index, previews);
    if (!card) { this.hideHover(); return; }
    this.hoverMark = mark;
    this.hoverPop.textContent = "";
    this.hoverPop.append(this.cardRow(card));
    // Must be an explicit display. Clearing it falls back to a stylesheet
    // `display:none` and the card stays invisible while the cursor stays an I-beam.
    this.hoverPop.style.display = "block";
    placeClear(this.hoverPop, mark.getBoundingClientRect());
  }

  hideHover() {
    this.hoverMark = null;
    if (this.ta) this.ta.style.cursor = "";
    if (this.hoverPop) this.hoverPop.style.display = "none";
  }

  render() {
    this.pop.textContent = "";
    if (!this.list.length) { this.pop.append(h("div", { class: "ndm-empty" }, "No references match. Connect a Reference Collector to 'refs'.")); return; }
    this.list.forEach((c, i) => {
      const row = this.cardRow(c, { class: `ndm-item${i === this.sel ? " sel" : ""}`, onmousedown: (e) => { e.preventDefault(); this.pick(i); } });
      this.pop.append(row);
    });
    this.pop.children[this.sel]?.scrollIntoView?.({ block: "nearest" });
  }

  key(e) {
    if (this.pop.style.display === "none") return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === "ArrowDown") { stop(); this.sel = (this.sel + 1) % Math.max(1, this.list.length); this.render(); }
    else if (e.key === "ArrowUp") { stop(); this.sel = (this.sel - 1 + this.list.length) % Math.max(1, this.list.length); this.render(); }
    else if ((e.key === "Enter" || e.key === "Tab") && this.list.length) { stop(); this.pick(this.sel); }
    else if (e.key === "Escape") { stop(); this.close(); }
  }

  pick(i) {
    const c = this.list[i];
    if (!c || !this.tok) return;
    const r = insertCandidate(this.ta.value, this.tok, this.ta.selectionStart, c);
    this.ta.value = r.text;
    this.ta.setSelectionRange(r.caret, r.caret);
    this.ta.dispatchEvent(new Event("input", { bubbles: true }));
    this.ta.dispatchEvent(new Event("change", { bubbles: true }));
    this.close();
    this.ctx.onPick?.(r.text);
  }

  close() { this.pop.style.display = "none"; this.tok = null; this.sel = 0; }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    document.removeEventListener("mousemove", this.onMove, true);
    this.back.remove(); this.pop.remove(); this.hoverPop.remove();
    this.ta.removeEventListener("input", this.onInput);
    this.ta.removeEventListener("keydown", this.onKey, true);
    this.ta.removeEventListener("keyup", this.onCaret);
    this.ta.removeEventListener("blur", this.onBlur);
    this.ta.removeEventListener("scroll", this.onScroll);
    this.ta.removeEventListener("click", this.onInput);
    this.ta.classList.remove("ndm-on");
    delete this.ta.dataset.ndhMentions;
  }
}
