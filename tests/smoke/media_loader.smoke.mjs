// Optional DOM smoke test of the Media Loader panel (not part of npm test: needs jsdom).
// Usage: JSDOM=/path/to/node_modules/jsdom node tests/smoke/media_loader.smoke.mjs
// It builds a throwaway ComfyUI-like tree in a temp dir with stub app/api modules.
import { mkdtempSync, mkdirSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const { JSDOM } = await import(pathToFileURL(join(process.env.JSDOM || "jsdom", "lib/api.js")).href);
const root = mkdtempSync(join(tmpdir(), "ndh3rl-smoke-"));
mkdirSync(join(root, "scripts")); mkdirSync(join(root, "extensions"));
cpSync(fileURLToPath(new URL("../../web", import.meta.url)), join(root, "extensions/nd"), { recursive: true });
writeFileSync(join(root, "scripts/app.js"), `export const app = { exts: [], registerExtension(e) { this.exts.push(e); }, graph: { _nodes: [], links: {} },
  canvas: { setDirty() {}, ds: { scale: 1 } }, extensionManager: { setting: { get: () => undefined } } };
globalThis.app = app;`);
writeFileSync(join(root, "scripts/api.js"), `export const api = { apiURL: (p) => "/api" + p, fetchApi: async (p) => new Response(JSON.stringify(p.includes("token") ? { token: "t" } : { presets: [], names: [], categories: [] }), { status: 200 }), addEventListener() {} };`);
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "http://127.0.0.1:8188/" });
for (const k of ["window", "document", "HTMLElement", "Node", "Event", "CustomEvent", "localStorage", "getComputedStyle", "requestAnimationFrame", "MutationObserver", "ResizeObserver", "innerWidth", "innerHeight", "Image", "KeyboardEvent", "MouseEvent"]) {
  if (dom.window[k] !== undefined) { try { globalThis[k] = dom.window[k]; } catch (e) { Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true }); } }
}
globalThis.ResizeObserver ||= class { observe() {} disconnect() {} unobserve() {} };
const { app } = await import(pathToFileURL(join(root, "scripts/app.js")).href);
await import(pathToFileURL(join(root, "extensions/nd/ext_media_loader.js")).href);
const lib = await import(pathToFileURL(join(root, "extensions/nd/lib/media/loader_panel.js")).href);
const ext = app.exts[0];
function NodeType() {}
NodeType.prototype.computeSize = () => [660, 400];
await ext.beforeRegisterNodeDef(NodeType, { name: "NDH3MediaLoader" });
const node = new NodeType();
node.properties = {};
node.widgets = [{ name: "media_state", value: "" }];
const added = [];
node.addWidget = (type, name) => { added.push(`${type}:${name}`); return {}; };
node.addDOMWidget = (n, t, el) => { document.body.append(el); return { element: el }; };
node.setDirtyCanvas = () => {};
node.size = [660, 600];
node.onNodeCreated();
const p = node._ndmlPanel;
// 0.1.2 R2-4: no "Open loader…" / splitter buttons, and no actions for them
if (added.length) { console.error("FAIL: extra widgets", added); process.exit(1); }
if (node.ndApi.actions.open || node.ndApi.actions.addSplitter || node.ndApi.windows?.includes?.("loader")) { console.error("FAIL: loader/splitter actions remain"); process.exit(1); }
p.items = [
  { kind: "picture", name: "a.png", file: "nd_h3rl/media/a.png [input]", width: 100, height: 80 },
  { kind: "video", name: "v.mp4", file: "nd_h3rl/media/v.mp4 [input]", has_audio: true, audio_mode: "paired", duration: 3, width: 64, height: 64 },
  { kind: "audio", name: "s.wav", file: "nd_h3rl/media/s.wav [input]", duration: 2 },
];
p.commit();
console.log("state:", node.widgets[0].value.slice(0, 120));
console.log("arr:", p.root.querySelector(".ndml-layout")?.dataset.arrangement, "order:", p.root.querySelector(".ndml-order")?.textContent);
p.setLayout({ blocks: { video: false } });
console.log("arr2:", p.root.querySelector(".ndml-layout")?.dataset.arrangement, "badge:", p.root.querySelector(".ndml-hidden")?.textContent, "order:", p.root.querySelector(".ndml-order")?.textContent);
console.log("blocks in state:", JSON.parse(node.widgets[0].value).blocks);
console.log("ndApi:", node.ndApi.kind, JSON.stringify(node.ndApi.meta()));
const m = node.ndApi.actions.settings();
console.log("settings modal rows:", document.querySelectorAll(".ndml-setrow").length);
console.log("none allowed?", p.setLayout({ blocks: { pictures: false, audio: false } }));
const tm = new lib.TrimModal(p, p.items[1]);
console.log("trim modal:", !!tm.modal, "canMask:", tm.canMask, "mask tab:", !!tm.maskTab);
lib.videoMenu(p, p.items[1], { clientX: 5, clientY: 5, preventDefault() {}, stopPropagation() {} });
console.log("video menu entries:", document.querySelectorAll(".ndml-ctxitem").length);
const ce = lib.openCropEditor({ kind: "picture", name: "a.png", file: "nd_h3rl/media/a.png [input]", width: 100, height: 80 }, { onApply() {}, fitMode: "Pad", padColor: "#FFFFFF" });
console.log("crop editor:", !!ce);
console.log("SMOKE OK");
process.exit(0);
