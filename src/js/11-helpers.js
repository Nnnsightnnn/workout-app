// ============================================================
// HELPERS
// ============================================================
function getLastSetsFor(exId) {
  const u = userData();
  for (let i = u.sessions.length - 1; i >= 0; i--) {
    const sets = u.sessions[i].sets.filter(s => s.exId === exId);
    if (sets.length) return sets;
  }
  return [];
}

// Returns the sets for a given exercise from the most recent session of a specific day.
// Used to show "last time you did this workout day" per-exercise.
function getPrevDaySetsFor(dayId, exId) {
  const u = userData();
  for (let i = u.sessions.length - 1; i >= 0; i--) {
    if (u.sessions[i].dayId !== dayId) continue;
    const sets = u.sessions[i].sets.filter(s => s.exId === exId);
    if (sets.length) return sets;
  }
  return [];
}

// ============================================================
// SET REPS DEFAULT
// ------------------------------------------------------------
// The reps a set shows before the lifter changes them, which is also what
// Log set and Finish record. Today's plan comes first: a periodized week
// can move a lift from 4 x 8 to 4 x 6 ("Heavier. Fewer reps."), and last
// session's 8 used to be logged against a plan of 6. Last session's reps
// are the fallback when the plan names none.
// A draft begun before this rule has no repsFrom (see newDraft); it keeps
// the old rule, last session first, until it ends, so a set logged under
// it still reads what the lifter saw when they logged it.
// Pass `draft` when holding a private copy (finishWorkout); otherwise the
// stored draft for today is read.
// ============================================================
function setRepsDefault(ex, lastSet, draft) {
  const d = (draft !== undefined) ? draft
    : (typeof getDraft === "function" ? getDraft() : null);
  const fromPlan = !d || d.repsFrom === "plan";
  if (fromPlan && Number(ex && ex.reps) > 0) return ex.reps;
  return lastSet?.reps ?? ex.reps;
}

// ============================================================
// LINEAR-PROGRESSION HINT
// ------------------------------------------------------------
// Simple, deterministic progression suggestion for users who
// have NOT opted into the full RP engine (u.rp.enabled === false).
// Rule: if last session for this exercise was a "clean sweep" —
// every prescribed set logged at the same weight with reps >=
// today's prescription — surface a chip suggesting a +5 lbs (or
// +2.5 kg) bump. One Apply button pre-fills all set weights for
// the current exercise.
// ============================================================
function injectLinearProgressionHint(wrap, ex, block, ei) {
  if (typeof userData !== "function") return;
  const u = userData();
  if (!u) return;
  // Defer to the RP engine when the user has opted into it (avoids
  // duplicate suggestions stacked on top of each other).
  const _ap = activeProgramOf(u);
  if (_ap && _ap.rp && _ap.rp.enabled) return;

  const exId = (ex && (ex.exId || ex.name)) || null;
  if (!exId) return;
  const lib = (typeof LIB_BY_ID !== "undefined" && LIB_BY_ID[exId]) || ex;

  // Skip prescriptions where "+5 lbs" doesn't apply.
  if (ex.isWarmup || ex.isTime || ex.isDistance) return;
  // Pure bodyweight (no added load) — no plate to add.
  if (lib.bodyweight && !(lib.defaultWeight || 0)) return;

  const lastSets = getLastSetsFor(exId);
  if (!lastSets.length) return;

  const numSets = ex.sets || 3;
  const prescribedReps = Number(ex.reps) || 8;
  const lastWeight = Number(lastSets[0].weight) || 0;
  if (lastWeight <= 0) return;

  // Clean sweep: at least the prescribed number of sets logged,
  // all at the same weight, all reps >= today's prescribed reps.
  const cleanSweep = lastSets.length >= numSets &&
    lastSets.every(s => Number(s.weight) === lastWeight && (Number(s.reps) || 0) >= prescribedReps);
  if (!cleanSweep) return;

  // The guess is for the lift's first set: the offer stands until the lifter
  // has gone heavier themselves, has said set 1 fell short of the plan's
  // reps (Apply would then save those reps at a weight they didn't lift), or
  // has logged or skipped any set of the lift.
  const set1 = (f, def) => (typeof inputKey === "function")
    ? Number(getInput(inputKey(block.id, ei, 0, f), def)) : def;
  const statusOf = s => (typeof inputKey === "function")
    ? getInput(inputKey(block.id, ei, s, "status"), null) : null;
  let open = set1("w", lastWeight) <= lastWeight && set1("r", prescribedReps) >= prescribedReps;
  for (let s = 0; s < numSets; s++) {
    const st = statusOf(s);
    if (st === "done" || st === "skipped") open = false;
  }

  const newWeight = lastWeight + (state.unit === "lbs" ? 5 : 2.5);
  wrap.insertBefore(buildProgressionLine("All clean last time", newWeight, open, () => {
    if (typeof inputKey !== "function" || typeof saveInput !== "function") return;
    // Never rewrite a set already logged or skipped (the same rule as the
    // bar's stepper since F19).
    for (let s = 0; s < numSets; s++) {
      const st = statusOf(s);
      if (st === "done" || st === "skipped") continue;
      saveInput(inputKey(block.id, ei, s, "w"), newWeight);
    }
    if (navigator.vibrate) navigator.vibrate(10);
    // No toast: the rows and the bar change to the new weight where the
    // lifter is looking; a toast at the top of the screen was out of sight.
    if (typeof renderWorkoutScreen === "function") renderWorkoutScreen();
  }), wrap.firstChild);
}

// The line over a lift's sets, shared by straight sets and reverse pyramid:
// what happened last time, and while `open`, the heavier weight with Apply.
// It says "last time" because without it four readers of four took "All clean
// at 140 · try 145" as a verdict on the set they had just missed (F88).
// Once the offer is over the line is hidden, not removed: when it went,
// every row jumped up 49px under the thumb and a second touch on box 1
// ticked set 2 (F87). Left showing "All clean last time", two readers of
// two called it old news that could be about the set they had just missed.
function buildProgressionLine(fact, newWeight, open, onApply) {
  const chip = document.createElement("div");
  chip.className = "lp-hint-chip" + (open ? "" : " is-settled");
  chip.innerHTML =
    '<span class="lp-hint-icon">&uarr;</span>' +
    '<span class="lp-hint-text"><span class="lp-hint-label">' + fact + ' &middot; try</span>' +
    ' <strong>' + newWeight + ' ' + (state.unit === "kg" ? "kg" : "lb") + '</strong></span>' +
    '<button class="lp-hint-apply" type="button"' + (open ? "" : " disabled") + '>Apply</button>';
  chip.querySelector(".lp-hint-apply").addEventListener("click", (e) => {
    e.stopPropagation();
    if (open) onApply();
  });
  return chip;
}

// ============================================================
// THE PLAN'S NOTE AFTER A SHORT SET (director F90, 2027-01-02)
// ------------------------------------------------------------
// A week's note can say to go up ("Heavier. Fewer reps."). That is advice
// for picking the weight, and once a logged set has missed the plan's reps
// it is wrong: it stood over set 2 telling a lifter who had just got 4 of 6
// to add weight. From then on those words come off the page for that lift.
// Kenny's memo of 2026-12-27, default A: the app suggests no lighter weight.
//
// Exact sentences from the LOADING table (04e), so a note a lifter wrote is
// never cut. Longer ones first, since the first match is the one taken out.
// Left alone on purpose: reverse pyramid notes (they describe the top set,
// and the later sets follow what was lifted), and mn1h3 and jacklete4,
// whose notes hold a rep range in words while `reps` holds one number, so a
// set inside their plan would read as a miss.
// ============================================================
const GO_HEAVIER_NOTES = [
  "T2: Same or slightly heavier.",
  "Same tempo, slightly heavier.",
  "T2: Heavier, fewer reps.",
  "Heavier doubles. Grind.",
  "Heavier, fewer reps.",
  "Heavier. Fewer reps.",
  "Heavier tempo.",
  "Heavier power.",
  "Slight increase.",
  "Heavier."
];

// Has a logged set of this lift missed the plan's reps today?
function liftFellShort(block, ex, ei) {
  const plan = Number(ex && ex.reps);
  if (!(plan > 0)) return false;
  if (typeof rptEffectiveScheme === "function" && rptEffectiveScheme(block, ex, ei)) return false;
  const last = getLastSetsFor(ex.exId || ex.name);
  for (let s = 0; s < (ex.sets || 3); s++) {
    if (getInput(inputKey(block.id, ei, s, "status"), null) !== "done") continue;
    const def = setRepsDefault(ex, last[s] || last[last.length - 1]);
    if (Number(getInput(inputKey(block.id, ei, s, "r"), def)) < plan) return true;
  }
  return false;
}

// The note as { kept, spent }: what still holds, and the words that no
// longer do ("" when nothing is spent).
function planNoteParts(block, ex, ei) {
  const note = String(ex.notes || "");
  const spent = GO_HEAVIER_NOTES.find(n => note.includes(n));
  if (!spent || !liftFellShort(block, ex, ei)) return { kept: note, spent: "" };
  return { kept: note.replace(spent, "").replace(/\s+/g, " ").trim(), spent };
}
