// Optional DOM smoke test of the ndApi contract on every panel node (needs jsdom; not in npm test).
// Usage: JSDOM=/path/to/node_modules/jsdom node tests/smoke/ndapi.smoke.mjs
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
  { file: "anna.safetensors", name: "anna", type: "pack", kind: "image", count: 2, entries: [{ kind: "image", vision: [1, 512, 384, 3] }, { kind: "image", vision: [1, 512, 384, 3] }], fit: {}, roles: ["character"] },
  { file: "clip.safetensors", name: "clip", type: "pack", kind: "video", count: 1, entries: [{ kind: "video" }], fit: {} }],
  scenes: [{ file: "s.references.safetensors", name: "s", type: "scene", groups: [{ role: "character", role_id: 1, name: "anna", count: 2 }] }], folders: [] };
writeFileSync(join(root, "scripts/api.js"), `export const api = { apiURL: (p) => "/api" + p, clientId: "c", fetchApi: async () => new Response("{}"), addEventListener() {}, removeEventListener() {} };`);
writeFileSync(join(root, "scripts/widgets.js"), `export const ComfyWidgets = { STRING(node, name, data) {
  const v2 = { type: data[0], name, ...(data[1] || {}) };          // frontend 1.61: V1 -> V2, options win
  if (v2.type !== "STRING") throw new Error("Invalid input data");
  const ta = document.createElement("textarea"); document.body.append(ta);
  const w = { name, type: "customtext", value: data[1]?.default || "", inputEl: ta };
  ta.addEventListener("input", () => { w.value = ta.value; });
  (node.widgets ||= []).push(w); return { widget: w }; } };`);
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
await import(pathToFileURL(join(root, "extensions/nd/ext_ref_prompt.js")).href);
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
globalThis.__ndh3rlLib = await lib.loadLibrary();
const ext = app.exts.find((e) => e.name === "ND.H3RefLoaders.ReferencePrompt");
ext.setup();
// loader with two pictures, a RefMod stack (Hero look x2 + voice), Collector -> Prompt
loader.widgets[0].value = JSON.stringify({ version: 1, items: [
  { kind: "picture", name: "anna.png", file: "anna.png [input]", uid: "ua" },
  { kind: "picture", name: "street.png", file: "street.png [input]", uid: "ub" }] });
const mod = makeNode("NDH3RefModStack", 5, [{ name: "stack_state", value: JSON.stringify({ picks: [
  { name: "Hero", uid: "h", on: true, visual: { file: "chars/Hero_visual", w: 2 }, audio: { file: "chars/Hero_audio", w: 1, kind: "audio" } }] }) }],
  [{ name: "mods", link: null }], [{ name: "mods", links: [11] }]);
const col = { graph: app.graph, id: 6, type: "NDH3RefCollector", inputs: [{ name: "media", link: 10 }, { name: "mods", link: 11 }, { name: "refpacks", link: null }], outputs: [{ name: "refs", links: [12] }] };
app.graph._nodes.push(col);
const prompt = makeNode("NDH3RefPrompt", 7, [], [{ name: "text", link: null }, { name: "refs", link: 12 }], []);
const res = ext.getCustomWidgets()["ND_H3_MENTION_TEXT"](prompt, "text", ["ND_H3_MENTION_TEXT", { type: "ND_H3_MENTION_TEXT", name: "text", isOptional: false, multiline: true, default: "" }], app);
Object.assign(app.graph.links, { 10: { origin_id: 1, origin_slot: 0, target_id: 6, target_slot: 0 },
  11: { origin_id: 5, origin_slot: 0, target_id: 6, target_slot: 1 }, 12: { origin_id: 6, origin_slot: 0, target_id: 7, target_slot: 1 } });
await new Promise((r) => setTimeout(r, 20));
const ta = res.widget.inputEl;
console.log("decorated:", ta.dataset.ndhMentions === "1");
ta.value = "@Mod:Hero walks past @Picture 2 and @Mod:Ghost, then @he"; ta.setSelectionRange(ta.value.length, ta.value.length);
ta.dispatchEvent(new Event("input"));
const pop = document.querySelector(".ndm-pop");
console.log("popup:", pop.style.display !== "none", [...pop.querySelectorAll(".ndm-item span")].map((s) => s.textContent).join(" | "));
ta.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
console.log("after insert:", JSON.stringify(ta.value), "widget:", JSON.stringify(res.widget.value), "popup closed:", pop.style.display === "none");
console.log("marks:", [...document.querySelectorAll(".ndm-back mark")].map((m) => `${m.className}:${m.textContent}`).join(", "));
console.log("ndApi:", prompt.ndApi.kind, JSON.stringify(prompt.ndApi.meta()));
const A = (n) => n.ndApi.actions;
console.log("describe:", ["loader", "mod", "stack", "prompt"].map((k, i) => [loader, mod, stack, prompt][i].ndApi.describe().kind).join(","));
console.log("prompt candidates:", A(prompt).listCandidates("pic").map((c) => c.token).join(","));
A(prompt).setText("Hi"); A(prompt).insertMention("@Mod:Hero");
console.log("prompt text:", JSON.stringify(A(prompt).getText()));
loader._ndmlPanel.items = loader._ndmlPanel.read(); loader._ndmlPanel.render();
let notes = 0; const off = loader.ndApi.subscribe(() => notes++);
A(loader).move("ub", 0);
console.log("loader order:", loader._ndmlPanel.items.map((i) => i.uid).join(","), "labels:", JSON.stringify(loader.ndApi.meta().labels), "notified:", notes > 0);
A(loader).setEnabled("ua", false);
console.log("loader meta:", JSON.stringify({ count: loader.ndApi.meta().count, labels: loader.ndApi.meta().labels }));
off();
const uidM = mod._ndmrPanel.state.picks[0].uid;
A(mod).setWeight(uidM, 3, "visual");
console.log("refmod weight:", JSON.parse(mod.widgets[0].value).picks[0].visual.w);
const r0 = JSON.parse(stack.widgets[0].value).rows[0].uid;
A(stack).setWeight(r0, 0.7); A(stack).setRole(r0, "subject", 2); A(stack).move(r0, 2);
console.log("refpack rows:", JSON.parse(stack.widgets[0].value).rows.map((r) => `${r.uid}:${r.role}:${r.role_id}:${r.weight}`).join(" "));
console.log("refpack meta groups:", JSON.stringify(stack.ndApi.meta().groups.map((g) => g.labels)));
const host = document.createElement("div"); document.body.append(host);
stack.ndApi.setTheme({ "--ndk-accent": "#ff0000" });
const win = stack.ndApi.openWindow("library", { host });
const modal = host.querySelector(".ndh3rl-modal");
console.log("library in host:", !!modal, "themed:", modal?.style.getPropertyValue("--ndk-accent"));
const w2 = loader.ndApi.openWindow("settings", { host, vars: { "--ndk-bg": "#123456" }, scale: 1.25 });
const modals = host.querySelectorAll(".ndh3rl-modal");
console.log("settings in host:", modals.length === 2, "themed:", modals[1]?.style.getPropertyValue("--ndk-bg"));
const ml = mod.ndApi.openWindow("library", { host, vars: { "--ndk-text": "#00ff00" } });
console.log("refmod library in host:", !!host.querySelector(".ndmr-overlay"), host.querySelector(".ndmr-overlay")?.style.getPropertyValue("--ndk-text"));
const cv = document.createElement("canvas");
console.log("paint returns:", typeof loader.ndApi.paint("ua", cv, 40, 40));
console.log("SMOKE OK");
process.exit(0);
