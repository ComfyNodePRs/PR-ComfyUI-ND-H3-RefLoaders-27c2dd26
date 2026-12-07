// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Port of ndh3rl/refindex/weights.py (Fantastic expand_weight): 2.7 -> [1, 1, 0.7].
export const MAX_WEIGHT = 10;

const round4 = (x) => Math.round(x * 1e4) / 1e4;

export function expandStrengths(weight, cap = MAX_WEIGHT) {
  const w0 = Number(weight);
  if (!(w0 > 0) || !Number.isFinite(w0)) return [];
  const w = Math.min(cap, w0);
  const whole = Math.floor(w + 1e-9);
  const rem = round4(w - whole);
  const out = Array(whole).fill(1);
  if (rem > 1e-6) out.push(rem);
  return out;
}
