# Backlog — K&N Lifts

Known issues, bugs, and planned work. Check here before starting new work.
Delegation prompts with full context live in **TASKS.md** (say "do #N" to execute).

---

## Active Tasks (see TASKS.md)

| # | Type | Name | Conflicts with |
|---|------|------|----------------|
| 1 | Bug | PR entry not saving | — |
| 2 | Feature | Measurements tracking expansion | — |
| 3 | Feature | Workout overview (zoom out) | #8 |
| 4 | Feature | Onboarding visual polish | #6 |
| 5 | Feature | Equipment filter in overview | — |
| 6 | Feature | Equipment onboarding (optional detail) | #4 |
| 7 | Feature | Add days to program | — |
| 8 | Feature | Remove start workout gate | #3 |
| 9 | Feature | Arms superset program | — |

---

## From Nick (5/9) — needs triage

- **Two-program structure (supplemental on off-days)** — "Can we make it to add two programmings to the same structure. Like add ROM to whichever program to supplement the off days." Schema implication: a user would have a primary program plus a secondary that fills off-days (e.g. ROM/recovery/mobility). Touches `userData.program`, `templateId`, day rotation, and program-picker UX. Spec before building.
- **Auto-progression based on prior-week completion** — "Estimating your weight increases based on successful completion of the week before."
  - ✅ Shipped (5/9): simple linear-progression hint chip — when `u.rp.enabled === false` and last session was a clean sweep at the prescribed reps, an "↑ Last week clean — N lbs · Apply" chip appears above the sets. Apply pre-fills all set weights for the exercise. Logic lives in `injectLinearProgressionHint` in `src/js/11-helpers.js`.
  - Still open: the richer RP engine (`src/js/25-rp-engine.js`) already provides smarter suggestions for users who opt in via onboarding's "Smart suggestions". Discoverability for the RP toggle is still a gap — consider adding a settings entry to flip it on after onboarding.
- **2k row training plan** — "Do you want to to add a 2k row training plan lol." New program template (cardio-focused). Would need a row-specific exercise library, distance/time-based progression model, and a place in `05-program-templates.js`. Soft suggestion, not urgent.

---

## Option B follow-ups (v21 — Program Library)

The v21 migration replaced the single-active-slot per-user with `u.programs[]` + `u.activeProgramId`. Library entries can be templates with different params, custom builds, or RP mesocycles, and switching between them is non-destructive. v1 deferred these:

- **Per-program history filtering UI.** Sessions are tagged with `session.programId` already (planted in v21 migration + `finishWorkout`), but no UI surfaces it yet. Add a filter chip on the history screen so a user can see "Conjugate only" or "Filly4 only" sessions.
- **Edit an existing custom program in place.** Today the builder always appends a new entry (decision #2). Add an "edit" affordance from the library row that re-opens the builder seeded with the existing entry's days/blocks/exercises.
- **Rename undo / delete undo.** Library rename + delete fire immediately. A soft-undo toast (5s) would prevent fat-finger losses.
- **Recompute meso state across non-active programs.** `recomputeMesocycleState` walks every entry now, but multi-RP-program users might hit edge cases when sessions belong to an archived entry. Worth checking once anyone actually carries two RP programs.

## RPT followups (7/22)

- **Save-back flow for session RPT conversions.** Mid-workout "Convert to reverse pyramid" is session-only by design (override on `draft.schemeOverrides`, dies at finish). If Kenny wants a converted exercise to stick, add a "keep in program" affordance — likely a post-finish prompt or a second menu item that also writes `ex.scheme` via `mutateDay`. Deliberately not built yet.

## Noticed during RPT work (7/22) — pre-existing, needs triage

- **Paper skin never shows the RP hint chip.** `injectRpHint` is only called from the chunky `renderSetsTable` (`10-render-workout.js`), which is dead under the unconditional paper skin. The linear-progression line was wired into `paperRenderSetsTable` on 11/24 (see Closed); the RP engine's line, for lifters who opted into it, still isn't.
- **Exercise-head spec overlaps long wrapped names.** In `.paper-exercise-head` / `.paper-focus-ex-head`, a 2–3-line handwritten name (e.g. "Smith Machine Squat") collides with the right-aligned target spec. Affects all specs, not just rpt.

## Noticed 11/19 — open

- **The time budget's cuts can be steep for compound lifts in later blocks.** For Upper B, a 30-minute target cuts Chin-Up rest from 150s to 45s, because any exercise outside the first working block counts as an accessory (tier 1, `generateAdjustmentCandidates` in `23a-time-budget.js`). The cut is listed on the card before Start, so it is visible and one tap undoes it, but the rule may want a floor for compounds. Not changed.

## Noticed 11/21 and 12/01 — open

- **The stats box's VOL counts only numbers the lifter typed.** `calcLiveStats` (`08-input-draft.js`) reads each done set's `w` and `r` inputs, but Log set stores only the set's status, so a set logged at its prefilled weight and reps adds 0: walked 12/01, "VOL 0" after two sets of Back Squat at 135 x 6. Since 12/01 the box sits at the end of the workout, not over the bar, so it is seen less, but the number is still wrong where it shows.

## Noticed 11/24 — open

- **The rows print "lb" for every lifter.** `paperRenderSetsTable` writes `${curW} lb` regardless of `state.unit`; the bar and the progression line say kg for a kg lifter. Not walked with a kg persona yet.
- **Two reps defaults still put last session first:** the after-the-fact log sheets (`09a-timeline-strip.js`, `09b-paper-log-sets.js`) and one-off workouts (`23-adhoc-workout.js`). Program sessions use `setRepsDefault` since 11/24.

- **Old sessions keep PR counts from the old rule.** Since 2026-12-05 Finish counts a new best once (F62, closed below); sessions saved before then keep `prCount` and `isPR` as stored, until any past-session edit runs `recomputeAllIsPR`, which recounts every session. The Log's 30-day PR tile corrects itself as they age out. A one-time recount would rewrite stored data, so it is Kenny's call.

## Noticed 12/20 — open

- **A ticked box starts no rest unless the session clock runs.** Log set always starts the set's rest countdown (`24-paper-render.js`, the bar's log handler), but ticking a set's box or swiping it done starts it only when `state.workoutStartedAt` is set (Auto timer on, or a newcomer's first workout). With the default settings a lifter who ticks boxes sees "REST 2:30" and no countdown; the 12/20 cold read asked whether a rest had started.

## Noticed 12/17 — open

- **Old sessions keep RPE 7 on every set.** Since 12/17 only a rating the lifter gives is saved (director F45, closed below); sessions saved before then carry the 7 the app filled in, and nothing can tell a chosen 7 from a filled one. Clearing them would rewrite stored logs, so it stays as is unless Kenny asks.

## Noticed 12/15 — open

- **A first-time weight is the library's, not the lifter's.** Since 12/15 a lift the lifter has never logged says so above its sets ("The app's starting guess is 115 lb: the 45 lb bar and 35 on each side", director F8, `paperFirstWeightText` in `24-paper-render.js`). The number itself is still the library's `defaultWeight` for every lifter, beginner or not, and the cold reads still ask whether 115 for 10 is sensible for someone who has never front squatted. Whether a newcomer's first barbell lift should start lighter was put to Kenny (director memo 2026-12-15); it closed on its default, no change, on 12/20, and starting beginners at the empty bar is still open to him.
- **A kg lifter gets pound defaults.** `defaultWeight` is in pounds and nothing converts it, so a never-logged Front Squat reads "115 lb" in the row and "115 kg" in the bar for a kg lifter. The F8 line stays out in kg for that reason.

## Noticed 12/13 — open

- **Only warm-ups say how.** Since 12/13 a warm-up move the lifter has never logged shows a written cue under its name (director F77, `cue` in `01-exercise-library.js`, `paperHowToLine` in `24-paper-render.js`). The 29 cooldown moves and every working lift still have only the video, two taps deep in the ⋯ menu. Form cues for loaded lifts carry more risk than a warm-up line; write them with care if they're added.
- **The ⋯ menu on a warm-up move is a full editor.** It offers "Convert to reverse pyramid", sets, reps, rest and tempo steppers, rename, move and remove for an ankle mobility drill; a cold read looking for how to do the move found the video at the top and everything else as things it could change by accident.

## Noticed 12/10 — open

- **Timed sets: what's left after the 12/12 timer.** The bar times an unloaded timed set (director F75), but a weighted timed set, a one-off workout's timed set and distance sets get no timer, and the review sheet and volume still treat seconds and metres as reps (director F71).

## Closed

- ~~**One touch on a set's checkbox ticked the wrong sets.**~~ Fixed 2026-12-20 (Director F82). The box ticked on a passive `touchend` in `paperWireSetRow` (`24-paper-render.js`), which couldn't cancel the browser's follow-up click. The tick redrew the list, and the click landed on whatever box was then under the finger: the same set's fresh box, so the touch ticked and unticked and looked dead, or, when the rows had moved up (the progression line goes after the first log), the next set's. In WebKit at phone size, four touches on a lift's four boxes left two ticked, and the session saved two of the four sets lifted, one of them ticked before it was lifted. The box now uses the same pattern as the 11/26 fix in `paperWireNumberTap`: a non-passive `touchend` that cancels the click, ignores a touch that moved (a scroll), and leaves a swipe to the row. Guarded by a jsdom test in `test-v3.js` ("set box: ...") and a WebKit real-touch test in `e2e/personas.spec.js` ("a touch on each set's box ..."), which fail on the old build.

- ~~**Every set was saved at RPE 7, and a touch on the 7 opened the reps editor.**~~ Fixed 2026-12-17 (Director F45). Rows showed `getInput(pkey, 7)`, and `finishWorkout`, `completeCurrentBlock`, `toggleBlockComplete` and `finishAdhocWorkout` filled 7 into every set the lifter hadn't rated, so a session logged with Log set alone saved 7 on all of its sets, warm-ups and `noRpe` stretches included, and the review sheet read "@7" on each. `openInlineEditor` had no RPE branch, so a touch on the row's 7 opened "Reps" at last session's reps, with the MENU note (z-index 100) drawn over the editor (58/59). Now an unrated row reads "RPE —", only a rating the lifter gives is saved (`null` otherwise, the shape the log sheets and CSV import already write), the touch opens an RPE picker (6 to 10, blank until picked), the pencil's editor preselects no bubble, and in paper the editor sits above the note. Old sessions keep their 7s (see above). Guarded by three jsdom tests in `test-v3.js` ("RPE: ...") and a WebKit real-touch test in `e2e/personas.spec.js` ("RPE reads — ..."), which fail on the old build.

- ~~**A first workout landed on an untitled warm-up list.**~~ Fixed 2026-12-10 (Director F68). A newcomer's first workout runs the session clock, whose pace line pushed the first set 7px into the bar's 12px clearance, so the list's follow (`paperFollowActiveRow`) jumped 483px and put the warm-up at the top, with the day's name 416px above the screen. The follow now takes the smallest move that clears the bar when that keeps the day's name on screen, and acts as before otherwise. The name also stops short of the fixed MENU note, which hid "+" in "Squat + Bench" and the "l" in "Upper B — Vertical". Guarded by the WebKit cold-open test in `e2e/personas.spec.js`, which fails on the old build at each part.
- ~~**The session review sheet's saved numbers were near-white on cream.**~~ Fixed 2026-12-08 (Director F63). In the sheet a "Completed today" card opens, each set's weight × reps used the base rule `.sr-set-val { color: var(--text) }`, the old dark theme's near-white, over the paper rule that inks its row; the Notes section had no paper rules at all. Measured on the walk (`director/tools/f63-gen.js`, cream): 28 of 106 lines under 2:1 (every saved set at 1.04:1, and the note text), plus the Notes label and block name at 2.65:1. In paper the set takes its row's ink and the notes use paper ink and type; dark was readable before and stays so. Guarded by a WebKit contrast test in `e2e/personas.spec.js` ("review sheet"), which fails on the old build.
- ~~**A session at last week's weights can count as "10 PRs".**~~ Fixed 2026-12-05 (Director F62). `finishWorkout` and `finishAdhocWorkout` compared every set with the best from earlier sessions but never raised that best within the session, so every set of a lift that beat history was marked PR: four sets at one new weight were four PRs. On a program that rotates lifts weekly, each lift done for the first time counted once per set, so a day at last week's weights read "10 PRs" and the Log's tile 167 over 30 days. The app's own recount (`recomputeAllIsPR`, run on any past-session edit) already counted the first set only, so a session's count changed after an unrelated edit. Both finish paths now raise the running best as they go, and the one-off finish uses manual PRs as the floor, as the other two do. Nothing stored changes shape and old sessions are untouched. Guarded by two jsdom tests in `test-v3.js` ("PRs: ..."), which fail on the old build.

- ~~**Streak chip, start quote card, trophy toast.**~~ Removed 2026-12-03 (Director F6, Kenny's streak memo A of 2026-11-12). The flame "N streak" chip above the week strip and the Log's "Streak N days" tile are gone (`getTrainingStreak` stays, unused by the screens); Start no longer shows a random quote over the first exercise; Finish shows the same plain "✓ Saved N sets from your workout" line as Save & exit, with no trophy, "Superset Complete!" or PR count. Nothing stored changed. Guarded by a jsdom test in `test-v3.js` ("quiet: ..."), which fails on the old build.
- ~~**With the session clock running, the stats box drew over the bottom bar.**~~ Fixed 2026-12-01 (Director F57). The VOL / SETS / PRS / ELAPSED box was `position: sticky; bottom: 68px`, sized for the old 68px nav; the paper action bar is about 160px tall, so whenever `state.workoutStartedAt` was set (Auto timer on, or a newcomer's first workout) the box printed across the bar's Rest, Weight, Swap and Log set on every set. In paper it is now static and sits in the page at the end of the workout, below the bar. Guarded by a WebKit real-tap test in `e2e/personas.spec.js` (list view after Start and three logs, then the focus view), which fails on the old build.
- ~~**First-time setup asked thirteen questions before the first set.**~~ Fixed 2026-12-06 (Director F7b, Kenny's onboarding memo B). A first run asks experience, days per week, session length and equipment, then the name (`OB_FIRST_RUN_STEPS` in `23-onboarding.js`); every other question is asked from Settings, "Update Training Profile", which still runs them all. Unasked answers stay unset, so `getRecommendedTemplate` and `getUserProfile` use their existing defaults (goal General Fitness, body goal muscle, tailoring "skip", age 30 to 40). A jsdom test drives all 180 combinations of the four answers and checks the built program equals what the old flow built from those defaults; another boots a fully answered pre-change store and checks the stored answers and programs are unchanged. Consequence to watch: an intermediate or advanced newcomer who would have picked Strength or Hypertrophy now starts on the General Fitness pick for their days (for example at 4 days, Strength + Conditioning rather than the powerlifting program) until they update the profile. Smart suggestions can now only be switched on from Settings (see the RP discoverability note above).
- ~~**First-time setup was unreadable on paper, then a tour started itself over the first workout.**~~ Fixed 2026-11-29 (Director F7a). Onboarding and the tour read the old dark theme's `--text` (#eef1f7) and `--bg-card` on the paper skin's cream, so every heading measured about 1.04:1 and a selected chip's white label sat on a faint orange wash. Inside both overlays the paper skin now points those tokens at paper ink (`styles.css`, after the onboarding overlay rule); selected options and chips use the highlighter wash with an ink edge; Continue is the red stamp. "Let's Go" no longer calls `startTutorial()`. The tour itself still describes the pre-paper screens and has no way in from the paper menu (the header ? is hidden in paper); left for Kenny. Guarded by a jsdom test in `test-v3.js` and a WebKit contrast and real-tap test in `e2e/personas.spec.js`, both failing on the old build.
- ~~**On a phone, tapping a set's weight, reps or RPE does nothing.**~~ Fixed 2026-11-26 (Director F46): `paperWireNumberTap` (`24-paper-render.js`) cancels the follow-up click on a touch, and a touch that moved opens nothing; used by workout rows and the past-session editor. Picking a pill closes the editor and redraws, so the bar names the new number. The paper skin's `[class*="inline-edit"]` rule had also painted the backdrop opaque (the workout vanished behind the editor) and boxed every part; only the popover is framed now.

- ~~Sets prefilled last session's reps, not the plan's, and the progression line was never drawn in paper~~ — fixed 11/24. In a week where the plan moved a lift's reps (Upper/Lower week 3: Back Squat 4 x 8 to 4 x 6, "Heavier. Fewer reps."), every row and the bar showed last session's 8, so following the lead saved 135 x 8 four times (walked 11/24); logging the plan's 6 took 16 extra taps through the pencil. `setRepsDefault` (`11-helpers.js`) now puts today's plan first everywhere a program session fills reps: rows, the bar, the set and inline editors, block complete and Finish. A draft begun before this build has no `draft.repsFrom` and keeps the old rule until it ends, so a set logged under it keeps the reps it showed; drafts made since carry `repsFrom: "plan"` (optional field, read with a default, no migration). `injectLinearProgressionHint` is now drawn in paper ("All clean at 135 · try 140 lb · Apply", never on an rpt lift), its Apply no longer writes a set already logged or skipped and no longer raises a toast, and the line goes once a set of the lift is logged. Guarded by three tests in `test-v3.js` and a WebKit real-tap test in `e2e/personas.spec.js`, all failing on the old build.
- ~~The bottom bar didn't name the lift or its reps, and the list never followed the set being logged~~ — fixed 11/22. In list view the bar said only "set 1 of 4" and the page stayed at the top, so after Start and after every log the set being logged sat under the bar or below the fold (walked 11/22: 0 of 10 logs left the next set on screen; Back Squat's first working set logged with the finished Row warm-up showing). The bar now names the lift and the reps its row shows (`paperBarSetLabel`, also in focus view and the one-off bar), and list view scrolls the lift's name and the active set into view whenever the active set changes (`paperFollowActiveRow`), never on a tap that leaves it in place. Guarded by three tests in `test-v3.js` and a WebKit real-tap test in `e2e/personas.spec.js`, all failing on the old build. Still open: the reps shown are last session's, not the plan's (director map F5).
- ~~The pace trim wrote the trimmed day into the stored program~~ — fixed 11/21 (Kenny's call, 11/16). `trimSession()` now holds today's day on the draft (`draft.sessionDay`) before its first cut, the same way an "adjust time" start does, so `mutateDay` and Undo work on that copy and the stored program is never written; the held day ends with the draft. It only holds on a draft that already belongs to today, and never calls `ensureDraft()`, which would replace another day's draft. Once a session is trimmed, later edits in that session (add a set, swap) last for that session only, as in an adjusted session. The toast now says the trim is for today. Guarded by four tests in `test-v3.js` (three fail on the old build) and a WebKit real-tap test in `e2e/personas.spec.js`.

- ~~"Adjust time" on the day card never opened in paper, and "Start adjusted" rewrote the stored program~~ — fixed 11/19 (Kenny chose memo B on 11/16). The panel now opens (the paper card sets the grid row to `1fr`) with 30 and 45 quick picks under the stepper, lists its cuts in paper type, and moves its Start onto the card's own Start stamp ("Start ~33 min"), so the card has one Start and it does what the time line says. The card's Sets, Blocks and Est. follow the cut, a tap anywhere on the card does what the stamp does, and closing the panel puts the plan back. The cut day rides on the draft as `draft.sessionDay`: `getCurrentDay()`, `mutateDay()`, the two remove-set handlers and today's cooldown read and write it, `finishWorkout()` saves it, and clearing the draft drops it. The stored program is never written. A planned Start drops a held cut day while nothing is logged; once a set is logged, reopening keeps it. Drafts saved before this have no `sessionDay` and run the stored day as always (no migration, the same pattern as `draft.schemeOverrides`). `startFirstWorkout()` is unchanged by request. Guarded by five tests in `test-v3.js` and a WebKit real-tap test in `e2e/personas.spec.js`.

- ~~The action bar's weight stepper and Swap could change a logged set~~ — fixed 11/17. With nothing left to log (a block done in focus view, or the whole day done in either view, or a one-off workout done), the bar kept its stepper and Swap aimed at set 1 of a block already logged. In focus view, after "A done · next: B", a "+" meant for the next lift rewrote A's first set: walked, Back Squat lifted at 135 saved as 140 and flagged a PR. The bar now draws the stepper and Swap only while a set is left to log; the stamp holds the right edge. Guarded by three tests in `test-v3.js` and a WebKit tap test in `e2e/personas.spec.js`.
- ~~No visible Start on the returning open~~ — fixed 11/14. The only Start sat inside the collapsed "adjust time" panel (above), so the unmarked card was the only way in. The hero card now carries a red "Start workout" stamp beside "adjust time", on the first screen at 390x844, and it starts the day as planned, like the card tap. The card's default time target now rounds up, so its time line matches its Est. figure. The WebKit persona suite now taps Start for real instead of `element.click()`, which is how the gate missed this for six months.
- ~~Focus-view action bar says "workout complete · N/M" when only the block is complete~~ — fixed 11/12. Worse than the label: the stamp became Finish, and Finish runs `finishWorkout()` with untouched sets auto-completed, so one tap after a single block saved the whole day as lifted. The bar now offers Finish only when every set of the day is done; otherwise the stamp reads "Next: B" and moves focus to the next block with sets left. Guarded by three tests in `test-v3.js` and a WebKit tap test in `e2e/personas.spec.js`.

- ~~`allocatePhases` drops `loadingPhase`~~ — fixed 8/8. `phaseConfig` entries may set `loadingPhase` to map a display phase name onto a real `LOADING` key ("5s Week" → `Accumulation`), but `allocatePhases` rebuilt each phase without copying it through, so `getLoading` fell back to `scheme.Deload` and 18 of 29 programs served deload prescriptions for ~75% of their length (worst: gvt4 at 6×10 instead of its signature 10×10; wendler4's 5s/3s/1s weeks all at `40/50/60%`). This was the root cause of the earlier "rpt3 week 1 reads odd" note. No migration needed — `entry.program` holds only the current week and is regenerated by `advanceWeek`, so users pick up correct loading at their next week boundary without their in-progress week changing under them. Guarded by two tests in `test-v3.js`.
- ~~Day-of-week selector~~ — already implemented (onboarding step 6, `selectedDays`)
- ~~Auto-fill previous weights~~ — already implemented (`getLastSetsFor()` pre-fills inputs)
- ~~Two-program structure (supplemental on off-days)~~ — addressed (broader than asked): v21 ships a full **program library** (`u.programs[]` + `u.activeProgramId`). Each program keeps its own week, day rotation, draft, schedule, and RP state. Switching between them in Settings (or the header chip when ≥2 are present) is non-destructive. See `src/js/06d-active-program.js` for the accessor layer.

---

## Tabled

- **AI workout suggestions** — needs product definition
- **AI tracker** — unclear intent, parked
