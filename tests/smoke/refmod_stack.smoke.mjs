// Optional DOM smoke test of the RefMod Stack panel and library (needs jsdom; not in npm test).
// Usage: JSDOM=/path/to/node_modules/jsdom node tests/smoke/refmod_stack.smoke.mjs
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
const LIB = { items: [{ name: "Bob", visual: { file: "Bob_visual.safetensors", kind: "image", t: 2, h: 24, w: 16, tokens: 192, fit_mode: "Crop", pad_color: "" },
  audio: { file: "Bob_audio.safetensors", kind: "audio", seconds: 3, tokens: 240 }, folder: "" }], folders: [] };
writeFileSync(join(root, "scripts/api.js"), `const LIB = ${JSON.stringify(LIB)};
export const api = { apiURL: (p) => "/api" + p, clientId: "c", fetchApi: async (p) => new Response(JSON.stringify(
  p.includes("token") ? { token: "t" } : p.includes("/refmods") ? LIB : p.includes("object_info") ? {} : { presets: [], names: [], categories: [] }), { status: 200 }),
  addEventListener() {}, removeEventListener() {} };`);
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "http://127.0.0.1:8188/" });
for (const k of ["window", "document", "HTMLElement", "Node", "Event", "CustomEvent", "localStorage", "getComputedStyle", "requestAnimationFrame", "MutationObserver", "innerWidth", "innerHeight", "Image", "KeyboardEvent", "MouseEvent", "HTMLCanvasElement"]) {
  if (dom.window[k] !== undefined) { try { globalThis[k] = dom.window[k]; } catch (e) { Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true }); } }
}
globalThis.ResizeObserver ||= class { observe() {} disconnect() {} unobserve() {} };
const { app } = await import(pathToFileURL(join(root, "scripts/app.js")).href);
await import(pathToFileURL(join(root, "extensions/nd/ext_media_loader.js")).href);
await import(pathToFileURL(join(root, "extensions/nd/ext_refmod_stack.js")).href);
const lib = await import(pathToFileURL(join(root, "extensions/nd/lib/refmod/stack_panel.js")).href);

function makeNode(type, ext, id, widgets, inputs = [], outputs = []) {
  function T() {}
  T.prototype.computeSize = () => [600, 400];
  for (const e of app.exts) e.beforeRegisterNodeDef?.(T, { name: type });
  const n = new T();
  Object.assign(n, { graph: app.graph, id, type, properties: {}, widgets, inputs, outputs, size: [600, 600] });
  n.addWidget = () => ({}); n.addDOMWidget = (nm, t, el) => { document.body.append(el); return { element: el }; };
  n.setDirtyCanvas = () => {};
  app.graph._nodes.push(n);
  n.onNodeCreated?.();
  return n;
}
// Loader (1 picture) -> Encoder.media ; Stack.mods -> Encoder.mods
const loader = makeNode("NDH3MediaLoader", null, 1, [{ name: "media_state", value: JSON.stringify({ version: 1, items: [{ kind: "picture", name: "p", file: "p.png [input]", uid: "u" }, { kind: "audio", name: "a", file: "a.wav [input]", uid: "v" }], blocks: { pictures: true, video: true, audio: true } }) }],
  [], [{ name: "media", links: [1] }]);
const stack = makeNode("NDH3RefModStack", null, 2, [{ name: "stack_state", value: JSON.stringify({ picks: [{ name: "Bob", uid: "b", visual: { file: "Bob_visual.safetensors", kind: "image", w: 2.7, t: 2 }, audio: { file: "Bob_audio.safetensors", kind: "audio", w: 1 } }] }) }],
  [{ name: "mods", link: null }], [{ name: "mods", links: [2] }]);
const enc = { graph: app.graph, id: 3, type: "NDH3RefEncode", inputs: [{ name: "media", link: 1 }, { name: "mods", link: 2 }], outputs: [] };
app.graph._nodes.push(enc);
app.graph.links = { 1: { id: 1, origin_id: 1, origin_slot: 0, target_id: 3, target_slot: 0 }, 2: { id: 2, origin_id: 2, origin_slot: 0, target_id: 3, target_slot: 1 } };
console.log("loader found:", lib.mediaLoaderFor(stack)?.id);
console.log("strengths 2.7:", JSON.stringify(lib.expandWeight(2.7)));
stack._ndmrPanel.render();
{ // 0.1.2 R2-9: the slider reaches 4, the number keeps the node's limit (10); 2.7 sits inside the slider
  const r = stack._ndmrPanel.root.querySelector(".ndmr-chrow input[type=range]"), n = stack._ndmrPanel.root.querySelector(".ndmr-chrow .ndmr-num");
  if (!r || r.max !== "4" || n.max !== "10" || r.value !== "2.7") { console.error("FAIL: weight slider/number limits", r?.max, n?.max, r?.value); process.exit(1); }
}
console.log("stack text:", stack._ndmrPanel.root.textContent.replace(/\s+/g, " ").slice(0, 400));
console.log("ndApi:", stack.ndApi.kind, JSON.stringify(stack.ndApi.meta()));
const libWin = lib.openLibrary(stack._ndmrPanel, {});
await new Promise((r) => setTimeout(r, 50));
console.log("library opened:", !!document.querySelector(".ndmr-lib, .ndmr-modal, [class*=mmr]"));
const fail = (m) => { console.error("FAIL:", m); process.exit(1); };
// 0.1.1 #3: both sidebars have a resize grip; Pull lists the workflow's Media Loader (it looked for the upstream class name)
const cside = document.querySelector(".ndmr-cside");
if (!cside || !cside.querySelector(".nd-sidegrip")) fail("Create sidebar grip");
[...document.querySelectorAll(".ndmr-tab")].find((b) => b.textContent.startsWith("Create"))?.click();
await new Promise((r) => setTimeout(r, 20));
const pullOpts = [...document.querySelectorAll(".ndmr-cbar select option")].map((o) => o.textContent);
console.log("pull from:", pullOpts.join(","));
if (pullOpts.some((t) => /no Media Loader/.test(t))) fail("Pull does not see the Media Loader");
console.log("SMOKE OK");
process.exit(0);
