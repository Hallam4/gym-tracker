# Prehab: clear save feedback and a Finish that visibly does something

Short design, approved by Hallam 29 Dec 2026 (after a Designer G review of the first draft).

## Why

His words: "sometime its says save so much that when I click the finish button it's not clear its done anything."
Today every tick flips the pill under the clock "saving…" → "saved ✓", so he stops reading it; Finish only
flushes the queue, resets the clock and shows a grey 3 s toast, and the button never changes.

## Goals / non-goals

- Goal: after Finish he can see, without hunting, that the session is on the sheet (or exactly why not).
- Goal: the save pill stops being noise while logging.
- Non-goal: the main gym (Today) tab. Its duplicate-row risk on retry is known and left alone (his call, 29 Dec).
- Non-goal: haptics (`navigator.vibrate` does nothing on iPhone).
- Anti-goal: anything that makes him think Finish is needed to save. Saving stays automatic.

## Approaches

1. Bigger / longer toast. Rejected: still vanishes, can fire before the save lands.
2. Full-screen "saved" modal. Rejected: one more thing to dismiss.
3. **Picked: the Finish button turns into a receipt that stays all day**, plus a quiet pill.

## Design

- **Pill under the clock**: hidden unless something has gone unsent for over 20 s (grey "saving…" while a send
  is in flight with no failures, amber "not saved yet" after a failure). Hidden while the receipt shows.
  One `role="status"` node stays mounted so a pill appearing is announced.
- **Finish session**: disabled until the day is active (a ticked set or edited notes). Tap: records
  `finishedAt` + the clock's seconds on the day (gone when the day rolls over), flushes the queue, resets the
  clock (his July call), no toast. Focus moves to the receipt heading.
- **Receipt** (in place of the button, above Show Adham), updates live, stays all day:
  - Saved: "✓ Session saved" / "Rehab 7/7 · 21 sets · 32:10" / "On your sheet at 18:42" (time the queue last emptied).
  - Sending: "◌ Sending to your sheet…" / summary / "Already safe on this phone." After 8 s pending, adds
    "Server waking up, can take a minute."
  - Not sent: "! Saved on this phone only" / summary / "Sends by itself when Prehab is open with signal."
    (prefixed "You're offline." when offline) + [Try again] → "Trying…" while sending; if it fails again
    "Still not sent at 18:45."
- **Chip next to "this week x/3"** once finished today: green "✓ saved 18:42", grey "sending…", or amber
  "! not sent yet". On a new day with an earlier day still queued: amber "! Mon not sent yet".

## Calls made by the builder (not discussed)

- "21 sets" counts every ticked set that day (Adham's and other prehab). The time is hidden when the clock read 0.
- An edit after Finish reuses the "Sending to your sheet…" heading rather than a separate "Sending your change…".
- The last-saved time lives in its own localStorage key with its date, so it never shows on another day.
