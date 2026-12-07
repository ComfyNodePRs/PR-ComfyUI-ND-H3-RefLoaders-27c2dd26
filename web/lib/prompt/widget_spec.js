// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// The STRING spec handed to ComfyWidgets.STRING for the ND_H3_MENTION_TEXT input.
//
// Frontends >= 1.2x pass custom widgets V1 data built as [type, specV2], so
// inputData[1] carries `type: "ND_H3_MENTION_TEXT"`, `name`, `isOptional`, ...
// Spreading it into ["STRING", opts] let `type` override "STRING" during the
// V1 -> V2 conversion, useStringWidget rejected it ("Invalid input data") and
// node creation aborted. Only plain STRING options are copied.
const KEEP = ["default", "placeholder", "dynamicPrompts", "tooltip", "defaultInput"];

export function stringSpecFrom(inputData) {
  const src = (Array.isArray(inputData) ? inputData[1] : inputData) || {};
  const opts = { multiline: true };
  for (const k of KEEP) if (src[k] !== undefined) opts[k] = src[k];
  if (typeof opts.default !== "string") opts.default = "";
  return ["STRING", opts];
}
