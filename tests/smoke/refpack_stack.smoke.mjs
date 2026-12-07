// Optional DOM smoke test of the RefPack Stack panel and library (needs jsdom; not in npm test).
// Usage: JSDOM=/path/to/node_modules/jsdom node tests/smoke/refpack_stack.smoke.mjs
import { mkdtempSync, mkdirSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const { JSDOM } = await import(pathToFileURL(join(process.env.JSDOM || "jsdom", "lib/api.js")).href);
const root = mkdtempSync(join(tmpdir(), "ndh3rl-smoke-"));
mkdirSync(join(root, "scripts")); mkdirSync(join(root, "extensions"));
cpSync(fileURLToPath(new URL("../../web", import.meta.url)), join(root, "extensions/nd"), { recursive: true });
writeFileSync(join(root, "scripts/app.js"), `export const app = { exts: [], registerExtension(e) { this.exts.push(e); }, graph: { _nodes: [], links: {}, getNodeById(id) { return this._nodes.find((n) => n.id === id); }, getLink(id) { return this.links[id]; }, subgraphs: new Map() },
  canvas: { setDirty() {}, ds: { scale: 1 } }, extensionManager: { setting: { get: () => undefined } } };
globalThis.app = app;`);
const LIB = { packs: [
  { file: "anna.safetensors", name: "anna", type: "pack", kind: "image", count: 2, entries: [{ kind: "image", vision: [1, 512, 384, 3] }, { kind: "image", vision: [1, 512, 384, 3] }], fit: {}, roles: ["character"], meta: { ref_type: "character", subject_name: "Anna" } },
  { file: "clip.safetensors", name: "clip", type: "pack", kind: "video", count: 1, entries: [{ kind: "video" }], fit: {} }],
  scenes: [{ file: "s.references.safetensors", name: "s", type: "scene", groups: [{ role: "character", role_id: 1, name: "anna", count: 2 }] }], folders: [] };
writeFileSync(join(root, "scripts/api.js"), `export const api = { apiURL: (p) => "/api" + p, clientId: "c", fetchApi: async () => new Response("{}"), addEventListener() {}, removeEventListener() {} };`);
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "http://127.0.0.1:8188/" });
for (const k of ["window", "document", "HTMLElement", "Node", "Event", "CustomEvent", "localStorage", "getComputedStyle", "requestAnimationFrame", "MutationObserver", "innerWidth", "innerHeight", "Image", "KeyboardEvent", "MouseEvent", "HTMLCanvasElement", "FormData"]) {
  if (dom.window[k] !== undefined) { try { globalThis[k] = dom.window[k]; } catch (e) { Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true }); } }
}
const { app } = await import(pathToFileURL(join(root, "scripts/app.js")).href);
const core = await import(pathToFileURL(join(root, "extensions/nd/lib/core/api.js")).href);
core.setFetcher(async (p) => new Response(JSON.stringify(p.endsWith("/token") ? { token: "t" } : p.endsWith("/refpacks") ? LIB : { names: [] })));
await import(pathToFileURL(join(root, "extensions/nd/ext_media_loader.js")).href);
await import(pathToFileURL(join(root, "extensions/nd/ext_refmod_stack.js")).href);
await import(pathToFileURL(join(root, "extensions/nd/ext_refpack_stack.js")).href);
const lib = await import(pathToFileURL(join(root, "extensions/nd/lib/refpack/stack_panel.js")).href);
function makeNode(type, id, widgets, inputs = [], outputs = []) {
  function T() {}
  for (const e of app.exts) e.beforeRegisterNodeDef?.(T, { name: type });
  const n = new T();
  Object.assign(n, { graph: app.graph, id, type, properties: {}, widgets, inputs, outputs, size: [600, 600] });
  n.addWidget = () => ({}); n.addDOMWidget = (nm, t, el) => { document.body.append(el); return { element: el }; };
  n.setDirtyCanvas = () => {}; n.computeSize = () => [600, 400];
  app.graph._nodes.push(n);
  n.onNodeCreated?.();
  return n;
}
const loader = makeNode("NDH3MediaLoader", 1, [{ name: "media_state", value: JSON.stringify({ version: 1, items: [{ kind: "picture", name: "p", file: "p.png [input]", uid: "u" }] }) }], [], [{ name: "media", links: [1] }]);
const stack = makeNode("NDH3RefPackStack", 2, [{ name: "stack_state", value: JSON.stringify({ version: 1, rows: [
  { uid: "a", type: "pack", file: "anna.safetensors", role: "character", role_id: 0, weight: 2.5, on: true },
  { uid: "b", type: "pack", file: "clip.safetensors", role: "character", role_id: 0, weight: 1, on: true },
  { uid: "c", type: "scene", file: "s.references.safetensors", weight: 1, on: true }] }) }],
  [{ name: "refpacks", link: null }], [{ name: "refpacks", links: [2] }]);
app.graph._nodes.push({ graph: app.graph, id: 3, type: "NDH3RefEncode", inputs: [{ name: "media", link: 1 }, { name: "refpacks", link: 2 }], outputs: [] });
app.graph.links = { 1: { origin_id: 1, origin_slot: 0, target_id: 3, target_slot: 0 }, 2: { origin_id: 2, origin_slot: 0, target_id: 3, target_slot: 1 } };
await lib.loadLibrary(true);
stack._rpPanel.render();
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exit(1); } };
const R = stack._rpPanel.root;
const slots = R.querySelectorAll(".ndmr-slot:not(.empty)");
console.log("design:", R.classList.contains("ndmr-panel"), "slots:", slots.length, "bad:", R.querySelectorAll(".ndmr-slot.bad").length);
assert(R.classList.contains("ndmr-panel") && slots.length === 3, "RefMod-style panel with 3 cards");
assert(R.querySelectorAll(".ndmr-slot.bad").length === 1, "clip as character is flagged");
console.log("labels:", [...R.querySelectorAll(".ndmr-slot:not(.empty) .ndmr-chtag")].map((e) => e.textContent).join(" | "));
const tags = [...R.querySelectorAll(".ndmr-slot:not(.empty) .ndmr-chtag")];
assert(tags[0].textContent === "<Character 1>" && tags[0].title.includes("<Picture 2\u20137>") && tags[2].textContent === "<Character 2>", "R3-5: the card tag is the role tag alone, the range in the tooltip");
const foot = R.querySelector(".ndmr-foot .ndmr-labels");
console.log("foot:", foot?.textContent);
assert(foot && foot.querySelector(".lh").textContent === "Labels Text Encode will assign", "R2-20: labels box like the RefMod Stack");
console.log("weights:", [...R.querySelectorAll(".ndmr-slot .ndmr-num")].map((e) => e.value).join(","));
assert(R.querySelector(".ndmr-slot .ndmr-num").value === "2.50" && R.querySelector(".ndmr-slot .ndmr-num").title.includes("×2 + 0.50"), "weight number");
assert(R.querySelectorAll('.ndmr-slot .ndmr-chrow .ndmr-ctl input[type=range]').length === 3 && R.querySelectorAll(".ndmr-slot .ndmr-chrow .ndmr-num").length === 3, "R2-9: slider + number per card, in the RefMod chrow");
assert(R.querySelector('.ndmr-slot input[type=range]').max === "4" && R.querySelector(".ndmr-slot .ndmr-num").max === "10", "R2-9: slider to 4, number to 10");
// R2-12: a fixed grid of twelve numbered slots; R2-6: the RefMod preset row
const empties = [...R.querySelectorAll(".ndmr-slot.empty")].map((e) => e.textContent);
console.log("empty slots:", empties.length, empties[0], "…", empties[empties.length - 1]);
assert(empties.length === 9 && empties[0] === "refpack 4" && empties[8] === "refpack 12", "numbered empty slots");
const prow = R.querySelector(".ndmr-presetrow");
assert(prow && prow.querySelector(".ndmr-presetlbl").textContent === "preset" && prow.querySelector(".ndmr-presetbtn")
  && [...prow.querySelectorAll(":scope > .ndmr-btn")].map((b) => b.textContent).join(",") === "Save,Delete", "preset row with Save / Delete");
assert(!R.querySelector(".ndmr-toolbar select"), "no preset select in the toolbar");
console.log("roles for video:", [...slots[1].querySelectorAll("select")[0].options].map((o) => o.value).join(","));
assert(!R.textContent.includes("Node size"), "no node size");
const win = lib.openLibrary(stack._rpPanel);
await new Promise((r) => setTimeout(r, 30));
const cards = document.querySelectorAll(".ndrpl-modal .ndmr-card");
console.log("library cards:", cards.length, "folders:", document.querySelectorAll(".ndrpl-modal .ndmr-folders button").length);
assert(cards.length === 3, "packs + scene cards");
cards[0].click();
await new Promise((r) => setTimeout(r, 10));
const insp = document.querySelector(".ndrpl-modal .ndmr-inspector");
console.log("inspector:", !insp.hidden, "grip:", !!insp.querySelector(".nd-sidegrip"), "type options:",
  [...insp.querySelectorAll("select")[0].options].map((o) => o.value).join(","));
assert(!insp.hidden && insp.querySelector(".nd-sidegrip"), "inspector with resize grip");
assert(insp.querySelectorAll("textarea.ndmr-desc").length === 3, "appearance, retained, description fields for an image pack");
// side resize persists
const grip = insp.querySelector(".nd-sidegrip");
insp.getBoundingClientRect = () => ({ width: 300, left: 700, right: 1000 });
document.querySelector(".ndrpl-modal .ndmr-body").getBoundingClientRect = () => ({ width: 1100, left: 0, right: 1100 });
grip.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 700 }));
window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 600 }));
window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 600 }));
console.log("side width:", document.querySelector(".ndrpl-modal .ndmr-body").style.getPropertyValue("--ndmr-side-lib"), localStorage.getItem("ndh3rl.refpack.sideLibrary"));
assert(localStorage.getItem("ndh3rl.refpack.sideLibrary") === "400", "sidebar width saved");
[...document.querySelectorAll(".ndrpl-modal .ndmr-tab")].find((b) => b.textContent.startsWith("Create")).click();
await new Promise((r) => setTimeout(r, 30));
const fitSel = [...document.querySelectorAll(".ndrpl-modal .ndmr-form select")].find((s) => [...s.options].some((o) => o.value === "Keep"));
console.log("create: drop", !!document.querySelector(".ndrpl-modal .ndmr-drop"), "fit default:", fitSel?.value,
  "preview on:", [...document.querySelectorAll(".ndrpl-modal .ndmr-form input[type=checkbox]")][0]?.checked,
  "side grip:", !!document.querySelector(".ndrpl-modal .ndmr-cside > .nd-sidegrip"));
assert(fitSel?.value === "Keep", "Keep is the default fit");
assert(document.querySelector(".ndrpl-modal .ndmr-cside > .nd-sidegrip"), "Create sidebar grip");
assert([...document.querySelectorAll(".ndrpl-modal .ndmr-form input[type=checkbox]")][0].checked, "preview image on by default");
win.select(null);
[...document.querySelectorAll(".ndrpl-modal .ndmr-tab")].find((b) => b.textContent === "Library").click();
win.startEdit((await lib.loadLibrary()).byFile["anna.safetensors"]);
await new Promise((r) => setTimeout(r, 30));
console.log("edit entries:", document.querySelectorAll(".ndrpl-modal .ndrpl-entry").length, "tab:",
  [...document.querySelectorAll(".ndrpl-modal .ndmr-tab")].map((b) => b.textContent).join(","));
assert(document.querySelectorAll(".ndrpl-modal .ndrpl-entry").length === 2, "edit lists entries");
win.close();
console.log("ndApi:", stack.ndApi.kind, JSON.stringify(stack.ndApi.meta()));
console.log("SMOKE OK");
process.exit(0);
