# Prehab weight entry: real loads, typed or stepped (design)

Date: 2026-12-07 · Size: small change · Approved by user in chat ("let's try it")

## Why
The user wants the Prehab tab to be "serious". The logged loads aren't real: the prone raises step in 0.5 kg, so the app showed and logged 1 kg, but the user loads dumbbells with 1.25 kg plates (a plate on each end, so the real step is 2.5 kg). Banded IR is a band, yet it logs kilograms. Every session also starts at 0 kg, so the user sets every weight again and can't see what they did last time.

## Goals
- Every load the app shows and logs is what's actually in the user's hand.
- A session opens at last session's load, so the user only changes it when it changes.
- Typing a weight is one tap away. Stepping uses the real 2.5 kg jump.

## Non-goals
- Pain scores, saving arm-position changes, autosave, scheduling, progress charts. These are separate items, not yet agreed.
- The gym (Today) tab's weight control.
- Modelling the user's equipment (bar weight, plate inventory). Typing makes that unnecessary.

## Anti-goals
- Logging a weight for an exercise that wasn't done that day.
- An input that loses or mangles what was typed ("6,1", a half-typed "6.", an accidental clear).

## Approaches considered
1. **Equipment-aware steps** (bar weight + plates, only buildable loads offered). Rejected: needs the bar weight and the user's kit, and breaks if they use a different dumbbell.
2. **Typed only.** Rejected on its own: typing between sets on a phone is slower than tapping.
3. **Typed + stepped + prefilled (chosen by user).** Opens at last session's load. Tap the number to type, or use the ± buttons at the real step.

## Design (as approved)
- **Prefill:** each loaded card opens at the most recent logged load for that exercise from a session dated **before today** (from `/api/prehab/history` `detail.weights`). A weight typed or stepped today overrides it.
- **"Last time" line:** "last time 6.1 kg · 6 Dec" under the card name, when a previous load exists.
- **Typing:** tap the number to get the decimal keypad. "6,1" is read as 6.1. Characters that aren't part of a number are ignored. The value commits on blur or Enter. If the field is empty on blur, it goes back to the previous value.
- **Steps:** ± is **2.5 kg** on the six Adham dumbbell exercises (prone HA, prone L, prone T, supine IR/ER, side-lying ER, scaption). Other loaded cards keep their current steps (back-ext L5 2.5, outer-hip drop set 0.5 ankle weight). Results are rounded to 2 decimals and never go below 0.
- **Label:** "kg in hand", meaning the whole dumbbell, bar included.
- **Banded IR @90°:** no kg. A "steps from anchor" counter instead (± 1, typed the same way).
- **What gets logged:** for every exercise with at least one set done, the effective load (today's value, or the prefill if untouched) goes into `detail.weights`. Exercises with no sets done log nothing, even if a prefill was shown.
- **Old entries** (0.5 to 2.5 kg) stay as they are and only serve as the first prefill. The user types over them.

## Builder's calls (mine, flagged)
- Banded IR's step count is stored in the existing `detail.weights` map under its own exercise id. The unit belongs to the exercise definition (`unit: "steps"`), so no backend or schema change is needed. No banded-IR kg values exist in the live log, so nothing old gets misread.
- The logic lives in pure functions in `lib/prehabSession.ts` (vitest has no DOM here), and the components stay thin.
- History is fetched with the existing limit of 30 sessions. An exercise not done in the last 30 sessions has no prefill.
