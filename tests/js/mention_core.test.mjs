// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { number } from "../../web/lib/index/numbering.js";
import { tokenAtCaret, candidates, filterCandidates, insertCandidate, highlightSpans, mediaIds, rewriteMedia, nameToken, cardForMention }
  from "../../web/lib/prompt/mention_core.js";
import { placeBox, placeMenu } from "../../web/lib/prompt/mention_widget.js";

const plan = JSON.parse(readFileSync(new URL("../fixtures/numbering/01_plan_example.json", import.meta.url), "utf8")).description;

test("token at caret", () => {
  assert.deepEqual(tokenAtCaret("hi @Mo", 6), { start: 3, query: "Mo" });
  assert.deepEqual(tokenAtCaret("@Picture 2", 10), { start: 0, query: "Picture 2" });
  assert.equal(tokenAtCaret("mail a@b", 8), null);
  assert.equal(tokenAtCaret("@@x", 3), null);
  assert.equal(tokenAtCaret("@Hero runs", 10), null);
  assert.deepEqual(tokenAtCaret("(@Pack:[My p", 12), { start: 1, query: "Pack:[My p" });
});

test("candidates, filter and insert", () => {
  const ix = number(plan);
  const c = candidates(ix);
  const tokens = c.map((x) => x.token);
  assert.ok(tokens.includes("@Picture 1") && tokens.includes("@Mod:Hero") && tokens.includes("@Mod:Hero.voice"));
  assert.ok(tokens.includes("@Pack:Anna"));
  assert.equal(c.find((x) => x.token === "@Mod:Hero").tags, "<Picture 3> <Audio 3>");
  assert.equal(c.find((x) => x.token === "@Pack:Anna").tags, "<Character 1>");
  assert.deepEqual(filterCandidates(c, "her").map((x) => x.token), ["@Mod:Hero", "@Mod:Hero.look", "@Mod:Hero.voice"]);
  const tok = tokenAtCaret("A @her", 6);
  assert.deepEqual(insertCandidate("A @her", tok, 6, { token: "@Mod:Hero" }), { text: "A @Mod:Hero ", caret: 12 });
  assert.equal(nameToken("My pack"), "[My pack]");
});

test("hover card matches the @ list, including audio and pack channels", () => {
  const ix = number(plan);
  const previews = { "m:pic:u1": "/face.png", "refmod:Hero": "/hero.png", "refpack:Anna": "/anna.png" };
  const face = cardForMention("@Picture 1", ix, previews);
  assert.equal(face.title, "anna_face.png");
  assert.equal(face.preview, "/face.png");
  assert.equal(face.kind, "image");
  const rain = cardForMention("@Audio 2", ix, previews);
  assert.equal(rain.kind, "audio");
  assert.equal(rain.preview, null);
  assert.equal(rain.title, "rain.wav");
  const hero = cardForMention("@Mod:Hero", ix, previews);
  assert.equal(hero.preview, "/hero.png");
  assert.equal(hero.tags, "<Picture 3> <Audio 3>");
  const voice = cardForMention("@Mod:Hero.voice", ix, previews);
  assert.equal(voice.kind, "audio");
  assert.equal(voice.preview, null);
  assert.match(voice.tags, /^<Audio /);
  const lookPic = cardForMention("@Mod:Hero.picture", ix, previews);
  assert.equal(lookPic.kind, "image");
  assert.equal(lookPic.preview, "/hero.png");
  const anna = cardForMention("@Pack:Anna", ix, previews);
  assert.equal(anna.tags, "<Character 1>");
  assert.equal(anna.role, "character");
  assert.equal(anna.preview, "/anna.png");
  assert.equal(cardForMention("@Mod:Nope", ix, previews), null);
  assert.equal(cardForMention("@Mod:Hero.voice", ix, previews).token, "@Mod:Hero.voice");
});

test("the @ list stays off the line being typed", () => {
  const view = { width: 1200, height: 700 };
  const line = { left: 240, top: 280, bottom: 304 };
  const tall = placeMenu({ width: 480, height: 520 }, line, view);
  const covers = tall.top < line.bottom && tall.top + Math.min(520, tall.maxHeight || 520) > line.top;
  assert.equal(covers, false);
  const short = placeMenu({ width: 480, height: 120 }, line, view);
  assert.ok(short.top >= line.bottom);
  assert.equal(short.maxHeight, 0);
});

test("cards stay off the tag line", () => {
  const view = { width: 1200, height: 800 };
  const card = { width: 460, height: 140 };
  const below = placeBox(card, { left: 300, top: 180, bottom: 204 }, view);
  assert.ok(below.top >= 204, below.top);
  const above = placeBox(card, { left: 300, top: 700, bottom: 724 }, view);
  assert.ok(above.top + card.height <= 700, above.top);
});

test("highlight spans carry status", () => {
  const ix = number(plan);
  const s = highlightSpans("@Mod:Hero and @Mod:Nope", ix);
  assert.deepEqual(s.map((x) => [x.start, x.end, x.status]), [[0, 9, "ok"], [14, 23, "missing"]]);
});

test("media reorder rewrites mentions by id", () => {
  const ix = number(plan);
  const old = mediaIds(ix);
  const swapped = structuredClone(plan);
  swapped.media.pictures.reverse();
  const r = rewriteMedia("@Picture 1 in front of @Picture 2, @Video 1", old, number(swapped));
  assert.deepEqual(r, { text: "@Picture 2 in front of @Picture 1, @Video 1", changed: true });
  const gone = structuredClone(plan); gone.media.pictures = [plan.media.pictures[1]];
  assert.equal(rewriteMedia("@Picture 2 then @Picture 1", old, number(gone)).text, "@Picture 1 then anna_face.png");
});

test("RefMod previews come from the stack picks' preview stems (D11.11)", async () => {
  const { modPreviews } = await import("../../web/lib/prompt/mention_core.js");
  const got = modPreviews([[
    { name: "Hero", preview: "chars/Hero", visual: { file: "chars/Hero_visual.safetensors" }, audio: { file: "chars/Hero_audio.safetensors" } },
    { name: "Ghost", visual: { file: "Ghost_visual.safetensors" } },
    { name: "Voice", audio: { file: "v/Voice_audio.safetensors" } },
    { name: "none" },
  ]]);
  assert.deepEqual(got, { Hero: "chars/Hero", Ghost: "Ghost", Voice: "v/Voice" });
});
