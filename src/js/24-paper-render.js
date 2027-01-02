// ============================================================
// PAPER RENDER — flat-notepad DOM for the Lift screen
// ============================================================
// Replaces renderBlock / renderExercise / renderSetsTable when
// paper skin is active. Produces the design's flat layout —
// no cards, no chips, just SupersetLabel + indented set rows.
// Wires the same handlers as wireChip so editing/logging still works.

function paperRenderBlock(day, block, bi) {
  const wrap = document.createElement("div");
  wrap.className = "paper-block";
  wrap.dataset.bi = bi;
  const isSuperset = block.exercises.length > 1;
  const blockMin = (typeof estimateBlockSec === "function")
    ? Math.round(estimateBlockSec(block) / 60) : null;

  // SupersetLabel: "A · STRENGTH" left, "REST 2:00" right
  const label = document.createElement("div");
  label.className = "paper-superset-label";
  const blockRestSec = (block.exercises[0] && block.exercises[0].rest) || 90;
  const blockHasRest = !!(block.exercises[0] && block.exercises[0].rest);
  const restStr = blockHasRest
    ? "rest " + (typeof formatRest === "function" ? formatRest(blockRestSec) : blockRestSec)
    : (blockMin ? `~${blockMin} min` : "rest");
  label.innerHTML = `
    <span class="paper-superset-id">${block.letter} &middot; ${block.name}${isSuperset ? " (superset)" : ""}<span class="paper-superset-cue" aria-hidden="true">tap to focus &rarr;</span></span>
    <button class="paper-superset-rest paper-superset-rest-btn" aria-label="Open rest timer">${restStr}</button>
    <button class="paper-block-menu" aria-label="Block menu">&middot;&middot;&middot;</button>
  `;
  // Whole superset header is tappable → opens focus view.
  label.setAttribute("role", "button");
  label.setAttribute("tabindex", "0");
  label.title = "Tap to focus on this block";
  label.addEventListener("click", (e) => {
    if (e.target.closest("button, input, [contenteditable]")) return;
    state.workoutView = "focus";
    state.focusBlockIdx = bi;
    state.focusExIdx = 0;
    if (typeof renderWorkoutScreen === "function") renderWorkoutScreen();
  });
  const menuBtn = label.querySelector(".paper-block-menu");
  menuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (typeof openBlockMenu === "function") openBlockMenu(block, bi);
  });
  const restBtnEl = label.querySelector(".paper-superset-rest-btn");
  if (restBtnEl) {
    restBtnEl.addEventListener("click", (e) => {
      e.stopPropagation();
      if (typeof openStandaloneTimer === "function") openStandaloneTimer(blockRestSec);
      if (navigator.vibrate) navigator.vibrate(10);
    });
  }
  wrap.appendChild(label);

  // Optional block-level note input — keep as a paper-style single line
  const noteKey = `${block.id}|__note`;
  const noteVal = (typeof getInput === "function") ? getInput(noteKey, "") : "";
  if (noteVal || true) {
    const noteRow = document.createElement("div");
    noteRow.className = "paper-block-note";
    noteRow.innerHTML = `<input type="text" placeholder="add a note…" value="${(noteVal || "").replace(/"/g, "&quot;")}">`;
    const input = noteRow.querySelector("input");
    input.addEventListener("click", e => e.stopPropagation());
    input.addEventListener("change", () => {
      if (typeof saveInput === "function") saveInput(noteKey, input.value);
    });
    wrap.appendChild(noteRow);
  }

  // Each exercise rendered as a flat ExerciseBlock
  block.exercises.forEach((ex, ei) => {
    wrap.appendChild(paperRenderExercise(day, block, ex, bi, ei, isSuperset));
  });

  // Add-exercise affordance — handwritten, no box
  const addEx = document.createElement("button");
  addEx.className = "paper-add-ex";
  addEx.textContent = "+ add exercise";
  addEx.addEventListener("click", () => {
    if (typeof openLibrary === "function") openLibrary(block.id);
  });
  wrap.appendChild(addEx);

  return wrap;
}

// ============================================================
// HOW-TO LINE (director F77, 2026-12-13)
// ------------------------------------------------------------
// A newcomer's warm-up is full of names they have never heard
// ("Knee-to-Wall Ankle Mob", "Fire Hydrant"). The only how-to was a
// video link two taps deep in the exercise menu, among the editing
// controls. A move whose library entry carries a written cue shows it
// under its name until the lifter has a logged set of it, read from
// their own history; after that the line is gone for good. "each side"
// comes from the library's perSide flag, so "5 reps" reads per side.
// Working lifts since 2026-12-29 (F80): programs rotate lifts, so a regular
// meets a name like "Nordic Curl" or "Zercher Carry" mid-session too. A lift's
// line says what it is and what it needs, not how to do it well. A lift with
// no cue has a name that says it already (Bench Press, Push-Up).
function paperHowToCue(ex) {
  if (!ex || !ex.exId || typeof LIB_BY_ID === "undefined") return null;
  const lib = LIB_BY_ID[ex.exId];
  if (!lib || !lib.cue) return null;
  if (typeof getLastSetsFor === "function" && getLastSetsFor(ex.exId).length) return null;
  return lib.cue.replace(/\.$/, "") + (lib.perSide ? ", each side." : ".");
}
function paperHowToLine(ex) {
  const cue = paperHowToCue(ex);
  if (!cue) return null;
  const line = document.createElement("div");
  line.className = "paper-ex-howto";
  line.innerHTML = `<span class="paper-ex-howto-label">how</span> <span class="paper-ex-howto-text">${escapeHtml(cue)}</span>`;
  return line;
}

// The plan's note for a lift, in both views. Words a short set has made
// wrong (planNoteParts, F90) are hidden but keep their space, so the rows
// below don't move under the thumb that just logged (F87). They go last, so
// what still holds reads from the arrow with no gap.
function paperPlanNote(block, ex, ei, className) {
  const { kept, spent } = planNoteParts(block, ex, ei);
  const el = document.createElement("div");
  el.className = className + (spent && !kept ? " is-spent" : "");
  const hidden = spent ? ` <span class="is-spent">${escapeHtml(spent)}</span>` : "";
  el.innerHTML = paperMarginNote(escapeHtml(kept) + hidden, PAPER.inkRed);
  return el;
}

// ============================================================
// THE PLAN UNDER THE NAME (director F84, 2026-12-27)
// ------------------------------------------------------------
// "4 × 6 · 2-0-1-0" sat beside the lift's name in the width three icons
// left over, so on a phone it ran through the name of every working lift,
// and nothing said what the four numbers were. The plan now sits under
// the name, and the tempo reads as what to do. "Lower" and "lift" are
// about the weight, so they hold for a pulldown as well as a squat. A
// tempo is a rep's speed: a timed hold or a carry has none, whatever the
// engine wrote. A tempo the lifter typed in another form shows as typed.
// Stored programs and the shared-workout text keep the four numbers.
function paperTempoWords(ex) {
  const raw = String((ex && ex.tempo) || "").trim();
  if (!raw || ex.isTime || ex.isDistance) return "";
  const parts = raw.includes("-") ? raw.split("-") : (raw.length === 4 ? raw.split("") : []);
  const m = parts.length === 4 && parts.join("-").match(/^(\d+|x)-(\d+)-(\d+|x)-(\d+)$/i);
  if (!m) return "tempo " + raw;
  const [lower, pause, lift, top] = m.slice(1).map(p => /x/i.test(p) ? "fast" : Number(p));
  if (lower === "fast" && lift === "fast" && !pause && !top) return "every rep fast";
  const say = (verb, v, after) => v ? [`${verb} ${v === "fast" ? "fast" : v + " s"}${after || ""}`] : [];
  return [...say("lower", lower), ...say("pause", pause), ...say("lift", lift), ...say("hold", top, " at the top")].join(", ");
}
// Heading text shared by the list (paper-ex-*) and focus (paper-focus-ex-*)
// views. `spec` is ready HTML; `tempo` is plain words from paperTempoWords.
function paperExTitleHtml(cls, no, name, spec, tempo) {
  return `
    <div class="${cls}-left">
      <span class="${cls}-no">${no}</span>
      <div class="paper-ex-title">
        <span class="${cls}-name">${escapeHtml(name || "")}</span>
        <div class="${cls}-target"><span class="paper-ex-amount">${spec}</span>${tempo ? `<wbr><span class="paper-ex-tempo">${escapeHtml(tempo)}</span>` : ""}</div>
      </div>
    </div>`;
}

function paperRenderExercise(day, block, ex, bi, ei, isSuperset) {
  const wrap = document.createElement("div");
  wrap.className = "paper-exercise";
  wrap.dataset.bi = bi;
  wrap.dataset.ei = ei;
  wrap.dataset.warmup = String(!!ex.isWarmup);

  // Tap-anywhere swap mode (mirrors existing exercise-card behavior)
  wrap.addEventListener("click", (e) => {
    if (e.target.closest("button, input, [contenteditable]")) return;
    if (typeof onWorkoutCardTapForSwap === "function"
        && onWorkoutCardTapForSwap(bi, ei)) e.stopPropagation();
  });
  if (typeof state !== "undefined" && state.sidebarOpen && state.sidebarSelectedEx) {
    wrap.classList.add("swap-target");
  }

  // Heading row: "A1) Back Squat" with its plan under it, icons right
  const head = document.createElement("div");
  head.className = "paper-exercise-head";
  const numLabel = `${block.letter}${isSuperset ? (ei + 1) : ""})`;

  // Target spec: try to derive from ex (e.g. "4 × 1-5 @ RPE 8")
  const numSets = ex.sets || 3;
  const rptSpec = (typeof rptSpecText === "function") ? rptSpecText(ex, block, ei) : null;
  const specAmount = (ex.reps && (ex.isTime || ex.isDistance))
    ? escapeHtml(paperAmountText(ex, ex.reps)) : (ex.reps || "?");
  const targetSpec = rptSpec || `${numSets} &times; ${specAmount}`;

  head.innerHTML = `${paperExTitleHtml("paper-ex", numLabel, ex.name, targetSpec, rptSpec ? "" : paperTempoWords(ex))}
    <button class="paper-ex-edit" aria-label="Edit sets" title="Edit sets">&#9998;</button>
    <button class="paper-ex-swap" aria-label="Swap exercise">&hArr;</button>
    <button class="paper-ex-menu" aria-label="Exercise menu">&middot;&middot;&middot;</button>
  `;
  const openEditorAtFirstIncomplete = () => {
    if (typeof openSetEditor !== "function") return;
    const lib = (typeof LIB_BY_ID !== "undefined") ? (LIB_BY_ID[ex.exId] || ex) : ex;
    const bw = lib.bodyweight;
    // Open editor on first incomplete set (fallback to set 0).
    const nSets = ex.sets || 3;
    let target = 0;
    for (let i = 0; i < nSets; i++) {
      const st = (typeof getInput === "function")
        ? getInput(inputKey(block.id, ei, i, "status"), null) : null;
      if (st !== "done") { target = i; break; }
    }
    openSetEditor(block, ex, bi, ei, target, bw);
  };
  const editBtn = head.querySelector(".paper-ex-edit");
  editBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    openEditorAtFirstIncomplete();
  });
  const nameEl = head.querySelector(".paper-ex-name");
  if (nameEl) {
    nameEl.style.cursor = "pointer";
    nameEl.addEventListener("click", (e) => {
      // Defer to swap mode (wrap-level handler will perform the swap).
      if (typeof state !== "undefined" && state.sidebarOpen && state.sidebarSelectedEx) return;
      e.stopPropagation();
      openEditorAtFirstIncomplete();
    });
  }
  const swapBtn = head.querySelector(".paper-ex-swap");
  swapBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (typeof openSidebar === "function") {
      const libEx = (typeof LIB_BY_ID !== "undefined") ? LIB_BY_ID[ex.exId] : null;
      const cat = libEx ? libEx.cat : (block.type === "warmup" ? "Warmup" : null);
      openSidebar(cat, bi, ei);
    }
  });
  const menuBtn = head.querySelector(".paper-ex-menu");
  menuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (typeof openExerciseMenu === "function") openExerciseMenu(block, ex, bi, ei);
  });
  wrap.appendChild(head);

  const howTo = paperHowToLine(ex);
  if (howTo) wrap.appendChild(howTo);

  // Session-only scheme badge — this session's exercise differs from
  // the program template. Own line to dodge the head's name/spec overlap.
  if (typeof rptSessionOverride === "function" && rptSessionOverride(block, ei)) {
    const badge = document.createElement("div");
    badge.className = "paper-rpt-session-badge";
    badge.textContent = "rpt · session only";
    wrap.appendChild(badge);
  }

  // Margin note for ex.notes — handwritten in red with scribbled arrow
  if (ex.notes) wrap.appendChild(paperPlanNote(block, ex, ei, "paper-ex-note-wrap"));

  // Set list — flat indented rows. Skip for warmups (just a "mark done" line).
  if (!ex.isWarmup) {
    wrap.appendChild(paperRenderSetsTable(block, ex, bi, ei));
  } else {
    const w = document.createElement("button");
    w.className = "paper-warmup-done";
    w.textContent = "☐ mark warm-up done";
    w.addEventListener("click", function() {
      this.classList.toggle("done");
      this.textContent = this.classList.contains("done") ? "☒ warm-up done" : "☐ mark warm-up done";
      if (navigator.vibrate) navigator.vibrate(10);
    });
    wrap.appendChild(w);
  }

  return wrap;
}

// ============================================================
// FIRST-TIME WEIGHT LINE (director F8, 2026-12-15)
// ------------------------------------------------------------
// A lift the lifter has never logged is prefilled with the library's
// defaultWeight (115 lb on a Front Squat), and nothing said where that
// number came from or how it goes on the bar. Newcomers stopped there:
// "is 115 with the bar or plates only". Until the lift has a logged
// set, one line over the rows says the number is the app's starting
// guess and how that guess loads: the bar and each side for a barbell,
// each hand for dumbbells. The text depends only on the guess, never on
// the weight the lifter has dialled in, so a tap on − or + can't change
// its length and move the rows under the thumb (the F4 follow test
// caught a first version that did). It reads the library only; nothing
// logged or stored changes.
function paperFirstWeightText(block, ex, ei, lib, hasRpt) {
  if (!ex || ex.isWarmup || ex.isTime) return null;
  if (!lib || lib.bodyweight) return null;
  const rptDef = hasRpt && typeof rptPlannedSet === "function" ? rptPlannedSet(block, ex, ei, 0) : null;
  const guess = Number(rptDef ? (rptDef.weight ?? 0) : (ex.defaultWeight ?? 0));
  if (!(guess > 0)) return null;
  // Library defaults are in pounds and are not converted for a kg lifter
  // (the row prints "115 lb", the bar "115 kg"), so a line here would
  // state a wrong guess. Stay quiet in kg until the defaults convert.
  if (typeof state !== "undefined" && state.unit === "kg") return null;
  const lead = `The app's starting guess is ${guess} lb`;
  const eq = lib.equipment || [];
  // The equipment tag can't tell one dumbbell from two, or a bar loaded at
  // one end from a bar loaded at both; the library's `load` says so (F80).
  if (lib.load === "one") return `${lead}, one dumbbell.`;
  if (lib.load === "total") return `${lead}.`;
  if (eq.includes("barbell")) {
    if (guess === 45) return `${lead}, just the empty bar.`;
    if (guess > 45) return `${lead}: the 45 lb bar and ${Number(((guess - 45) / 2).toFixed(2))} on each side.`;
  }
  if (eq.includes("dumbbell")) return `${lead} in each hand.`;
  return `${lead}.`;
}

function paperRenderSetsTable(block, ex, bi, ei) {
  const lib = (typeof LIB_BY_ID !== "undefined") ? (LIB_BY_ID[ex.exId] || ex) : ex;
  const bw = lib.bodyweight;
  const list = document.createElement("div");
  list.className = "paper-set-list";

  // Previous-session "last lifted" inline — handwritten kicker
  if (typeof getPrevDaySetsFor === "function") {
    const prevSets = getPrevDaySetsFor(state.currentDayId, ex.exId || ex.name);
    if (prevSets.length) {
      const prev = document.createElement("div");
      prev.className = "paper-prev-session";
      const timedOrDist = ex.isTime || ex.isDistance;
      const items = prevSets.map(s => {
        const amt = timedOrDist ? escapeHtml(paperAmountText(ex, s.reps)) : null;
        if (s.bodyweight || s.weight === 0) return amt || `${s.reps}r`;
        return `${s.weight}&times;${amt || s.reps}`;
      }).join(" &middot; ");
      prev.innerHTML = `<span class="paper-prev-label">last:</span> ${items}`;
      list.appendChild(prev);
    }
  }

  // RPT progression chip — top set hit the rep-range ceiling last time.
  if (typeof injectRptHint === "function") {
    injectRptHint(list, ex, block, ei);
  }

  const numSets = ex.sets || 3;
  const last = (typeof getLastSetsFor === "function") ? getLastSetsFor(ex.exId || ex.name) : [];
  const hasRpt = (typeof rptEffectiveScheme === "function") && !!rptEffectiveScheme(block, ex, ei);

  // Linear progression line ("All clean last time · try 140 lb · Apply"): computed
  // all along but only drawn by the pre-paper renderer, so a lifter told
  // "Heavier" had no number. A guess, one tap to take; the rows keep last
  // time's weight until then. An rpt lift has its own line above.
  if (!hasRpt && typeof injectLinearProgressionHint === "function") {
    injectLinearProgressionHint(list, ex, block, ei);
  }

  if (!last.length) {
    const firstText = paperFirstWeightText(block, ex, ei, lib, hasRpt);
    if (firstText) {
      const line = document.createElement("div");
      line.className = "paper-first-weight";
      line.innerHTML = `<span class="paper-first-weight-label">first time</span> <span class="paper-first-weight-text">${escapeHtml(firstText)}</span>`;
      list.appendChild(line);
    }
  }

  for (let i = 0; i < numSets; i++) {
    const lastSet = last[i] || last[last.length - 1];
    const wkey = inputKey(block.id, ei, i, "w");
    const rkey = inputKey(block.id, ei, i, "r");
    const pkey = inputKey(block.id, ei, i, "p");
    const statusKey = inputKey(block.id, ei, i, "status");

    // RPT: back-off defaults derive from the actual top-set weight,
    // reps step up per drop. User input still wins via getInput.
    const rptDef = hasRpt ? rptPlannedSet(block, ex, ei, i) : null;
    const defW = rptDef ? (rptDef.weight ?? 0) : (lastSet?.weight ?? ex.defaultWeight ?? 0);
    const defR = rptDef ? rptDef.reps : setRepsDefault(ex, lastSet);
    const curW = getInput(wkey, defW);
    const curR = getInput(rkey, defR);
    // RPE is the one number on the row the app can't know. Until 2026-12-17
    // every row said "RPE 7" and Finish saved it, so the log held a 7 the
    // lifter never gave (F45). Now it reads "—" until they rate the set.
    const curP = getInput(pkey, null);
    const status = getInput(statusKey, null);
    const done = status === "done";
    const skipped = status === "skipped";

    const row = document.createElement("div");
    row.className = "paper-set-row";
    if (done) row.classList.add("set-done");
    if (skipped) row.classList.add("set-skipped");
    row.dataset.setIdx = i;

    const ink = paperInkColor();
    const weightDisp = bw ? "" : `${curW} lb`;
    const repsDisp = paperAmountText(ex, curR);
    const rpeDisp = lib.noRpe ? "" : (curP != null ? String(curP) : "—");

    // Strikethrough completed values; plain when not done
    const weightHtml = bw ? "" :
      `<span class="paper-set-weight" data-field="w">${
        done ? paperStrikeWrap(weightDisp, ink) : weightDisp
      }</span>
       <span class="paper-set-x">&times;</span>`;
    const repsHtml = `<span class="paper-set-reps" data-field="r">${
      done ? paperStrikeWrap(repsDisp, ink) : repsDisp
    }</span>`;
    const rpeHtml = lib.noRpe ? "" :
      `<span class="paper-set-rpe-lbl">RPE</span>
       <span class="paper-set-rpe-val${curP == null ? " is-empty" : ""}" data-field="p">${rpeDisp}</span>`;

    // The rpt top set is row 1 by definition; the exercise head's spec
    // line ("rpt · top 4-6 · −10%") carries the scheme — no per-row tag,
    // which would force a wrap on 375px rows.
    row.innerHTML = `
      <span class="paper-set-idx">${i + 1}.</span>
      <span class="paper-set-box" role="checkbox" aria-checked="${done}">
        ${paperCheckboxSvg(done, ink, 18)}
      </span>
      ${weightHtml}
      ${repsHtml}
      ${rpeHtml}
    `;
    paperWireSetRow(row, block, ex, bi, ei, i, bw);
    list.appendChild(row);
  }

  // Add-set / remove-set affordances — handwritten, no box
  const addBtn = document.createElement("button");
  addBtn.className = "paper-add-set";
  addBtn.textContent = "+ add set";
  addBtn.addEventListener("click", () => {
    if (typeof mutateDay === "function") {
      mutateDay(d => { d.blocks[bi].exercises[ei].sets++; });
      renderWorkoutScreen();
    }
  });
  list.appendChild(addBtn);

  if (numSets > 1) {
    const rmBtn = document.createElement("button");
    rmBtn.className = "paper-add-set";
    rmBtn.textContent = "− remove set";
    rmBtn.addEventListener("click", () => {
      if (typeof updateActiveProgram !== "function") return;
      const lastIdx = numSets - 1;
      updateActiveProgram(entry => {
        const day = sessionDayOf(entry) || entry.program.find(d => d.id === state.currentDayId);
        if (day) {
          const e = day.blocks[bi].exercises[ei];
          e.sets = Math.max(1, (e.sets || 1) - 1);
        }
        if (entry.draft && entry.draft.dayId === state.currentDayId) {
          ["status", "w", "r", "p"].forEach(f => {
            delete entry.draft.inputs[inputKey(block.id, ei, lastIdx, f)];
          });
        }
      });
      renderWorkoutScreen();
    });
    list.appendChild(rmBtn);
  }

  return list;
}

// Wire interactions on a paper set row — mirrors wireChip() in 10-render-workout.js.
// Handles: checkbox tap → toggle done, swipe right → done, swipe left → skipped,
// weight/reps/rpe tap → openInlineEditor. Row-tap on empty space is inert;
// the set editor only opens from the pencil button or exercise name (handled
// in paperRenderExercise / paperRenderFocusView).
function paperWireSetRow(row, block, ex, bi, ei, setIdx, bw) {
  const statusKey = inputKey(block.id, ei, setIdx, "status");

  // A set done by its box or a swipe starts its rest just as Log set does.
  // It used to wait for the session clock, which is off by default, so a
  // lifter who ticks boxes never got a countdown (F86). Taking the set back
  // ends the rest it started, and leaves any other set's rest alone.
  function restFor(done) {
    if (done) showHeaderRest(paperRestSecFor(block, ex), statusKey);
    else if (state.restSetKey === statusKey) hideHeaderRest();
  }

  function toggleDone() {
    const wasDone = row.classList.contains("set-done");
    row.classList.remove("set-done", "set-skipped");
    if (!wasDone) row.classList.add("set-done");
    restFor(!wasDone);
    saveInput(statusKey, wasDone ? null : "done");
    if (navigator.vibrate) navigator.vibrate(10);
    renderWorkoutScreen();
  }

  // Swipe gestures: right → done, left → skipped (wired below)
  let swStartX = 0, swStartY = 0, isSwiping = false;

  // Checkbox tap → toggle done. On a touch screen it ticks on touchend, so
  // that touchend must cancel the browser's follow-up click (F82). The tick
  // redraws the list, and the click then landed on whatever box was under
  // the finger: the same set's fresh box, unticking it so the touch looked
  // dead, or, when the rows had moved up, the next set's, ticking a set not
  // yet lifted. A touch that moved is a scroll, and a swipe is the row's to
  // finish. Mouse clicks still toggle.
  const box = row.querySelector(".paper-set-box");
  let boxX = 0, boxY = 0;
  box.addEventListener("touchstart", (e) => {
    boxX = e.touches[0].clientX;
    boxY = e.touches[0].clientY;
  }, { passive: true });
  box.addEventListener("touchend", (e) => {
    if (isSwiping) return;
    const t = e.changedTouches[0];
    if (Math.abs(t.clientX - boxX) > 10 || Math.abs(t.clientY - boxY) > 10) return;
    e.preventDefault();
    e.stopPropagation();
    toggleDone();
  });
  box.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleDone();
  });

  row.addEventListener("touchstart", (e) => {
    if (!state.workoutStartedAt) return;
    swStartX = e.touches[0].clientX;
    swStartY = e.touches[0].clientY;
    isSwiping = false;
  }, { passive: true });
  row.addEventListener("touchmove", (e) => {
    if (!state.workoutStartedAt) return;
    const dx = e.touches[0].clientX - swStartX;
    const dy = e.touches[0].clientY - swStartY;
    if (!isSwiping && Math.abs(dx) > 15 && Math.abs(dx) > Math.abs(dy) * 1.5) isSwiping = true;
    if (isSwiping) {
      e.preventDefault();
      row.style.transition = "none";
      row.style.transform = `translateX(${Math.max(-80, Math.min(80, dx))}px)`;
    }
  }, { passive: false });
  row.addEventListener("touchend", (e) => {
    if (isSwiping) {
      const dx = e.changedTouches[0].clientX - swStartX;
      row.style.transition = "transform 0.15s ease-out";
      row.style.transform = "";
      if (dx > 60) {
        const was = row.classList.contains("set-done");
        row.classList.remove("set-done", "set-skipped");
        if (!was) row.classList.add("set-done");
        restFor(!was);
        saveInput(statusKey, was ? null : "done");
        if (navigator.vibrate) navigator.vibrate(10);
        renderWorkoutScreen();
      } else if (dx < -60) {
        const was = row.classList.contains("set-skipped");
        row.classList.remove("set-done", "set-skipped");
        if (!was) row.classList.add("set-skipped");
        saveInput(statusKey, was ? null : "skipped");
        if (navigator.vibrate) navigator.vibrate(10);
        renderWorkoutScreen();
      }
      setTimeout(() => { row.style.transition = ""; }, 160);
    }
    // Row-tap on empty space is inert. User must tap the pencil/edit button
    // or the exercise name to open the set editor. Inline taps on weight /
    // reps / rpe spans still open the inline editor below.
  }, { passive: true });

  // Inline quick-edit on weight / reps / rpe spans
  ["w", "r", "p"].forEach(field => {
    const span = row.querySelector(`[data-field="${field}"]`);
    if (!span) return;
    paperWireNumberTap(span, () => {
      if (typeof openInlineEditor === "function") {
        openInlineEditor(span, field, block, ex, bi, ei, setIdx, bw);
      }
    }, () => isSwiping);
  });
}

// A tap on a set's weight, reps or RPE opens its editor. On a touch screen
// it opens on touchend, so that touchend must cancel the browser's follow-up
// click: left alone, the click lands on the editor's own backdrop a few ms
// later and closes it, and the tap looks dead (F46). A touch that moved is a
// scroll or a swipe, not a tap, and opens nothing. Mouse clicks still open.
function paperWireNumberTap(span, open, isSwiping) {
  let startX = 0, startY = 0;
  span.addEventListener("touchstart", (e) => {
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
  }, { passive: true });
  span.addEventListener("touchend", (e) => {
    if (isSwiping && isSwiping()) return;
    const t = e.changedTouches[0];
    if (Math.abs(t.clientX - startX) > 10 || Math.abs(t.clientY - startY) > 10) return;
    e.preventDefault();
    e.stopPropagation();
    open();
  });
  span.addEventListener("click", (e) => {
    e.stopPropagation();
    open();
  });
}

// Minimal HTML escape — names from user data may include &, <, >, etc.
function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Paper-skin nav surface — replaces the fixed bottom tab bar with a paper-tab
// handle in the top-right of the header. Tapping the handle opens a paper
// menu sheet listing the same destinations. Frees the bottom band entirely
// so the workout action bar can own it without stacking chrome.
const PAPER_NAV_TABS = [
  { id: "timer",    label: "Timer",    screen: null,       onClick: "openStandaloneTimer()" },
  { id: "workout",  label: "Lift",     screen: "workout"  },
  { id: "history",  label: "Log",      screen: "history"  },
  { id: "prs",      label: "PRs",      screen: "prs"      },
  { id: "body",     label: "Body",     screen: "body"     },
  { id: "settings", label: "Settings", screen: "settings" },
];

function paperRebuildBottomNav() {
  // Bottom nav is hidden via CSS under paper skin; FAB visibility is also
  // CSS-only. Here we just wire the click handler once. Idempotent.
  const handle = document.getElementById("paperMenuBtn");
  if (!handle || handle.dataset.paperBuilt === "1") return;
  handle.addEventListener("click", (e) => {
    e.stopPropagation();
    // The FAB hides itself while any sheet/overlay is open (CSS :has in
    // styles.css), so every tap here means "open the nav menu". Closing
    // belongs to each overlay's own X, which also runs its save path.
    paperOpenNavMenu();
    if (navigator.vibrate) navigator.vibrate(8);
  });
  handle.dataset.paperBuilt = "1";
}

function paperOpenNavMenu() {
  if (typeof openSheet !== "function") return;
  const inkColor = (typeof paperInkColor === "function") ? paperInkColor() : "#1e3a72";
  const activeScreen = document.querySelector(".screen.active");
  const activeId = activeScreen ? activeScreen.id.replace(/^screen-/, "") : "workout";

  // Save & exit lives at the top when a workout is in progress (or when there
  // are draft inputs that would be lost on cold navigation). Uses red ink so
  // it reads as a stamp action rather than a navigation destination.
  const workoutInProgress = state.workoutStartedAt != null
    || (typeof hasAnyInput === "function" && hasAnyInput());
  const exitItem = workoutInProgress && !state.adhocActive ? `
    <button class="paper-menu-item exit" data-paper-menu-action="exit" type="button">
      <span class="paper-menu-item-label">Save &amp; exit workout</span>
      <svg class="paper-menu-item-squiggle" width="80" height="8" viewBox="0 0 80 8" aria-hidden="true">
        <path d="M2 5 Q 16 1, 30 4 T 60 3 T 78 4" fill="none"
          stroke="var(--paper-red)" stroke-width="2" stroke-linecap="round"
          style="filter:url(#paper-roughen);"/>
      </svg>
    </button>
  ` : "";

  const items = PAPER_NAV_TABS.map(t => {
    const isActive = t.screen === activeId;
    const dataAttrs = t.screen
      ? `data-paper-menu-screen="${t.screen}"`
      : `data-paper-menu-action="${t.id}"`;
    return `
      <button class="paper-menu-item${isActive ? " active" : ""}" ${dataAttrs} type="button">
        <span class="paper-menu-item-label">${t.label}</span>
        <svg class="paper-menu-item-squiggle" width="80" height="8" viewBox="0 0 80 8" aria-hidden="true">
          <path d="M2 5 Q 16 1, 30 4 T 60 3 T 78 4" fill="none"
            stroke="${inkColor}" stroke-width="2" stroke-linecap="round"
            style="filter:url(#paper-roughen);"/>
        </svg>
      </button>
    `;
  }).join("");

  const wrap = document.createElement("div");
  wrap.className = "paper-menu-sheet";
  wrap.innerHTML = `
    <div class="paper-menu-sheet-head">
      <span class="paper-menu-sheet-kicker">go to &mdash;</span>
      <button class="paper-menu-sheet-close" type="button" aria-label="Close menu">&times;</button>
    </div>
    <div class="paper-menu-list">${exitItem}${items}</div>
    <button class="paper-menu-report" data-paper-menu-action="report" type="button">Report a problem</button>
  `;
  openSheet(wrap);

  wrap.querySelector(".paper-menu-sheet-close")
      .addEventListener("click", () => closeSheet());

  wrap.querySelectorAll(".paper-menu-item, .paper-menu-report").forEach(btn => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const screen = btn.dataset.paperMenuScreen;
      const action = btn.dataset.paperMenuAction;
      closeSheet();
      if (screen && typeof showScreen === "function") {
        showScreen(screen);
      } else if (action === "timer" && typeof openStandaloneTimer === "function") {
        openStandaloneTimer();
      } else if (action === "exit" && typeof openExitWorkoutSheet === "function") {
        openExitWorkoutSheet();
      } else if (action === "report" && typeof openReportProblem === "function") {
        openReportProblem();
      }
      if (navigator.vibrate) navigator.vibrate(10);
    });
  });
}

// Update the active-screen breadcrumb on the menu handle.
function paperUpdateActiveNavTab(screenId) {
  const handle = document.getElementById("paperMenuBtn");
  if (handle) {
    const lbl = document.getElementById("paperMenuActiveLabel");
    const match = PAPER_NAV_TABS.find(t => t.screen === screenId);
    if (lbl) lbl.textContent = match ? match.label : "";
    handle.dataset.activeScreen = screenId || "";
  }
  // Legacy paper-bottom-nav tabs (kept as no-op for safety if any path
  // re-renders into the old DOM).
  const nav = document.querySelector("nav.bottom");
  if (nav) {
    nav.querySelectorAll(".paper-nav-tab").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.screen === screenId);
    });
  }
}

// ─────────────────────────────────────────────────────────────
// DAY PICKER — flat notepad day cards (replaces .day-picker-card)
// ─────────────────────────────────────────────────────────────
// Produces the paper version of the "choose today's workout" screen.
// Wired through the existing renderDayPicker dispatcher.
// Reuses class names .dpc-controls-outer, .tb-target-row, .tb-step,
// .tb-target-val, .tb-start-row, .tb-start-btn, .tb-adj-preview so
// the time-budget wiring (_wireTimeBudgetCard) still attaches.

function paperRenderDayPicker() {
  const container = document.getElementById("blocksContainer");
  const u = (typeof userData === "function") ? userData() : null;
  const ap = (typeof activeProgram === "function") ? activeProgram() : null;
  if (!container || !u || !ap) return;

  const tpl = (typeof PROGRAM_TEMPLATES !== "undefined")
    ? (PROGRAM_TEMPLATES.find(t => t.id === ap.templateId) || PROGRAM_TEMPLATES[0])
    : null;

  const dayNameEl = document.getElementById("dayName");
  const daySubEl = document.getElementById("daySub");
  if (dayNameEl) dayNameEl.textContent = "Today's Workout";
  if (daySubEl) {
    daySubEl.textContent = (tpl ? tpl.name : ap.displayName || "") + (ap.totalWeeks ? " · Week " + (ap.currentWeek || 1) + " of " + ap.totalWeeks : "");
  }

  const startBtn = document.getElementById("headerStartBtn");
  const finishBtn = document.getElementById("headerFinishBtn");
  if (startBtn) startBtn.classList.remove("active");
  if (finishBtn) finishBtn.classList.remove("active");

  container.innerHTML = "";

  // Same-day completed sessions strip — surfaces today's saved workouts so the
  // user can review what they just finished. Renders before the rest-day card
  // and the normal picker so it shows up on every day-picker variant.
  if (typeof buildCompletedTodayStrip === "function") {
    const _ctStrip = buildCompletedTodayStrip();
    if (_ctStrip) container.appendChild(_ctStrip);
  }

  // Rest-day branch
  const todayDow = new Date().getDay();
  const sched = (Array.isArray(ap.weeklySchedule) && ap.weeklySchedule.length === 7) ? ap.weeklySchedule : null;
  const isRestToday = sched && sched[todayDow] == null;

  if (isRestToday) {
    const dowName = (typeof _DOW_LABELS_LONG !== "undefined") ? _DOW_LABELS_LONG[todayDow] : "today";
    if (dayNameEl) dayNameEl.textContent = "Rest Day";
    if (daySubEl) daySubEl.textContent = "Recovery scheduled — every " + dowName;

    const rest = document.createElement("div");
    rest.className = "paper-rest-card";
    rest.innerHTML = `
      <div class="paper-rest-kicker">today &middot; rest day</div>
      <div class="paper-rest-title">Recover</div>
      <div class="paper-rest-sub">Every ${escapeHtml(dowName)} is set as rest. Mobility, sleep, food.</div>
    `;
    const actions = document.createElement("div");
    actions.className = "paper-rest-actions";

    const trainBtn = document.createElement("button");
    trainBtn.className = "paper-stamp-btn";
    trainBtn.innerHTML = `<span>Train anyway</span>`;
    trainBtn.onclick = () => {
      state.restOverride = true;
      if (typeof openTrainAnywayPicker === "function") openTrainAnywayPicker();
    };
    actions.appendChild(trainBtn);

    const editBtn = document.createElement("button");
    editBtn.className = "paper-link-btn";
    editBtn.textContent = "edit schedule →";
    editBtn.onclick = () => {
      if (typeof openWeeklyScheduleEditor === "function") openWeeklyScheduleEditor();
    };
    actions.appendChild(editBtn);

    rest.appendChild(actions);
    container.appendChild(rest);
    return;
  }

  // Normal branch — hero day + others
  const days = ap.program || [];
  // Once today's session is saved, lead with the next day and when it falls,
  // with no Start stamp; otherwise today's day as the hero.
  const doneNext = paperDoneTodayNext(u, ap);
  const nextId = doneNext ? doneNext.day.id
    : (typeof determineDefaultDay === "function") ? determineDefaultDay() : (days[0] && days[0].id);
  const nextDay = days.find(d => d.id === nextId) || days[0];
  if (!nextDay) return;
  const picker = document.createElement("div");
  picker.className = "paper-day-picker";

  picker.appendChild(doneNext
    ? paperBuildDayCard(nextDay, false, { nextWhen: doneNext.when })
    : paperBuildDayCard(nextDay, true));

  const others = days.filter(d => d.id !== nextDay.id);
  if (others.length) {
    const toggle = document.createElement("button");
    toggle.className = "paper-day-picker-toggle";
    toggle.textContent = `+ other workouts (${others.length})`;
    const otherWrap = document.createElement("div");
    otherWrap.className = "paper-day-picker-others";
    otherWrap.style.display = "none";
    others.forEach(d => otherWrap.appendChild(paperBuildDayCard(d, false)));
    toggle.onclick = () => {
      const showing = otherWrap.style.display !== "none";
      otherWrap.style.display = showing ? "none" : "";
      toggle.textContent = (showing ? "+ other workouts" : "− hide other workouts") + ` (${others.length})`;
    };
    picker.appendChild(toggle);
    picker.appendChild(otherWrap);
  }

  container.appendChild(picker);
}

// ── Done today ────────────────────────────────────────────────
// After a finish the weekday schedule still points at the day just done, so
// the hero offered that same day again under "today" with a fresh Start, and
// lifters doubted the finish had counted. When this program has a session
// saved today and nothing is in progress, this returns the day that comes
// next and when: { day, when } where when is "tomorrow", a weekday name, or
// null for a program that runs by rotation with no weekdays set. Returns
// null otherwise. One-off workouts and other programs' sessions don't count.
function paperDoneTodayNext(u, ap) {
  if (!u || !ap || ap.draft || typeof getTodaysSessions !== "function") return null;
  const days = ap.program || [];
  if (!days.length) return null;
  const doneToday = getTodaysSessions(u).some(s =>
    !s.isAdhoc && (!s.programId || s.programId === ap.id) && days.some(d => d.id === s.dayId));
  if (!doneToday) return null;

  const sched = (Array.isArray(ap.weeklySchedule) && ap.weeklySchedule.length === 7) ? ap.weeklySchedule : null;
  if (sched) {
    const dow = new Date().getDay();
    for (let k = 1; k <= 7; k++) {
      const id = sched[(dow + k) % 7];
      const day = id != null ? days.find(d => d.id === id) : null;
      if (day) {
        const name = (typeof _DOW_LABELS_LONG !== "undefined") ? _DOW_LABELS_LONG[(dow + k) % 7] : null;
        return { day, when: k === 1 ? "tomorrow" : name };
      }
    }
  }
  // No weekdays set: the next day in rotation after the one just finished.
  const last = ap.lastDoneDayId;
  const nextId = last == null ? days[0].id : (last % days.length) + 1;
  return { day: days.find(d => d.id === nextId) || days[0], when: null };
}

// opts.nextWhen (set only after today's session is done): the card names the
// next day and when it falls, in the hero's place, with no Start stamp, no
// metrics and no time panel. A tap on it still starts that day.
function paperBuildDayCard(d, isHero, opts) {
  const isNext = !!(opts && "nextWhen" in opts);
  const card = document.createElement("div");
  card.className = "paper-day-card" + (isHero ? " paper-day-card-hero" : "") + (isNext ? " paper-day-card-next" : "");
  card.dataset.dayId = d.id;

  const breakdown = (typeof getSessionBreakdown === "function") ? getSessionBreakdown(d) : { totalMin: 30, warmupSec: 300, workingSec: 1200, cooldownSec: 300 };
  const wuMin = Math.round(breakdown.warmupSec / 60);
  const wkMin = Math.round(breakdown.workingSec / 60);
  const cdMin = Math.round(breakdown.cooldownSec / 60);

  const totalSets = d.blocks.reduce((n, b) => n + b.exercises.reduce((s, ex) => s + (ex.sets || 0), 0), 0);
  const blockLetters = d.blocks.map(b => b.letter).join(" ");

  const dayNo = `day ${String(d.id).padStart(2, "0")}`;
  const todayKicker = isHero
    ? `<div class="paper-day-card-kicker">today &middot; ${dayNo}</div>`
    : isNext
      ? `<div class="paper-day-card-kicker">next${opts.nextWhen ? " &middot; " + escapeHtml(opts.nextWhen) : ""} &middot; ${dayNo}</div>`
      : `<div class="paper-day-card-kicker">${dayNo}</div>`;

  const blockTagsHtml = d.blocks.map(b =>
    `<span class="paper-day-block-tag">${b.letter} &middot; ${escapeHtml(b.name)}</span>`
  ).join("");

  const metricsHtml = isHero ? `
    <div class="paper-day-metrics">
      <div class="paper-day-metric">
        <div class="paper-day-metric-label">Sets</div>
        <div class="paper-day-metric-val">${String(totalSets).padStart(2, "0")}</div>
        <div class="paper-day-metric-sub">${d.blocks.length} blocks</div>
      </div>
      <div class="paper-day-metric">
        <div class="paper-day-metric-label">Blocks</div>
        <div class="paper-day-metric-val">${String(d.blocks.length).padStart(2, "0")}</div>
        <div class="paper-day-metric-sub">${escapeHtml(blockLetters)}</div>
      </div>
      <div class="paper-day-metric">
        <div class="paper-day-metric-label">Est.</div>
        <div class="paper-day-metric-val">${breakdown.totalMin}</div>
        <div class="paper-day-metric-sub">min</div>
      </div>
    </div>
  ` : "";

  // The target starts at the estimate itself. Below it, the card loads in
  // "adjusted" mode (rounding to nearest once put a 41-minute day at 40, and
  // its time line read ~39 beside Est. 41); rounded up, it read 50 beside
  // Est. 48 and lifters couldn't tell which counted. The stepper moves to
  // 5-minute marks from here.
  const defaultTarget = breakdown.totalMin;
  // Quick picks for the common short days; only the ones that would cut.
  const picksHtml = [30, 45].filter(m => m < breakdown.totalMin)
    .map(m => `<button class="paper-tb-pick" data-min="${m}">${m}</button>`).join("");

  // The hero's Start sits on the first screen, beside "adjust time". It used
  // to exist only inside the collapsed time panel, where no one could reach
  // it, so the unmarked card was the only way in. Starts the day as planned,
  // like tapping the card, or the cut day while "adjust time" holds one;
  // data-busy gives it the busy line.
  const leadStartHtml = isHero
    ? `<button class="paper-start-stamp paper-day-start" data-busy data-day-id="${d.id}">Start workout</button>`
    : "";

  card.innerHTML = `
    ${todayKicker}
    <div class="paper-day-card-name">${escapeHtml(d.name || "")}</div>
    ${d.sub ? `<div class="paper-day-card-sub">${escapeHtml(d.sub)}</div>` : ""}
    <div class="paper-day-block-list">${blockTagsHtml}</div>
    ${metricsHtml}
    <div class="paper-day-card-time">
      <span class="paper-day-card-time-total picker-duration">⏱ ~${breakdown.totalMin} min</span>
      <span class="paper-day-card-time-split picker-breakdown">WU ${wuMin}m &middot; Work ${wkMin}m &middot; CD ${cdMin}m</span>
    </div>
    ${isNext ? "" : `<div class="paper-day-card-actions">
      <button class="paper-day-card-expand dpc-expand-hint">
        <span class="dpc-chevron">▾</span> adjust time
      </button>
      ${leadStartHtml}
    </div>
    <div class="dpc-controls-outer">
      <div class="dpc-controls-inner">
        <div class="tb-target-row paper-tb-row" data-day-id="${d.id}">
          <span class="tb-target-label">Target</span>
          ${picksHtml}
          <span class="paper-tb-gap"></span>
          <button class="tb-step tb-down paper-tb-step" data-dir="-1">−</button>
          <span class="tb-target-val paper-tb-val">${defaultTarget}</span>
          <span class="tb-target-unit">min</span>
          <button class="tb-step tb-up paper-tb-step" data-dir="1">+</button>
        </div>
        <div class="tb-adj-preview" data-day-id="${d.id}"></div>
        <div class="tb-start-row paper-tb-start-row" data-day-id="${d.id}">
          <button class="tb-start-btn paper-start-stamp" data-day-id="${d.id}">Start workout</button>
        </div>
      </div>
    </div>`}
  `;

  // Tapping the card opens the workout (unless the tap was on the time-budget controls or the expand hint)
  card.addEventListener("click", (e) => {
    if (e.target.closest(".dpc-controls-inner") || e.target.closest(".dpc-expand-hint")) return;
    // On today's card a tap anywhere does what its Start does: the plan, or
    // the cut day the time panel holds. The stamp stops its own click, so
    // this doesn't run twice.
    const lead = card.querySelector(".paper-day-start");
    if (lead) { lead.click(); return; }
    state.currentDayId = d.id;
    state.dayChosen = true;
    if (typeof openWorkout === "function") openWorkout();
  });

  // The hero's Start stamp is wired in _wireTimeBudgetCard below: it starts
  // the day as planned, or the cut day while the time panel holds one.

  // "Adjust time" link toggles the config panel
  const expand = card.querySelector(".dpc-expand-hint");
  if (expand) {
    expand.addEventListener("click", (e) => {
      e.stopPropagation();
      card.classList.toggle("expanded");
    });
  }

  if (!isNext && typeof _wireTimeBudgetCard === "function") {
    _wireTimeBudgetCard(card, d, breakdown);
  }
  return card;
}

// ============================================================
// PAPER FOCUS VIEW — single-superset page (SupersetFocusScreen)
// Mirrors /tmp/design-bundle/.../paper-other-screens.jsx:813.
// Reuses paperRenderSetsTable for set rows (same handlers).
// ============================================================

// Find the first not-done set in a block. Returns { exIdx, setIdx, allDone }.
function paperFindActiveSet(block) {
  if (!block || !block.exercises) return { exIdx: 0, setIdx: 0, allDone: true };
  for (let ei = 0; ei < block.exercises.length; ei++) {
    const ex = block.exercises[ei];
    if (ex.isWarmup) continue;
    const nSets = ex.sets || 3;
    for (let si = 0; si < nSets; si++) {
      const st = (typeof getInput === "function")
        ? getInput(inputKey(block.id, ei, si, "status"), null) : null;
      if (st !== "done") return { exIdx: ei, setIdx: si, allDone: false };
    }
  }
  return { exIdx: 0, setIdx: 0, allDone: true };
}

// Find the next non-cooldown block index after/before bi, or null at endpoints.
function paperFindNextBlockIdx(day, bi, dir) {
  if (!day || !day.blocks) return null;
  const step = dir > 0 ? 1 : -1;
  for (let i = bi + step; i >= 0 && i < day.blocks.length; i += step) {
    return i;
  }
  return null;
}

// The next block, after bi and wrapping round, that still has a set to log.
// null when every block is done. Used by the action bar so a finished block
// leads the lifter on to the work that is left rather than to Finish.
function paperFindNextOpenBlockIdx(day, bi) {
  if (!day || !day.blocks || !day.blocks.length) return null;
  const n = day.blocks.length;
  const start = (bi != null && bi >= 0) ? bi + 1 : 0;
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    if (!paperFindActiveSet(day.blocks[i]).allDone) return i;
  }
  return null;
}

// Day-wide active set finder — first not-done, non-warmup set across all blocks.
// Used by the chapters/overview action bar so logging follows the workout's
// next-to-do set, regardless of where the user has scrolled.
function paperFindDayActiveSet(day) {
  if (!day || !day.blocks) return { bi: 0, exIdx: 0, setIdx: 0, allDone: true };
  for (let bi = 0; bi < day.blocks.length; bi++) {
    const block = day.blocks[bi];
    if (!block || !block.exercises) continue;
    for (let ei = 0; ei < block.exercises.length; ei++) {
      const ex = block.exercises[ei];
      if (ex.isWarmup) continue;
      const nSets = ex.sets || 3;
      for (let si = 0; si < nSets; si++) {
        const st = (typeof getInput === "function")
          ? getInput(inputKey(block.id, ei, si, "status"), null) : null;
        if (st !== "done") return { bi, exIdx: ei, setIdx: si, allDone: false };
      }
    }
  }
  return { bi: 0, exIdx: 0, setIdx: 0, allDone: true };
}

// ── Rest cell ──────────────────────────────────────────────────
// The rest a logged set starts: the exercise's own, else the block lead's,
// else 1:30. One rule for the Log set stamp and the set checkboxes (the
// checkboxes used to start a flat 1:30 whatever the plan said).
function paperRestSecFor(block, ex) {
  if (ex && ex.rest != null) return ex.rest;
  const lead = block && block.exercises && block.exercises[0];
  return (lead && lead.rest != null) ? lead.rest : 90;
}

// Always m:ss, so a short rest can't read as another number in the hand
// font ("0s" looked like "05").
function paperRestClock(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// While a rest runs the cell reads "Resting 2:24" in red and counts down;
// at zero it reads "Rest done" until the rest clears; otherwise it shows
// the set's rest length (data-rest-label).
function paperPaintRestCell(btn) {
  const val = btn.querySelector(".pa-rest-val");
  const lbl = btn.querySelector(".pa-rest-lbl");
  if (!val) return;
  if (state.restEndsAt) {
    const rem = Math.max(0, Math.ceil((state.restEndsAt - Date.now()) / 1000));
    btn.classList.add("is-resting");
    btn.classList.toggle("is-rest-done", rem === 0);
    if (lbl) lbl.textContent = rem > 0 ? "Resting" : "Rest";
    val.textContent = rem > 0 ? paperRestClock(rem) : "done";
  } else {
    btn.classList.remove("is-resting", "is-rest-done");
    if (lbl) lbl.textContent = "Rest";
    val.textContent = btn.dataset.restLabel || "";
  }
}

function paperPaintRestCells() {
  document.querySelectorAll(".paper-action-rest").forEach(paperPaintRestCell);
}

// ── How much of a timed or distance movement ───────────────────
// A 5-minute bike read "1 × 300", "300 s" and "last: 300r"; a 1000 m row
// read "last: 1000r". Both first-run reads stalled on the bike (F75). Time
// reads in minutes from a minute up, distance keeps its metre unit, and a
// rep count is unchanged. Only the words change: the stored number is still
// seconds, metres or reps.
function paperAmountText(ex, n) {
  const v = Number(n);
  if (ex && ex.isTime && Number.isFinite(v)) {
    if (v < 60) return `${v} s`;
    const m = Math.floor(v / 60), s = v % 60;
    return s ? `${m}:${String(s).padStart(2, "0")} min` : `${m} min`;
  }
  if (ex && ex.isDistance) return `${n} m`;
  if (ex && ex.isTime) return `${n} s`;
  return `${n} reps`;
}

// A bodyweight movement done for time or distance has no load to set, so
// the bar's weight cell said "WEIGHT BW" on a bike. The cell stays as an
// empty spacer so Log set doesn't move under the thumb between sets.
// (A "First 5 min" cell was tried here: a cold read took its dotted rule
// for a field asking to confirm the time, and it still didn't say whether
// Log set comes before or after the ride.)
function paperIsUnloadedTimedOrDistance(ex, bw) {
  return !!(bw && ex && (ex.isTime || ex.isDistance));
}

// ── Timing a timed set ─────────────────────────────────────────
// Three cold reads of a newcomer's first set, a 5-minute bike, asked the
// same thing: does Log set start the five minutes or record them? And they
// timed the ride on the wall clock (F75). On an unloaded timed set the
// bar's weight cell is the set's timer: one tap starts it, it counts down
// in red like a rest, beeps once at zero, and a tap while it runs stops it.
// It only keeps time. It never logs or changes a set; Log set stays the
// lead, and logging the set stops its timer without a beep.
let _paperSetTimer = null; // { bid, ei, si, secs, endsAt, done, intervalId }
function _paperSetTimerForTest() { return _paperSetTimer; }
function _paperSetTimerSetIsDone(t) {
  return typeof getInput === "function" && typeof getDraft === "function" && (!getDraft()
    || getInput(inputKey(t.bid, t.ei, t.si, "status"), null) === "done");
}
function paperStopSetTimer() {
  const t = _paperSetTimer;
  if (t && t.intervalId) clearInterval(t.intervalId);
  _paperSetTimer = null;
  paperPaintSetTimerCells();
}
// One step of the clock: a logged set (or an ended workout) stops it
// quietly; reaching zero beeps once and leaves it reading "done".
function paperSetTimerCheck() {
  const t = _paperSetTimer;
  if (!t) return;
  if (_paperSetTimerSetIsDone(t)) { paperStopSetTimer(); return; }
  if (!t.done && Date.now() >= t.endsAt) {
    t.done = true;
    if (t.intervalId) clearInterval(t.intervalId);
    t.intervalId = null;
    if (typeof playBeep === "function") playBeep();
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  }
  paperPaintSetTimerCells();
}
function paperStartSetTimer(bid, ei, si, secs) {
  paperStopSetTimer();
  if (typeof _resumeAudioCtx === "function") _resumeAudioCtx();
  const t = { bid, ei, si, secs, endsAt: Date.now() + secs * 1000, done: false, intervalId: null };
  _paperSetTimer = t;
  t.intervalId = setInterval(paperSetTimerCheck, 250);
  paperSetTimerCheck();
}
function paperPaintSetTimerCell(btn) {
  const t = _paperSetTimer;
  const mine = !!(t && btn.dataset.timerKey === inputKey(t.bid, t.ei, t.si, "timer"));
  const val = btn.querySelector(".pa-timer-val");
  btn.classList.toggle("is-timing", mine && !t.done);
  if (!val) return;
  if (mine && t.done) val.textContent = "done";
  else if (mine) val.textContent = paperRestClock(Math.ceil((t.endsAt - Date.now()) / 1000));
  else val.textContent = "start " + paperRestClock(Number(btn.dataset.secs));
}
function paperPaintSetTimerCells() {
  document.querySelectorAll(".paper-action-timer").forEach(paperPaintSetTimerCell);
}
function paperBuildSetTimerCell(block, ei, si, secs) {
  const btn = document.createElement("button");
  btn.className = "paper-action-weight paper-action-timer";
  btn.dataset.timerKey = inputKey(block.id, ei, si, "timer");
  btn.dataset.secs = String(secs);
  btn.innerHTML = `<span class="pa-weight-label">Timer</span><span class="pa-timer-val"></span>`;
  paperPaintSetTimerCell(btn);
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const t = _paperSetTimer;
    const mine = !!(t && btn.dataset.timerKey === inputKey(t.bid, t.ei, t.si, "timer"));
    if (mine) paperStopSetTimer();
    else paperStartSetTimer(block.id, ei, si, secs);
    if (navigator.vibrate) navigator.vibrate(10);
  });
  if (typeof paperWirePress === "function") paperWirePress(btn);
  return btn;
}

// ── What the bar is logging ────────────────────────────────────
// The bar used to say only "set 1 of 4": no lift, no reps, while the row it
// logs was usually off screen. It names both now. `reps` is the number the
// active row shows, which is what Log set records. With `canEdit` the reps
// are a button (paperWireBarReps).
function paperBarSetLabel(ex, reps, setIdx, totalSets, canEdit) {
  const amount = escapeHtml(paperAmountText(ex, reps));
  const repsHtml = (reps == null || reps === "") ? ""
    : canEdit ? `<button type="button" class="pa-label-reps pa-reps-btn" aria-label="Change reps, ${amount}">${amount}</button>`
    : `<span class="pa-label-reps">${amount}</span>`;
  return `<span class="pa-label-lift">${escapeHtml(ex.name || "")}</span>${repsHtml}`
    + `<span class="pa-label-target">set ${setIdx + 1} of ${totalSets}</span>`;
}

// The bar's reps open the row's own editor for the set about to be logged,
// just above the thumb. They were plain text: a set that missed the plan
// meant finding the number up on its row, which doesn't look tappable, or
// letting Log set save the planned reps (F51).
function paperWireBarReps(bar, block, ex, exIdx, setIdx, bw) {
  const btn = bar.querySelector(".pa-reps-btn");
  if (!btn) return;
  paperWireNumberTap(btn, () => {
    // Between a tap on Log set and the redraw, the bar still shows the set
    // just logged. A touch then would edit that one, not the next.
    const log = bar.querySelector(".paper-action-log");
    if (log && log.disabled) return;
    openInlineEditor(btn, "r", block, ex, null, exIdx, setIdx, bw);
  });
}

// ── List view follows the set being logged ─────────────────────
// The bar is pinned to the bottom and the list never moved, so after Start
// and after every log the next set sat under the bar or below the fold.
// Bring its lift's name and the set into view, but only when the active set
// has changed since the last follow: a tap that leaves it where it was (the
// weight stepper, a tick on another row, an inline edit) never moves the
// page under the lifter's thumb.
let _paperFollowKey = null;
function paperFollowActiveRow(row, key) {
  // A row a later render already replaced measures as zero and would read as
  // "in view"; a hidden screen has no layout. Neither counts as followed.
  if (!row || !row.isConnected || key === _paperFollowKey) return;
  const bar = document.querySelector(".paper-action-bar");
  const br = bar && bar.getBoundingClientRect();
  if (!br || !br.height) return; // not laid out (jsdom, hidden screen)
  _paperFollowKey = key;
  const r = row.getBoundingClientRect();
  const exEl = row.closest(".paper-exercise");
  const head = exEl && exEl.querySelector(".paper-exercise-head");
  const top = head ? head.getBoundingClientRect().top : r.top;
  const TOP = 104; // clears the MENU note in the top corner
  const GAP = 12;
  if (top >= 0 && r.bottom <= br.top - GAP) return; // name and set both in view
  // When the day's title is still on screen (the moment after Start), move
  // only as far as clears the bar if that keeps the title in view. A
  // newcomer's first set sat a few pixels under the bar's clearance, so the
  // jump below put the warm-up at the top with no word of what the day was
  // (F68). Later in the session the title is long gone and this never fires.
  const clear = r.bottom - (br.top - GAP);
  const title = document.getElementById("dayName");
  const tr = title && title.getBoundingClientRect();
  if (top >= 0 && tr && tr.height && tr.top >= 0 && tr.top - clear >= 0) {
    const calm = window.matchMedia
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollBy({ top: clear, behavior: calm ? "auto" : "smooth" });
    return;
  }
  let delta = top - TOP;
  // A long set list: keep the set itself clear of the bar first.
  if (r.bottom - delta > br.top - GAP) delta = r.bottom - (br.top - GAP);
  const reduce = window.matchMedia
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollBy({ top: delta, behavior: reduce ? "auto" : "smooth" });
}

function paperBuildActionBar(day, block, activeExIdx, activeSetIdx, allDone, bi) {
  const bar = document.createElement("div");
  bar.className = "paper-action-bar";

  // A day added via addTrainingDay starts with no blocks, so callers can hand
  // us nothing to act on. Return the inert bar rather than dereferencing it —
  // this used to throw and take the whole workout render down with it.
  if (!block || !block.exercises || !block.exercises.length) return bar;

  const ex = block.exercises[activeExIdx] || block.exercises[0];
  const lib = (typeof LIB_BY_ID !== "undefined") ? (LIB_BY_ID[ex.exId] || ex) : ex;
  const bw = lib.bodyweight;
  const isKg = (typeof state !== "undefined" && state.unit === "kg");
  const unit = isKg ? "kg" : "lb";
  const step = isKg ? 2.5 : 5;

  // Day-wide completion totals — used for the all-done label so finishing
  // reads as "11/11 logged" rather than the per-exercise count.
  let _daySetsTotal = 0, _daySetsDone = 0;
  if (day && day.blocks) {
    for (const b of day.blocks) {
      if (!b.exercises) continue;
      for (let _ei = 0; _ei < b.exercises.length; _ei++) {
        const _e = b.exercises[_ei];
        if (_e.isWarmup) continue;
        const _n = _e.sets || 3;
        for (let _si = 0; _si < _n; _si++) {
          _daySetsTotal++;
          if ((typeof getInput === "function")
              && getInput(inputKey(b.id, _ei, _si, "status"), null) === "done") _daySetsDone++;
        }
      }
    }
  }

  // Focus view passes the focused block's own allDone. Only the whole day
  // may offer Finish: finishWorkout() fills every untouched set with
  // defaults, so a Finish shown after one block saved sets nobody lifted.
  // When this block is done and others still have sets, the stamp carries
  // the lifter to the next of those blocks instead.
  const dayDone = allDone && _daySetsDone >= _daySetsTotal;
  const nextOpenBi = (allDone && !dayDone) ? paperFindNextOpenBlockIdx(day, bi) : null;
  const nextOpenBlock = nextOpenBi != null ? day.blocks[nextOpenBi] : null;

  // Quiet label — the breathing active-set row above narrates context;
  // here we only echo "set n of total" so the bar stays informative but quiet.
  const lbl = document.createElement("div");
  lbl.className = "paper-action-edit-label";
  let barAmount = null; // the amount the active row shows, which Log set records
  if (nextOpenBlock) {
    const nextName = nextOpenBlock.name ? ` &middot; ${escapeHtml(nextOpenBlock.name)}` : "";
    lbl.innerHTML = `<span class="pa-label-target">${escapeHtml(block.letter || "block")} done &middot; next: ${escapeHtml(nextOpenBlock.letter || "")}${nextName}</span>`;
  } else if (allDone) {
    lbl.innerHTML = `<span class="pa-label-target">workout complete &middot; ${_daySetsDone}/${_daySetsTotal}</span>`;
  } else {
    // Same reps default as the set row (paperRenderSetsTable).
    const lastR = (typeof getLastSetsFor === "function") ? getLastSetsFor(ex.exId || ex.name) : [];
    const lastSetR = lastR[activeSetIdx] || lastR[lastR.length - 1];
    const rptOn = (typeof rptEffectiveScheme === "function") && !!rptEffectiveScheme(block, ex, activeExIdx);
    const rptR = rptOn ? rptPlannedSet(block, ex, activeExIdx, activeSetIdx) : null;
    const defR = rptR ? rptR.reps : setRepsDefault(ex, lastSetR);
    const reps = (typeof getInput === "function")
      ? getInput(inputKey(block.id, activeExIdx, activeSetIdx, "r"), defR) : defR;
    barAmount = reps;
    lbl.classList.add("has-lift");
    lbl.innerHTML = paperBarSetLabel(ex, reps, activeSetIdx, ex.sets || 3, !ex.isTime && !ex.isDistance);
  }
  bar.appendChild(lbl);
  paperWireBarReps(bar, block, ex, activeExIdx, activeSetIdx, bw);

  const row = document.createElement("div");
  row.className = "paper-action-row";

  // REST button — shows this set's rest length, and counts down while a
  // rest runs (paperPaintRestCell).
  const restBtn = document.createElement("button");
  restBtn.className = "paper-action-rest";
  const restSec = paperRestSecFor(block, ex);
  const restStr = restSec > 0 ? paperRestClock(restSec) : "none";
  restBtn.dataset.restLabel = restStr;
  restBtn.innerHTML = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
         style="filter:url(#paper-roughen);">
      <circle cx="12" cy="13" r="8"/>
      <path d="M12 9v4l2 2"/>
      <line x1="9" y1="2" x2="15" y2="2"/>
      <line x1="12" y1="2" x2="12" y2="4"/>
    </svg>
    <span class="pa-rest-lbl">Rest</span>
    <span class="pa-rest-val">${restStr}</span>
  `;
  paperPaintRestCell(restBtn);
  restBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (typeof openStandaloneTimer === "function") openStandaloneTimer(restSec);
    if (navigator.vibrate) navigator.vibrate(10);
  });
  if (typeof paperWirePress === "function") paperWirePress(restBtn);
  row.appendChild(restBtn);

  // The weight stepper and Swap act on the set this bar would log next. Once
  // there is none (this block done in focus view, or the whole day done)
  // they used to fall back to set 1 of a block already logged: a "+" meant
  // for the next lift rewrote that set's saved weight, and could mark it a
  // PR. So draw them only while a set is left to log. A logged set is still
  // changed from its own row.
  if (!allDone) {
    // WEIGHT stepper (skip for bodyweight)
    const wWrap = document.createElement("div");
    wWrap.className = "paper-action-weight";
    if (paperIsUnloadedTimedOrDistance(ex, bw)) {
      wWrap.classList.add("paper-action-weight-none");
      wWrap.setAttribute("aria-hidden", "true");
    } else if (bw) {
      wWrap.classList.add("paper-action-weight-bw");
      wWrap.innerHTML = `<div class="pa-weight-label">Weight</div><div class="pa-weight-bw">BW</div>`;
    } else {
      const wkey = inputKey(block.id, activeExIdx, activeSetIdx, "w");
      const last = (typeof getLastSetsFor === "function") ? getLastSetsFor(ex.exId || ex.name) : [];
      const lastSet = last[activeSetIdx] || last[last.length - 1];
      const rptDef = (typeof rptPlannedSet === "function")
        ? rptPlannedSet(block, ex, activeExIdx, activeSetIdx) : null;
      const cur = (typeof getInput === "function")
        ? getInput(wkey, rptDef ? (rptDef.weight ?? 0) : (lastSet?.weight ?? ex.defaultWeight ?? 0)) : 0;
      wWrap.innerHTML = `
        <div class="pa-weight-label">Weight</div>
        <div class="pa-weight-row">
          <button class="pa-weight-step pa-weight-minus" aria-label="Decrease weight">&minus;</button>
          <div class="pa-weight-val"><span class="pa-weight-num">${cur}</span><span class="pa-weight-unit">${unit}</span></div>
          <button class="pa-weight-step pa-weight-plus" aria-label="Increase weight">+</button>
        </div>
      `;
      const minus = wWrap.querySelector(".pa-weight-minus");
      const plus = wWrap.querySelector(".pa-weight-plus");
      const apply = (delta) => {
        const v = Math.max(0, Number(cur) + delta);
        if (typeof saveInput === "function") saveInput(wkey, v);
        if (navigator.vibrate) navigator.vibrate(5);
        if (typeof renderWorkoutScreen === "function") renderWorkoutScreen();
      };
      minus.addEventListener("click", (e) => { e.stopPropagation(); apply(-step); });
      plus.addEventListener("click", (e) => { e.stopPropagation(); apply(+step); });
      if (typeof paperWirePress === "function") {
        paperWirePress(minus);
        paperWirePress(plus);
      }
    }
    // An unloaded timed set gets its timer in this cell instead.
    const timerSecs = Number(barAmount);
    row.appendChild((ex.isTime && paperIsUnloadedTimedOrDistance(ex, bw) && timerSecs > 0)
      ? paperBuildSetTimerCell(block, activeExIdx, activeSetIdx, timerSecs) : wWrap);

    // SWAP button
    const swapBtn = document.createElement("button");
    swapBtn.className = "paper-action-swap";
    swapBtn.innerHTML = `
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
           stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
           style="filter:url(#paper-roughen);">
        <path d="M3 7 L17 7 L13 3"/>
        <path d="M21 17 L7 17 L11 21"/>
      </svg>
      <span>Swap</span>
    `;
    swapBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (typeof openSidebar === "function") {
        const libEx = (typeof LIB_BY_ID !== "undefined") ? LIB_BY_ID[ex.exId] : null;
        const cat = libEx ? libEx.cat : (block.type === "warmup" ? "Warmup" : null);
        const swapBi = (bi != null) ? bi : state.focusBlockIdx;
        openSidebar(cat, swapBi, activeExIdx);
      }
    });
    if (typeof paperWirePress === "function") paperWirePress(swapBtn);
    row.appendChild(swapBtn);
  }

  // LOG SET / FINISH — primary stamp. When the day is done, the same red
  // stamp slot becomes the finish action — saves the session via the canonical
  // finishWorkout() path (with autoCompleteUntouched, so any sets the user
  // marked done without filling values get the prescribed defaults).
  const logBtn = document.createElement("button");
  logBtn.className = "paper-action-log"
    + (dayDone ? " paper-action-finish" : nextOpenBlock ? " paper-action-next" : "");
  logBtn.innerHTML = dayDone ? `
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 12 l4 4 L14 8"/>
      <path d="M10 12 l4 4 L20 6"/>
    </svg>
    <span>Finish</span>
  ` : nextOpenBlock ? `
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 12 H19"/>
      <path d="M13 6 L19 12 L13 18"/>
    </svg>
    <span>Next: ${escapeHtml(nextOpenBlock.letter || "")}</span>
  ` : `
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M5 12 l5 5 L20 6"/>
    </svg>
    <span>Log set</span>
  `;
  logBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (nextOpenBlock) {
      // Same move as the focus view's next chevron, aimed at open work.
      state.workoutView = "focus";
      state.focusBlockIdx = nextOpenBi;
      state.focusExIdx = 0;
      if (navigator.vibrate) navigator.vibrate(10);
      if (typeof renderWorkoutScreen === "function") renderWorkoutScreen();
      return;
    }
    if (dayDone) {
      // Reset dayChosen so finishWorkout()'s render lands on the day picker
      // (home) instead of the rotated next-day's empty chapters view.
      // Mirrors exitWorkout()'s behavior in 13-start-finish.js.
      state.dayChosen = false;
      if (typeof finishWorkout === "function") finishWorkout();
      if (navigator.vibrate) navigator.vibrate([15, 40, 15]);
      return;
    }
    if (logBtn.disabled) return;

    // Hero moment: bloom from the active row before data + rerender.
    const activeRow = document.querySelector(".paper-focus-active-set");
    if (activeRow && typeof paperInkBloom === "function") {
      paperInkBloom(activeRow);
    }

    const statusKey = inputKey(block.id, activeExIdx, activeSetIdx, "status");
    if (typeof saveInput === "function") saveInput(statusKey, "done");
    if (typeof showHeaderRest === "function") showHeaderRest(restSec, statusKey);

    // Vibration synced with bottom of button compress (~50ms in), not tap start.
    setTimeout(() => { if (navigator.vibrate) navigator.vibrate(15); }, 50);

    // Defer rerender until bloom + strike-draw envelope completes (~320ms).
    logBtn.disabled = true;
    setTimeout(() => {
      if (typeof renderWorkoutScreen === "function") renderWorkoutScreen();
    }, 320);
  });
  if (typeof paperWirePress === "function") paperWirePress(logBtn);
  row.appendChild(logBtn);

  bar.appendChild(row);

  // Save & exit chip — quiet secondary action, only mid-workout. When the
  // day is complete, Finish IS the resolution, so we don't show a parallel
  // exit affordance. Mirrors the "Save & exit workout" item in the paper
  // menu sheet so users have two paths to the same openExitWorkoutSheet().
  // Keyed on the day, not the block: ending early after one block is a
  // Save & exit (logged sets only), never a Finish.
  if (!dayDone) {
    const exitRow = document.createElement("div");
    exitRow.className = "paper-action-exit-row";
    const exitBtn = document.createElement("button");
    exitBtn.type = "button";
    exitBtn.className = "paper-action-exit";
    exitBtn.textContent = "Save & exit";
    exitBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (typeof openExitWorkoutSheet === "function") openExitWorkoutSheet();
      if (navigator.vibrate) navigator.vibrate(8);
    });
    if (typeof paperWirePress === "function") paperWirePress(exitBtn);
    exitRow.appendChild(exitBtn);
    bar.appendChild(exitRow);
  }

  return bar;
}

function paperRenderFocusView(container, day) {
  if (!day || !day.blocks || !day.blocks.length) return;
  // Clamp focusBlockIdx into a real block range (no cooldown handling here).
  let bi = state.focusBlockIdx;
  if (bi == null || bi < 0 || bi >= day.blocks.length) bi = 0;
  state.focusBlockIdx = bi;
  const block = day.blocks[bi];
  const total = day.blocks.length;

  const wrap = document.createElement("div");
  wrap.className = "paper-focus-view";

  // ── TOP BAR ──
  const top = document.createElement("div");
  top.className = "paper-focus-topbar";

  const back = document.createElement("button");
  back.className = "paper-focus-back";
  back.setAttribute("aria-label", "Back to overview");
  back.innerHTML = `
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor"
         stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
         style="filter:url(#paper-roughen);">
      <path d="M13 4 L6 10 L13 16"/>
    </svg>
  `;
  const exitFocus = () => {
    state.workoutView = "chapters";
    state.focusBlockIdx = null;
    state.focusExIdx = 0;
    if (typeof renderWorkoutScreen === "function") renderWorkoutScreen();
  };
  back.addEventListener("click", (e) => { e.stopPropagation(); exitFocus(); });
  top.appendChild(back);

  const crumb = document.createElement("div");
  crumb.className = "paper-focus-breadcrumb";
  crumb.textContent = day.name || day.label || "Workout";
  top.appendChild(crumb);

  const pageInd = document.createElement("div");
  pageInd.className = "paper-focus-pageind";
  pageInd.textContent = (bi + 1) + " / " + total;
  top.appendChild(pageInd);

  const close = document.createElement("button");
  close.className = "paper-focus-close";
  close.setAttribute("aria-label", "Close focus view");
  close.innerHTML = `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         stroke-width="2" stroke-linecap="round"
         style="filter:url(#paper-roughen);">
      <path d="M6 6 L18 18 M18 6 L6 18"/>
    </svg>
  `;
  close.addEventListener("click", (e) => { e.stopPropagation(); exitFocus(); });
  top.appendChild(close);

  wrap.appendChild(top);

  // ── TITLE ROW with prev/next chevrons ──
  const titleRow = document.createElement("div");
  titleRow.className = "paper-focus-title-row";

  const prevIdx = paperFindNextBlockIdx(day, bi, -1);
  const nextIdx = paperFindNextBlockIdx(day, bi, +1);

  const prevChev = document.createElement("button");
  prevChev.className = "paper-focus-chev paper-focus-chev-prev" + (prevIdx == null ? " disabled" : "");
  prevChev.setAttribute("aria-label", "Previous block");
  prevChev.disabled = prevIdx == null;
  prevChev.innerHTML = `
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
         style="filter:url(#paper-roughen);">
      <path d="M15 5 L8 12 L15 19"/>
    </svg>
  `;
  prevChev.addEventListener("click", (e) => {
    e.stopPropagation();
    if (prevIdx == null) return;
    state.focusBlockIdx = prevIdx;
    state.focusExIdx = 0;
    if (typeof renderWorkoutScreen === "function") renderWorkoutScreen();
  });
  if (typeof paperWirePress === "function") paperWirePress(prevChev);
  titleRow.appendChild(prevChev);

  const title = document.createElement("div");
  title.className = "paper-focus-title";
  const isSuperset = (block.exercises || []).length > 1;
  // NOW marker lives on the superset title — user works the whole superset,
  // not one exercise at a time.
  const blockHasIncomplete = (() => {
    for (const ex of (block.exercises || [])) {
      if (ex.isWarmup) continue;
      const n = ex.sets || 3;
      for (let i = 0; i < n; i++) {
        const st = (typeof getInput === "function")
          ? getInput(inputKey(block.id, 0, i, "status"), null) : null;
        if (st !== "done") return true;
      }
    }
    return false;
  })();
  title.innerHTML = `<span class="paper-focus-title-name">${escapeHtml((block.name || "") + (isSuperset ? " (superset)" : ""))}</span>${blockHasIncomplete ? '<span class="paper-focus-title-now">&middot; NOW</span>' : ''}`;
  titleRow.appendChild(title);

  const nextChev = document.createElement("button");
  nextChev.className = "paper-focus-chev paper-focus-chev-next" + (nextIdx == null ? " disabled" : "");
  nextChev.setAttribute("aria-label", "Next block");
  nextChev.disabled = nextIdx == null;
  nextChev.innerHTML = `
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
         style="filter:url(#paper-roughen);">
      <path d="M9 5 L16 12 L9 19"/>
    </svg>
  `;
  nextChev.addEventListener("click", (e) => {
    e.stopPropagation();
    if (nextIdx == null) return;
    state.focusBlockIdx = nextIdx;
    state.focusExIdx = 0;
    if (typeof renderWorkoutScreen === "function") renderWorkoutScreen();
  });
  if (typeof paperWirePress === "function") paperWirePress(nextChev);
  titleRow.appendChild(nextChev);

  wrap.appendChild(titleRow);

  // Rest hint — tap to open timer
  const restCfg = block.exercises[0]?.rest;
  const restSec = restCfg || 90;
  const restLine = document.createElement("button");
  restLine.type = "button";
  restLine.className = "paper-focus-restline paper-focus-restline-btn";
  const fmt = (typeof formatRest === "function") ? formatRest(restSec) : (restSec + "s");
  restLine.textContent = restCfg ? ("rest " + fmt + " between rounds") : "rest timer";
  restLine.setAttribute("aria-label", "Open rest timer");
  restLine.addEventListener("click", (e) => {
    e.stopPropagation();
    if (typeof openStandaloneTimer === "function") openStandaloneTimer(restSec);
    if (navigator.vibrate) navigator.vibrate(10);
  });
  if (typeof paperWirePress === "function") paperWirePress(restLine);
  wrap.appendChild(restLine);

  // ── EXERCISE LIST ──
  const active = paperFindActiveSet(block);
  const exList = document.createElement("div");
  exList.className = "paper-focus-exlist";
  (block.exercises || []).forEach((ex, ei) => {
    // In a superset, all partner exercises are equally "active" — user is
    // working the whole superset. No per-exercise size/emphasis distinction.
    const exWrap = document.createElement("div");
    exWrap.className = "paper-focus-exercise";

    const head = document.createElement("div");
    head.className = "paper-focus-ex-head";
    const numLabel = `${block.letter}${isSuperset ? (ei + 1) : ""}`;
    const nSets = ex.sets || 3;
    const rptSpec = (typeof rptSpecText === "function") ? rptSpecText(ex, block, ei) : null;
    const targetSpec = rptSpec || `${nSets} &times; ${ex.reps || "?"}`;
    head.innerHTML = `${paperExTitleHtml("paper-focus-ex", numLabel, ex.name, targetSpec, rptSpec ? "" : paperTempoWords(ex))}
      <button class="paper-ex-edit" aria-label="Edit sets" title="Edit sets">&#9998;</button>
      <button class="paper-ex-swap" aria-label="Swap exercise">&hArr;</button>
      <button class="paper-ex-menu" aria-label="Exercise menu">&middot;&middot;&middot;</button>
    `;
    head.querySelector(".paper-ex-edit").addEventListener("click", (e) => {
      e.stopPropagation();
      if (typeof openSetEditor !== "function") return;
      const lib = (typeof LIB_BY_ID !== "undefined") ? (LIB_BY_ID[ex.exId] || ex) : ex;
      const bw = lib.bodyweight;
      const nSets = ex.sets || 3;
      let target = 0;
      for (let i = 0; i < nSets; i++) {
        const st = (typeof getInput === "function")
          ? getInput(inputKey(block.id, ei, i, "status"), null) : null;
        if (st !== "done") { target = i; break; }
      }
      openSetEditor(block, ex, bi, ei, target, bw);
    });
    head.querySelector(".paper-ex-swap").addEventListener("click", (e) => {
      e.stopPropagation();
      if (typeof openSidebar === "function") {
        const libEx = (typeof LIB_BY_ID !== "undefined") ? LIB_BY_ID[ex.exId] : null;
        const cat = libEx ? libEx.cat : (block.type === "warmup" ? "Warmup" : null);
        openSidebar(cat, bi, ei);
      }
    });
    head.querySelector(".paper-ex-menu").addEventListener("click", (e) => {
      e.stopPropagation();
      if (typeof openExerciseMenu === "function") openExerciseMenu(block, ex, bi, ei);
    });
    const focusNameEl = head.querySelector(".paper-focus-ex-name");
    if (focusNameEl && !ex.isWarmup) {
      focusNameEl.style.cursor = "pointer";
      focusNameEl.addEventListener("click", (e) => {
        e.stopPropagation();
        if (typeof openSetEditor !== "function") return;
        const lib = (typeof LIB_BY_ID !== "undefined") ? (LIB_BY_ID[ex.exId] || ex) : ex;
        const bw = lib.bodyweight;
        let target = 0;
        for (let i = 0; i < nSets; i++) {
          const st = (typeof getInput === "function")
            ? getInput(inputKey(block.id, ei, i, "status"), null) : null;
          if (st !== "done") { target = i; break; }
        }
        openSetEditor(block, ex, bi, ei, target, bw);
      });
    }
    exWrap.appendChild(head);
    const howTo = paperHowToLine(ex);
    if (howTo) exWrap.appendChild(howTo);

    // Session-only scheme badge (mirrors paperRenderExercise)
    if (typeof rptSessionOverride === "function" && rptSessionOverride(block, ei)) {
      const badge = document.createElement("div");
      badge.className = "paper-rpt-session-badge";
      badge.textContent = "rpt · session only";
      exWrap.appendChild(badge);
    }

    if (ex.notes) exWrap.appendChild(paperPlanNote(block, ex, ei, "paper-focus-ex-note"));

    if (!ex.isWarmup) {
      const setsTable = paperRenderSetsTable(block, ex, bi, ei);
      // Margin Glow: tag the currently-active set row with a breathing band.
      if (ei === active.exIdx && !active.allDone) {
        const activeRow = setsTable.querySelector(
          `.paper-set-row[data-set-idx="${active.setIdx}"]`
        );
        if (activeRow) activeRow.classList.add("paper-focus-active-set");
      }
      exWrap.appendChild(setsTable);
    } else {
      const w = document.createElement("button");
      w.className = "paper-warmup-done";
      w.textContent = "☐ mark warm-up done";
      w.addEventListener("click", function() {
        this.classList.toggle("done");
        this.textContent = this.classList.contains("done") ? "☒ warm-up done" : "☐ mark warm-up done";
        if (navigator.vibrate) navigator.vibrate(10);
      });
      exWrap.appendChild(w);
    }

    exList.appendChild(exWrap);
  });
  wrap.appendChild(exList);

  // ── PAGE DOTS ──
  const dots = document.createElement("div");
  dots.className = "paper-focus-dots";
  for (let i = 0; i < total; i++) {
    const d = document.createElement("button");
    d.className = "paper-focus-dot" + (i === bi ? " active" : "");
    d.setAttribute("aria-label", "Go to block " + (i + 1));
    d.addEventListener("click", (e) => {
      e.stopPropagation();
      state.focusBlockIdx = i;
      state.focusExIdx = 0;
      if (typeof renderWorkoutScreen === "function") renderWorkoutScreen();
    });
    dots.appendChild(d);
  }
  wrap.appendChild(dots);

  const swipeHint = document.createElement("div");
  swipeHint.className = "paper-focus-swipe-hint";
  swipeHint.textContent = "← swipe between blocks →";
  wrap.appendChild(swipeHint);

  // ── ACTION BAR ──
  wrap.appendChild(paperBuildActionBar(day, block, active.exIdx, active.setIdx, active.allDone, bi));

  container.appendChild(wrap);
}

if (typeof window !== "undefined") {
  window.paperRenderBlock = paperRenderBlock;
  window.paperRenderExercise = paperRenderExercise;
  window.paperRenderSetsTable = paperRenderSetsTable;
  window.paperWireSetRow = paperWireSetRow;
  window.paperWireNumberTap = paperWireNumberTap;
  window.paperRebuildBottomNav = paperRebuildBottomNav;
  window.paperUpdateActiveNavTab = paperUpdateActiveNavTab;
  window.paperRenderDayPicker = paperRenderDayPicker;
  window.paperBuildDayCard = paperBuildDayCard;
  window.paperRenderFocusView = paperRenderFocusView;
  window.paperBuildActionBar = paperBuildActionBar;
  window.paperFindActiveSet = paperFindActiveSet;
  window.paperFindDayActiveSet = paperFindDayActiveSet;
  window.paperOpenNavMenu = paperOpenNavMenu;
}
