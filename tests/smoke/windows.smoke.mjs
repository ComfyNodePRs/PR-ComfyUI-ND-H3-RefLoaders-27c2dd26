// Optional DOM smoke test of the shared window (modal.js): the size menu stays open while used.
// Usage: JSDOM=/path/to/node_modules/jsdom node tests/smoke/windows.smoke.mjs
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const { JSDOM } = await import(pathToFileURL(join(process.env.JSDOM || "jsdom", "lib/api.js")).href);
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "http://127.0.0.1:8188/" });
for (const k of ["window", "document", "HTMLElement", "Node", "Event", "localStorage", "getComputedStyle", "innerWidth", "innerHeight", "MouseEvent"]) {
  try { globalThis[k] = dom.window[k]; } catch (e) { Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true }); }
}
const { openModal } = await import(new URL("../../web/lib/core/modal.js", import.meta.url).href);
const assert = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } };
const w = openModal({ title: "t", key: "settings", content: document.createElement("div") });
const sizeBtn = [...w.el.querySelectorAll("button")].find((b) => b.textContent === "Aa");
sizeBtn.click();
const menu = () => w.el.querySelector(".ndh3rl-menu");
assert(menu(), "menu opens");
const down = (t) => t.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
down(menu().querySelector("select"));
assert(menu(), "pointerdown on a select inside the menu keeps it open");
const sel = menu().querySelector("select"); sel.value = sel.options[sel.options.length - 1].value;
sel.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
assert(menu() && w.el.style.getPropertyValue("--rl-scale-window") === "2", "changing the window size applies it and keeps the menu");
down(w.body);
assert(!menu(), "a press elsewhere in the window closes the menu");
w.close();
console.log("SMOKE OK");
