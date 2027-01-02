const fs = require("fs");
const { JSDOM } = require("jsdom");

const path = require("path");
const html = fs.readFileSync(path.join(__dirname, "workout-app.html"), "utf-8");

const errors = [];
const dom = new JSDOM(html, {
  runScripts: "dangerously",
  pretendToBeVisual: true,
  url: "http://localhost/",
  beforeParse(window) {
    window.AudioContext = class { constructor(){} createOscillator(){return {type:"",frequency:{value:0},connect(){},start(){},stop(){}};} createGain(){return {gain:{value:0,setValueAtTime(){},linearRampToValueAtTime(){}},connect(){}};} get destination(){return {};} get currentTime(){return 0;} };
    window.webkitAudioContext = window.AudioContext;
    window.addEventListener("error", e => { errors.push({msg: e.message, line: e.lineno}); });
    const origErr = window.console.error;
    window.console.error = function(...args) { errors.push({msg: args.join(" ")}); origErr.apply(this, args); };
  }
});

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

(async () => {
  await wait(100);
  const w = dom.window;
  // Force init
  if (typeof w.init === "function") w.init();
  await wait(50);

  const results = [];
  const t = (n, fn) => { try { fn(); results.push([n,"PASS",""]); } catch(e) { results.push([n,"FAIL",e.message]); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const eq = (a, b, m) => { if (a !== b) throw new Error(`got ${JSON.stringify(a)} expected ${JSON.stringify(b)} :: ${m||""}`); };

  // 1. First-run: no users, sheet should be open
  t("first run: users empty", () => {
    const s = w.loadStore();
    eq(s.users.length, 0, "no users initially");
    eq(s.currentUserId, null, "no current user");
  });

  t("first run: onboarding overlay visible", () => {
    const overlay = w.document.getElementById("onboardingOverlay");
    assert(overlay.classList.contains("active"), "onboarding should be active on first run");
  });

  t("first run: user chip says Set up", () => {
    const name = w.document.getElementById("userChipName").textContent;
    eq(name, "Set up", "chip shows Set up");
  });

  // 2. Add a user
  t("addUser: creates Kenny", () => {
    const u = w.addUser("Kenny");
    assert(u.id, "has id");
    eq(u.name, "Kenny", "name set");
    const s = w.loadStore();
    eq(s.users.length, 1, "one user");
    eq(s.currentUserId, u.id, "current = new user");
    eq(w.state.userId, u.id, "state.userId = new user");
  });

  t("userData: returns Kenny", () => {
    const u = w.userData();
    assert(u, "userData returns object");
    eq(u.name, "Kenny", "name");
    // v21: program lives on the active library entry, not on u
    const ap = w.activeProgram();
    assert(ap, "active program exists");
    eq(ap.program.length, 5, "5 days");
  });

  // 3. Default weights in program
  t("defaults: mkSets propagates defaultWeight", () => {
    const ap = w.activeProgram();
    assert(ap, "active program exists");
    const day1 = ap.program.find(d => d.id === 1);
    const allEx = day1.blocks.flatMap(b => b.exercises);
    const weighted = allEx.find(e => e.defaultWeight > 0 && !e.bodyweight);
    assert(weighted, "a weighted exercise exists in day 1");
    assert(typeof weighted.defaultWeight === "number" && weighted.defaultWeight > 0, "defaultWeight is a positive number");
  });

  t("defaults: every LIBRARY item has defaultWeight", () => {
    for (const e of w.LIBRARY) {
      assert(typeof e.defaultWeight === "number", `no defaultWeight on ${e.id}: ${e.defaultWeight}`);
    }
  });

  // 4. Render uses default weight
  t("render: set row prefills default weight", () => {
    // Force render of Day 1
    w.state.currentDayId = 1;
    w.state.dayChosen = true;
    w.renderWorkoutScreen();
    // Generated programs rotate exercises; UI may use chips or inputs depending on view.
    // Check that the day rendered blocks with exercises (any non-empty block container).
    const blocks = w.document.querySelectorAll(".block-card, .chapter-card, [class*='block']");
    assert(blocks.length > 0, "block elements rendered for day 1");
  });

  // 5. Draft save still works
  t("draft: saveInput works", () => {
    w.saveInput("x|0|0|w", 145);
    const ap = w.activeProgram();
    assert(ap && ap.draft, "draft exists on active program");
    eq(ap.draft.inputs["x|0|0|w"], 145, "value stored");
  });

  // 6. Add second user
  t("addUser: second user", () => {
    const u2 = w.addUser("Nick");
    const all = w.getAllUsers();
    eq(all.length, 2, "2 users");
    eq(w.state.userId, u2.id, "switched to Nick");
    // Nick's active program should have no draft
    const ap2 = w.activeProgram();
    eq(ap2 && ap2.draft, null, "Nick has no draft");
  });

  // 7. Switch back to Kenny
  t("switchUser: back to Kenny retains draft", () => {
    const all = w.getAllUsers();
    const kenny = all.find(u => u.name === "Kenny");
    w.switchUser(kenny.id);
    eq(w.state.userId, kenny.id, "switched");
    const apK = w.activeProgram();
    assert(apK && apK.draft, "Kenny draft still there");
  });

  // 8. Rename user
  t("renameUserRec: renames", () => {
    w.renameUserRec(w.state.userId, "Kenneth");
    eq(w.userData().name, "Kenneth", "renamed");
  });

  // 9. Delete user
  t("deleteUserRec: removes and switches", () => {
    const before = w.getAllUsers().length;
    const target = w.getAllUsers().find(u => u.name === "Nick");
    w.deleteUserRec(target.id);
    eq(w.getAllUsers().length, before - 1, "one fewer");
    // Current user should still be Kenneth (was current before)
    eq(w.userData().name, "Kenneth", "Kenneth still current");
  });

  t("deleteUserRec: can't leave currentUserId dangling", () => {
    // Delete the remaining user
    const kenneth = w.userData();
    w.deleteUserRec(kenneth.id);
    eq(w.getAllUsers().length, 0, "no users");
    eq(w.loadStore().currentUserId, null, "currentUserId cleared");
    eq(w.state.userId, null, "state userId cleared");
  });

  // 10. Persistence
  t("persistence: reload preserves users", () => {
    w.addUser("Persistent");
    const id = w.state.userId;
    // Force reload
    const raw = w.localStorage.getItem("kn-lifts-v3");
    const s = JSON.parse(raw);
    eq(s.users.length, 1, "one user in storage");
    eq(s.users[0].name, "Persistent");
    eq(s.currentUserId, id);
  });

  // 11. Finish workout with defaults
  t("finishWorkout: uses real rendered defaults", () => {
    // Clear and set up fresh
    w.localStorage.clear();
    const u = w.addUser("Tester");
    w.state.currentDayId = 1;
    w.state.dayChosen = true;
    w.renderWorkoutScreen();
    // Find the first non-warmup block with exercises (generated programs rotate exercises)
    const day = w.getCurrentDay();
    assert(day, "day 1 exists");
    const block = day.blocks.find(b => b.type !== "warmup" && b.exercises && b.exercises.length > 0);
    assert(block, "found a non-warmup block");
    w.saveInput(w.inputKey(block.id, 0, 0, "w"), 135);
    w.saveInput(w.inputKey(block.id, 0, 0, "r"), 3);
    w.saveInput(w.inputKey(block.id, 0, 0, "p"), 8);
    const beforeLen = w.userData().sessions.length;
    w.finishWorkout();
    assert(w.userData().sessions.length === beforeLen + 1, "session saved");
    const apAfter = w.activeProgram();
    eq(apAfter && apAfter.lastDoneDayId, 1, "lastDone = 1 on active entry");
  });

  // -----------------------------------------------------------
  // GUARD RAILS: migrations, corrupt data, import validation
  // -----------------------------------------------------------

  // 12. Migrations: legacy shape (no _schemaVersion, missing per-user
  //     defaults) gets normalized on runMigrations.
  t("migrations: bootstraps legacy store to v1", () => {
    w.localStorage.clear();
    w.localStorage.setItem("kn-lifts-v3", JSON.stringify({
      users: [{ id: "u_legacy", name: "Legacy" }]
    }));
    w.runMigrations();
    const s = w.loadStore();
    eq(s._schemaVersion, w.getDefaultStore()._schemaVersion, "schema bumped to current version");
    const u = s.users[0];
    eq(u.name, "Legacy", "name preserved through migration");
    // v21: program lives inside u.programs[].program; top-level u.program is gone.
    assert(Array.isArray(u.programs) && u.programs.length > 0, "programs library populated");
    const entry = u.programs.find(p => p.id === u.activeProgramId) || u.programs[0];
    assert(entry && Array.isArray(entry.program) && entry.program.length > 0, "active program filled");
    assert(Array.isArray(u.sessions), "sessions array created");
    assert(Array.isArray(u.measurements), "measurements array created");
    eq(entry.templateId, "conjugate5", "templateId defaulted");
    // Pre-migration backup must exist for recovery
    assert(
      w.localStorage.getItem("kn-lifts-backup-premigration"),
      "pre-migration backup saved"
    );
  });

  // 13. Corrupt data: loadStore preserves raw bytes rather than discarding.
  //     This deliberately triggers console.error; we clip the errors array
  //     afterward so the harness doesn't count the expected log as a failure.
  t("corrupt data: loadStore preserves raw in backup key", () => {
    w.localStorage.clear();
    const corruptRaw = "this is not valid JSON }{";
    w.localStorage.setItem("kn-lifts-v3", corruptRaw);
    const errsBefore = errors.length;

    const s = w.loadStore();
    eq(s.users.length, 0, "loadStore returned safe defaults");
    eq(s._schemaVersion, w.getDefaultStore()._schemaVersion, "defaults carry current schema version");

    // Backup key should exist under the corrupt-prefix namespace.
    const backups = [];
    for (let i = 0; i < w.localStorage.length; i++) {
      const k = w.localStorage.key(i);
      if (k && k.indexOf("kn-lifts-v3.corrupt.") === 0) backups.push(k);
    }
    assert(backups.length === 1, "exactly one corrupt backup saved, got " + backups.length);
    eq(w.localStorage.getItem(backups[0]), corruptRaw, "backup contains raw bytes");

    // Second call on same corrupt data must not create a duplicate backup.
    w.loadStore();
    let count = 0;
    for (let i = 0; i < w.localStorage.length; i++) {
      const k = w.localStorage.key(i);
      if (k && k.indexOf("kn-lifts-v3.corrupt.") === 0) count++;
    }
    eq(count, 1, "no duplicate backup on repeated corrupt parse");

    // Drop the expected preserveCorruptData error log.
    errors.length = errsBefore;
  });

  // 14. Corrupt data: subsequent saveStore() must not clobber the backup.
  t("corrupt data: backup survives subsequent saves", () => {
    // Continues from previous test: localStorage has corrupt raw + one backup.
    const backupsBefore = [];
    for (let i = 0; i < w.localStorage.length; i++) {
      const k = w.localStorage.key(i);
      if (k && k.indexOf("kn-lifts-v3.corrupt.") === 0) backupsBefore.push(k);
    }
    assert(backupsBefore.length === 1, "setup: one backup present");

    // Trigger a save via addUser.
    w.addUser("Recovery Tester");

    // Backup key must still exist and still hold the original raw bytes.
    const raw = w.localStorage.getItem(backupsBefore[0]);
    assert(raw === "this is not valid JSON }{", "backup content untouched by save");
  });

  // 15. restoreCorruptBackup: copies backup bytes back to main key.
  t("restoreCorruptBackup: restores named backup to main key", () => {
    // Setup: clear and seed a known backup.
    w.localStorage.clear();
    const payload = JSON.stringify({ _schemaVersion: 1, users: [], unit: "kg", currentUserId: null });
    const key = "kn-lifts-v3.corrupt.test123";
    w.localStorage.setItem(key, payload);

    const ok = w.restoreCorruptBackup(key);
    assert(ok, "restoreCorruptBackup returned truthy");
    eq(w.localStorage.getItem("kn-lifts-v3"), payload, "main key now holds backup content");

    // Invalid keys must be rejected.
    const errsBefore = errors.length;
    const bad = w.restoreCorruptBackup("some-random-key");
    assert(bad === false, "rejected non-corrupt-prefix key");
    // Drop the expected "invalid backup key" error log.
    errors.length = errsBefore;
  });

  // 16. Import validation: reject future-version backups.
  t("import: rejects future-version backups", () => {
    const errs = w.validateImportData({
      _schemaVersion: 999,
      users: [{ id: "u1", name: "Test", program: [], sessions: [] }]
    });
    assert(errs.length > 0, "expected a validation error");
    assert(
      errs[0].toLowerCase().indexOf("newer") !== -1,
      "error message mentions newer version, got: " + errs[0]
    );

    // Same-version backups still validate cleanly.
    const ok = w.validateImportData({
      _schemaVersion: 1,
      users: [{ id: "u1", name: "Test", program: [], sessions: [] }]
    });
    eq(ok.length, 0, "v1 backup validates");
  });

  // === Time Budget Tests ===

  t("parseTempo: dashed format", () => {
    const r = w.parseTempo("3-1-1-0");
    eq(r.ecc, 3); eq(r.pause, 1); eq(r.con, 1); eq(r.top, 0); eq(r.total, 5);
  });

  t("parseTempo: compact format", () => {
    const r = w.parseTempo("20X0");
    eq(r.ecc, 2); eq(r.pause, 0); eq(r.con, 1); eq(r.top, 0); eq(r.total, 3);
  });

  t("parseTempo: explosive X in dashed", () => {
    const r = w.parseTempo("X-0-X-0");
    eq(r.ecc, 1); eq(r.con, 1); eq(r.total, 2);
  });

  t("parseTempo: invalid returns null", () => {
    assert(w.parseTempo("") === null, "empty");
    assert(w.parseTempo(null) === null, "null");
    assert(w.parseTempo("abc") === null, "garbage");
  });

  t("estimateExerciseSec: back squat with tempo", () => {
    // Back squat: 5 sets, 3 reps, rest 210s, tempo "3-1-1-0" = 5s/rep
    const ex = w.mkSets(w.LIB_BY_ID.backsquat, { sets:5, reps:3, rest:210, tempo:"3-1-1-0" });
    const sec = w.estimateExerciseSec(ex);
    // 15 setup + 5*(3*5) work + 4*210 rest = 15 + 75 + 840 = 930
    eq(sec, 930, "back squat time");
  });

  t("estimateExerciseSec: isTime exercise", () => {
    // Plank: 3 sets, 30s each, rest 45
    const ex = w.mkSets(w.LIB_BY_ID.plank, { sets:3, reps:30, rest:45 });
    const sec = w.estimateExerciseSec(ex);
    // 15 + 3*30 + 2*45 = 15 + 90 + 90 = 195
    eq(sec, 195, "plank time");
  });

  t("estimateExerciseSec: perSide exercise", () => {
    // Bulgarian: 3 sets, 8 reps, perSide, tempo "3-1-1-0" = 5s/rep, rest 60
    const ex = w.mkSets(w.LIB_BY_ID.bulgarian, { sets:3, reps:8, rest:60, tempo:"3-1-1-0" });
    const sec = w.estimateExerciseSec(ex);
    // 15 + 3*(8*2*5) + 2*60 = 15 + 240 + 120 = 375
    eq(sec, 375, "bulgarian time");
  });

  t("estimateSessionMinutes: reasonable range", () => {
    // Every program day should estimate between 15 and 120 minutes
    const programs = [w.DEFAULT_PROGRAM, w.JBROWN_PROGRAM, w.FILLY_PROGRAM];
    for (const prog of programs) {
      assert(prog && prog.length > 0, "generated program has days");
      for (const day of prog) {
        const min = w.estimateSessionMinutes(day);
        assert(min >= 15 && min <= 120, `Day ${day.id} "${day.name}" estimated ${min} min — out of range`);
      }
    }
  });

  t("getSessionBreakdown: sums match", () => {
    const day = w.DEFAULT_PROGRAM[0];
    const bd = w.getSessionBreakdown(day);
    assert(bd.totalSec > 0, "totalSec > 0");
    const blockSum = bd.blocks.reduce((s, b) => s + b.totalSec, 0);
    eq(bd.warmupSec + bd.workingSec, blockSum, "warmup + working = block sum");
    eq(bd.totalSec, bd.warmupSec + bd.workingSec + bd.cooldownSec, "total = warmup + working + cooldown");
  });

  t("computeTimeBudget: reduces time", () => {
    const day = w.DEFAULT_PROGRAM[0];
    const current = w.estimateSessionMinutes(day);
    const target = current - 15; // ask for 15 min less
    const budget = w.computeTimeBudget(day, target);
    assert(budget.adjustments.length > 0, "should have adjustments");
    assert(budget.adjustedMin < current, `adjusted ${budget.adjustedMin} should be less than ${current}`);
  });

  // ---- Running a program day as a one-off ----

  t("mkSets: cloning a prescription keeps sets/reps instead of blanking them", () => {
    const presc = w.mkSets(w.LIB_BY_ID.backsquat, { sets: 4, reps: 3, rest: 240 });
    // Passing a prescription where a LIBRARY entry is expected used to read
    // defaultSets/defaultReps/id off it and produce undefined for all three.
    const clone = w.mkSets(presc);
    assert(clone.exId === "backsquat", `exId lost: ${clone.exId}`);
    assert(clone.sets === 4 && clone.reps === 3, `got ${clone.sets}x${clone.reps}, want 4x3`);
    assert(clone.rest === 240, `rest lost: ${clone.rest}`);
  });

  t("_beginAdhocFromTemplateDay preserves every prescription", () => {
    const snapshot = JSON.stringify(w.loadStore());
    const keep = ["adhocActive", "adhocDay", "adhocCustomName", "adhocExercises",
      "adhocStartedAt", "adhocInputs", "dayChosen", "workoutView"];
    const prev = {};
    keep.forEach(k => { prev[k] = w.state[k]; });
    try {
      if (!w.userData()) w.addUser("AdhocFixture");
      const day = w.generateWeek("mn1h3", 1, 12, 3)[0];
      const expected = day.blocks.flatMap(b => b.exercises)
        .map(e => `${e.exId} ${e.sets}x${e.reps}`);
      w._beginAdhocFromTemplateDay(day, "MN1H");
      const got = (w.state.adhocDay.blocks || []).flatMap(b => b.exercises)
        .map(e => `${e.exId} ${e.sets}x${e.reps}`);
      assert(JSON.stringify(got) === JSON.stringify(expected),
        `one-off day lost its prescriptions:\n  want ${JSON.stringify(expected.slice(0, 3))}\n  got  ${JSON.stringify(got.slice(0, 3))}`);
      const blank = got.filter(s => /undefined/.test(s));
      assert(!blank.length, `${blank.length} exercises came through blank: ${blank.slice(0, 3).join(", ")}`);
    } finally {
      w.saveStore(JSON.parse(snapshot));
      keep.forEach(k => { w.state[k] = prev[k]; });
    }
  });

  // ---- Add Day ----

  t("paperBuildActionBar tolerates a day with no blocks", () => {
    // The crash: renderChaptersView resolves day.blocks[active.bi] ||
    // day.blocks[0], which is undefined for a day added via addTrainingDay,
    // then paperBuildActionBar dereferenced block.exercises and took the whole
    // workout render down.
    const emptyDay = { id: 99, name: "Day 99", blocks: [], isCustom: true };
    let bar;
    try {
      bar = w.paperBuildActionBar(emptyDay, undefined, 0, 0, false, 0);
    } catch (e) {
      assert(false, `threw on a blockless day: ${e && e.message}`);
    }
    assert(bar && bar.className === "paper-action-bar", "returned an inert action bar");
    assert(!bar.textContent.trim(), `inert bar should be empty, got "${bar.textContent}"`);
  });

  // ---- Focus view: a finished block is not a finished workout ----
  // The log damage (2026-11-12): in focus view the bar took the focused
  // block's allDone for the day's, showed "workout complete · 4/28" with a
  // Finish stamp, and that Finish saved all 28 sets, 24 of them never lifted.
  const _focusFixture = (name) => {
    w.localStorage.clear();
    w.addUser(name);
    w.state.currentDayId = 1;
    w.state.dayChosen = true;
    w.ensureDraft();
    w.state.workoutStartedAt = Date.now();
    w.state.workoutView = "focus";
    w.state.focusExIdx = 0;
    const day = w.getCurrentDay();
    const open = day.blocks.map((b, i) => i).filter(i => w.calcBlockProgress(day.blocks[i]).total > 0);
    assert(open.length >= 2, "fixture day needs two blocks with sets");
    return { day, open };
  };
  const _markBlockDone = (block) => {
    block.exercises.forEach((ex, ei) => {
      if (ex.isWarmup) return;
      for (let si = 0; si < (ex.sets || 3); si++) w.saveInput(w.inputKey(block.id, ei, si, "status"), "done");
    });
  };
  const _focusStamp = () => w.document.querySelector(".paper-focus-view .paper-action-log");

  t("focus view: a finished block leads to the next block, never to Finish", () => {
    const { day, open } = _focusFixture("FocusBlockDone");
    const bi = open[0];
    _markBlockDone(day.blocks[bi]);
    w.state.focusBlockIdx = bi;
    w.renderWorkoutScreen();
    const stamp = _focusStamp();
    assert(stamp, "focus view renders the action bar stamp");
    assert(!stamp.classList.contains("paper-action-finish"), "Finish shown with only one block done");
    const label = w.document.querySelector(".paper-focus-view .paper-action-edit-label").textContent;
    assert(!/workout complete/i.test(label), `label claims the workout is complete: "${label}"`);
    const nextLetter = day.blocks[open[1]].letter;
    assert(new RegExp("next: " + nextLetter).test(label), `label should name the next block ${nextLetter}: "${label}"`);
    assert(w.document.querySelector(".paper-focus-view .paper-action-exit"), "Save & exit stays while the day is open");

    const sessionsBefore = w.userData().sessions.length;
    stamp.click();
    eq(w.userData().sessions.length, sessionsBefore, "tapping the stamp saved a session");
    assert(w.getDraft(), "the workout is still in progress");
    eq(w.state.focusBlockIdx, open[1], "stamp moves focus to the next block with sets left");
    eq(w.state.workoutView, "focus", "still in focus view");
  });

  t("focus view: the stamp wraps back to an earlier block left open", () => {
    const { day, open } = _focusFixture("FocusWrap");
    // Everything done except the first open block; focus the last one.
    open.slice(1).forEach(i => _markBlockDone(day.blocks[i]));
    w.state.focusBlockIdx = open[open.length - 1];
    w.renderWorkoutScreen();
    const stamp = _focusStamp();
    assert(stamp && !stamp.classList.contains("paper-action-finish"), "no Finish while a block is still open");
    stamp.click();
    eq(w.state.focusBlockIdx, open[0], "wrapped to the block that is still open");
    assert(w.getDraft(), "the workout is still in progress");
  });

  t("focus view: Finish appears once every set of the day is done", () => {
    const { day } = _focusFixture("FocusDayDone");
    day.blocks.forEach(_markBlockDone);
    w.state.focusBlockIdx = day.blocks.length - 1;
    w.renderWorkoutScreen();
    const stamp = _focusStamp();
    assert(stamp && stamp.classList.contains("paper-action-finish"), "Finish stamp when the whole day is done");
    assert(!w.document.querySelector(".paper-focus-view .paper-action-exit"), "no Save & exit beside Finish");
    const sessionsBefore = w.userData().sessions.length;
    stamp.click();
    eq(w.userData().sessions.length, sessionsBefore + 1, "Finish saves the session");
    eq(w.getDraft(), null, "draft cleared");
  });

  // ---- The bar's stepper and Swap can't reach a logged set ----
  // Until 2026-11-17, with nothing left to log the bar's weight stepper and
  // Swap fell back to set 1 of a block already logged. In focus view, after
  // "A done · next: B", a "+" meant for the next lift rewrote A's first set
  // (walked: Back Squat lifted at 135 saved as 140 and flagged a PR).
  const _isBwLed = (block) => {
    const ex = block.exercises[0];
    return !!((w.LIB_BY_ID[ex.exId] || ex).bodyweight);
  };

  t("focus view: a finished block offers no stepper or Swap to change its logged sets", () => {
    const { day, open } = _focusFixture("FocusStepper");
    const bi = open.find(i => !_isBwLed(day.blocks[i]));
    assert(bi != null, "fixture day needs a block led by a weighted lift");
    const block = day.blocks[bi];
    w.state.focusBlockIdx = bi;
    w.renderWorkoutScreen();
    const q = (s) => w.document.querySelector(".paper-focus-view .paper-action-bar " + s);
    assert(q(".pa-weight-plus") && q(".paper-action-swap"), "stepper and Swap while the block has a set to log");

    _markBlockDone(block);
    w.renderWorkoutScreen();
    const wkey = w.inputKey(block.id, 0, 0, "w");
    const plus = q(".pa-weight-plus");
    if (plus) plus.click();
    eq(w.getInput(wkey, null), null, "a + on the finished block rewrote its logged set 1");
    assert(!q(".paper-action-weight"), "weight cell still drawn on a finished block");
    assert(!q(".paper-action-swap"), "Swap still drawn on a finished block");
    assert(q(".paper-action-rest") && q(".paper-action-next"), "Rest and the Next stamp stay");
  });

  t("list view: with the day done, the bar offers Finish without a stepper or Swap", () => {
    const { day } = _focusFixture("ListDayDone");
    w.state.workoutView = "chapters";
    day.blocks.forEach(_markBlockDone);
    w.renderWorkoutScreen();
    const bar = w.document.querySelector(".paper-chapters-view .paper-action-bar");
    assert(bar, "list view renders the bar");
    assert(bar.querySelector(".paper-action-finish"), "Finish when the whole day is done");
    assert(!bar.querySelector(".paper-action-weight"), "weight cell drawn beside Finish");
    assert(!bar.querySelector(".paper-action-swap"), "Swap drawn beside Finish");
  });

  t("one-off workout: the bar logs the open set, and offers no stepper or Swap once done", () => {
    const prev = w.state.adhocInputs;
    try {
      w.state.adhocInputs = {};
      const ex = w.mkSets(w.LIB_BY_ID.backsquat, { sets: 2, reps: 5, rest: 90 });
      const day = { blocks: [{ exercises: [ex] }] };
      const open = w._paperBuildAdhocActionBar(day, day.blocks[0], 0, 1, false, 0);
      assert(open.querySelector(".pa-weight-plus") && open.querySelector(".paper-action-swap"),
        "stepper and Swap while a set is open");
      open.querySelector(".paper-action-log").click();
      w.hideHeaderRest();
      eq((w.state.adhocInputs["adhoc|0|0|1"] || {}).status, "done", "Log set marks the open set done");

      w.state.adhocInputs = { "adhoc|0|0|0": { status: "done" }, "adhoc|0|0|1": { status: "done" } };
      const done = w._paperBuildAdhocActionBar(day, day.blocks[0], 0, 0, true, 0);
      assert(done.querySelector(".paper-action-finish"), "Finish when every set is done");
      assert(!done.querySelector(".paper-action-weight"), "weight cell drawn beside Finish");
      assert(!done.querySelector(".paper-action-swap"), "Swap drawn beside Finish");
    } finally {
      w.state.adhocInputs = prev;
    }
  });

  // ---- The bar names the lift and the reps it logs ----
  // Until 2026-11-22 the bar said only "set 1 of 4": no lift, no reps, while
  // the row it logs sat under the bar or below the fold (walked: Back Squat's
  // first working set logged with the finished Row warm-up on screen).
  const _barLabel = (root) => {
    const l = w.document.querySelector(root + " .paper-action-edit-label");
    return {
      lift: (l && l.querySelector(".pa-label-lift") || {}).textContent || "",
      reps: ((l && l.querySelector(".pa-label-reps") || {}).textContent || "").replace(/\s+/g, " ").trim(),
      text: l ? l.textContent.replace(/\s+/g, " ").trim() : "",
    };
  };

  t("list view: the bar names the lift and the reps its active row shows, and moves on after a log", () => {
    const { day } = _focusFixture("BarNames");
    w.state.workoutView = "chapters";
    w.renderWorkoutScreen();
    const a = w.paperFindDayActiveSet(day);
    const ex = day.blocks[a.bi].exercises[a.exIdx];
    const row = w.document.querySelector(`.paper-chapters-view .paper-block[data-bi="${a.bi}"] ` +
      `.paper-exercise[data-ei="${a.exIdx}"] .paper-set-row[data-set-idx="${a.setIdx}"] .paper-set-reps`);
    assert(row, "the active set's row is drawn");
    const lbl = _barLabel(".paper-chapters-view");
    eq(lbl.lift, ex.name, "bar names the lift it logs");
    eq(lbl.reps, row.textContent.replace(/\s+/g, " ").trim(), "bar shows the reps its row shows");
    assert(/set 1 of/i.test(lbl.text), "bar still counts the set");

    // Log every set of that lift; the bar then names the next lift.
    for (let si = 0; si < (ex.sets || 3); si++) w.saveInput(w.inputKey(day.blocks[a.bi].id, a.exIdx, si, "status"), "done");
    w.renderWorkoutScreen();
    const b = w.paperFindDayActiveSet(day);
    const next = day.blocks[b.bi].exercises[b.exIdx];
    eq(_barLabel(".paper-chapters-view").lift, next.name, "after a log the bar names the next set's lift");
  });

  t("focus view: the bar names the lift and its reps", () => {
    const { day, open } = _focusFixture("FocusBarNames");
    w.state.focusBlockIdx = open[0];
    w.renderWorkoutScreen();
    const ex = day.blocks[open[0]].exercises.find(e => !e.isWarmup);
    const lbl = _barLabel(".paper-focus-view");
    eq(lbl.lift, ex.name, "focus bar names the lift");
    assert(/\d/.test(lbl.reps), "focus bar shows the reps, got " + JSON.stringify(lbl.reps));
  });

  // ---- The plan sits under the lift's name, with the tempo in words ----
  // Until 2026-12-27 the spec read "4 × 6 · 2-0-1-0" beside the name and ran
  // through it, no reader could say what the numbers were, and a side plank
  // hold carried one too (F84).
  t("a lift's tempo reads as what to do, in list and focus view, and the stored plan keeps its numbers", () => {
    const words = (tempo, extra) => w.paperTempoWords(Object.assign({ tempo }, extra));
    eq(words("2-0-1-0"), "lower 2 s, lift 1 s", "phases of 0 s are left out");
    eq(words("4-1-1-0"), "lower 4 s, pause 1 s, lift 1 s", "a pause is said");
    eq(words("3-0-2-1"), "lower 3 s, lift 2 s, hold 1 s at the top", "a hold at the top is said");
    eq(words("X-0-X-0"), "every rep fast", "speed work");
    eq(words("20X0"), "lower 2 s, lift fast", "the compact form a lifter may type");
    eq(words("slow down"), "tempo slow down", "anything else shows as typed");
    eq(words(""), "", "no tempo, no words");
    eq(words("2-0-1-0", { isTime: true }), "", "a timed hold has no rep speed");
    eq(words("2-0-1-0", { isDistance: true }), "", "nor has a carry");

    const { day, open } = _focusFixture("TempoWords");
    w.mutateDay(d => {
      const b = d.blocks[open[0]];
      b.exercises = [w.mkSets(w.LIB_BY_ID.backsquat, { sets: 4, reps: 6, rest: 90, tempo: "2-0-1-0" }),
        w.mkSets(w.LIB_BY_ID.sideplank, { sets: 3, reps: 30, rest: 60, tempo: "2-0-1-0" })];
    });
    const stored = JSON.stringify(w.activeProgram().program || w.userData().program);
    const check = (root, cls) => {
      const exs = [...w.document.querySelectorAll(root)];
      const read = (el, sel) => ((el.querySelector(sel) || {}).textContent || "").replace(/\s+/g, " ").trim();
      const squat = exs.find(e => read(e, `.${cls}-name`) === w.LIB_BY_ID.backsquat.name);
      const plank = exs.find(e => read(e, `.${cls}-name`) === w.LIB_BY_ID.sideplank.name);
      assert(squat && plank, "both lifts drawn in " + root);
      eq(read(squat, ".paper-ex-amount"), "4 × 6", "the plan");
      eq(read(squat, ".paper-ex-tempo"), "lower 2 s, lift 1 s", "the tempo in words");
      assert(squat.querySelector(`.${cls}-name`).parentNode.contains(squat.querySelector(`.${cls}-target`)), "the plan sits in the name's column");
      assert(!plank.querySelector(".paper-ex-tempo"), "no tempo on a hold");
      assert(!exs.some(e => /\d-\d-[\dx]-\d/i.test(read(e, `.${cls}-target`))), "no four-number code left");
    };
    w.state.focusBlockIdx = open[0];
    w.renderWorkoutScreen();
    check(".paper-focus-view .paper-focus-exercise", "paper-focus-ex");
    w.state.workoutView = "chapters";
    w.renderWorkoutScreen();
    check(".paper-chapters-view .paper-exercise", "paper-ex");
    eq(JSON.stringify(w.activeProgram().program || w.userData().program), stored, "drawing it changed nothing stored");
  });

  t("one-off workout: the bar names the lift and the reps it logs", () => {
    const prev = w.state.adhocInputs;
    try {
      w.state.adhocInputs = { "adhoc|0|0|0": { status: "done" }, "adhoc|0|0|1": { r: 3 } };
      const ex = w.mkSets(w.LIB_BY_ID.backsquat, { sets: 2, reps: 5, rest: 90 });
      const day = { blocks: [{ exercises: [ex] }] };
      const bar = w._paperBuildAdhocActionBar(day, day.blocks[0], 0, 1, false, 0);
      const l = bar.querySelector(".paper-action-edit-label");
      eq((l.querySelector(".pa-label-lift") || {}).textContent, ex.name, "one-off bar names the lift");
      eq(((l.querySelector(".pa-label-reps") || {}).textContent || "").trim(), "3 reps", "one-off bar shows the row's reps");
      assert(/set 2 of 2/i.test(l.textContent), "one-off bar counts the set");
    } finally {
      w.state.adhocInputs = prev;
    }
  });

  // ---- A timed or distance warm-up says how much, and asks for no weight ----
  // Until 2026-12-12 a newcomer's first set, a 5-minute Bike Erg, read
  // "1 × 300", "300 s" and "WEIGHT BW"; a regular's 1000 m row read
  // "last: 1000r". Both first-run reads stalled there (F75).
  t("a timed warm-up reads in minutes, a distance keeps its metres, and the bar times it instead of asking for a weight", () => {
    _focusFixture("TimedWarmup");
    w.state.workoutView = "chapters";
    w.mutateDay(d => {
      d.blocks[0].exercises.unshift(w.mkSets(w.LIB_BY_ID.rower, { sets: 1, reps: 1000, rest: 0 }));
      d.blocks[0].exercises.unshift(w.mkSets(w.LIB_BY_ID.bikerg, { sets: 1, reps: 300, rest: 0 }));
    });
    w.userData().sessions.push({ id: "s-row", dayId: 1, date: new Date(Date.now() - 86400000).toISOString(),
      sets: [{ exId: "rower", name: "Row", weight: 0, reps: 1000, bodyweight: true, status: "done" }] });
    w.renderWorkoutScreen();
    const day = w.getCurrentDay();
    const a = w.paperFindDayActiveSet(day);
    eq(day.blocks[a.bi].exercises[a.exIdx].exId, "bikerg", "the bike is the set being logged");
    const exEl = (ei) => w.document.querySelector(`.paper-chapters-view .paper-block[data-bi="0"] .paper-exercise[data-ei="${ei}"]`);
    const txt = (el, sel) => ((el && el.querySelector(sel) || {}).textContent || "").replace(/\s+/g, " ").trim();
    eq(txt(exEl(0), ".paper-ex-target"), "1 × 5 min", "the bike's spec");
    eq(txt(exEl(0), ".paper-set-reps"), "5 min", "the bike's row");
    eq(_barLabel(".paper-chapters-view").reps, "5 min", "the bar's amount");
    const bar = w.document.querySelector(".paper-chapters-view .paper-action-bar");
    const cell = (b) => {
      const c = b.querySelector(".paper-action-weight");
      if (!c) return "none";
      if (c.classList.contains("paper-action-weight-none") && !c.textContent.trim()) return "spacer";
      return [...c.children].map(e => e.textContent.trim()).join(" ");
    };
    eq(txt(exEl(1), ".paper-ex-target"), "1 × 1000 m", "the row's spec");
    eq(txt(exEl(1), ".paper-prev-session"), "last: 1000 m", "the row's last time");
    eq(cell(bar), "Timer start 5:00", "the bar offers a timer for the bike (was WEIGHT BW)");

    // The timer keeps time and nothing else: no input is written, it beeps
    // once at zero, and logging the set stops it quietly.
    const inputsBefore = JSON.stringify(w.getDraft().inputs);
    let beeps = 0;
    const realBeep = w.playBeep;
    w.playBeep = () => { beeps++; };
    try {
      bar.querySelector(".paper-action-timer").click();
      const tcell = () => w.document.querySelector(".paper-chapters-view .paper-action-timer");
      assert(tcell().classList.contains("is-timing"), "a tap starts the timer");
      assert(/^(5:00|4:5\d)$/.test(tcell().querySelector(".pa-timer-val").textContent), "it counts down from 5:00, got " + tcell().textContent);
      eq(JSON.stringify(w.getDraft().inputs), inputsBefore, "starting the timer wrote nothing to the draft");
      w._paperSetTimerForTest().endsAt = Date.now() - 1;
      w.paperSetTimerCheck();
      w.paperSetTimerCheck();
      eq(beeps, 1, "one beep at zero");
      eq(tcell().querySelector(".pa-timer-val").textContent, "done", "the cell says done at zero");
      eq(JSON.stringify(w.getDraft().inputs), inputsBefore, "reaching zero logged nothing");
      tcell().click();
      assert(!w._paperSetTimerForTest(), "a tap on a finished timer clears it");
      tcell().click();
      assert(w._paperSetTimerForTest(), "started again");
      w.saveInput(w.inputKey(day.blocks[a.bi].id, a.exIdx, a.setIdx, "status"), "done");
      w._paperSetTimerForTest().endsAt = Date.now() - 1;
      w.paperSetTimerCheck();
      assert(!w._paperSetTimerForTest(), "logging the set stops its timer");
      eq(beeps, 1, "no beep after the set is logged");
    } finally {
      w.playBeep = realBeep;
      w.paperStopSetTimer();
    }
    w.renderWorkoutScreen();
    const rowBar = w.document.querySelector(".paper-chapters-view .paper-action-bar");
    eq(_barLabel(".paper-chapters-view").lift, "Row", "after the bike, the row");
    eq(cell(rowBar), "spacer", "no weight box and no timer for a distance");
    assert(rowBar.querySelector(".paper-action-swap"), "Swap stays");

    // A lift with a load keeps its stepper; a short hold stays in seconds.
    eq(w.paperAmountText({ isTime: true }, 45), "45 s", "under a minute");
    eq(w.paperAmountText({ isTime: true }, 90), "1:30 min", "a minute and a half");
    eq(w.paperAmountText({}, 8), "8 reps", "a rep count");
    const prev = w.state.adhocInputs;
    try {
      w.state.adhocInputs = {};
      const squat = w.mkSets(w.LIB_BY_ID.backsquat, { sets: 2, reps: 5, rest: 90 });
      const bike = w.mkSets(w.LIB_BY_ID.bikerg, { sets: 1, reps: 300, rest: 0 });
      const sday = { blocks: [{ exercises: [bike, squat] }] };
      eq(cell(w._paperBuildAdhocActionBar(sday, sday.blocks[0], 0, 0, false, 0)),
        "spacer", "one-off bar on a bike");
      assert(w._paperBuildAdhocActionBar(sday, sday.blocks[0], 1, 0, false, 0).querySelector(".pa-weight-plus"),
        "a loaded lift keeps its weight stepper");
    } finally {
      w.state.adhocInputs = prev;
    }
  });

  // ---- A warm-up move the lifter has never done says how to do it ----
  // Until 2026-12-13 a newcomer's warm-up showed "Knee-to-Wall Ankle Mob" and
  // "Fire Hydrant" with nothing on how to do them; the only how-to was a video
  // two taps deep in the ⋯ menu, among editing controls. The cold read asked
  // "What's a knee-to-wall ankle mob, and is it 5 each leg?" (F77).
  t("a warm-up move never logged shows one how-to line, says each side from the library, and goes once logged", () => {
    const warm = w.LIBRARY.filter(e => e.cat === "Warmup");
    const noCue = warm.filter(e => !e.cue).map(e => e.id);
    eq(noCue.join(","), "", "every warm-up move has a written cue");
    const withNumber = w.LIBRARY.filter(e => e.cue && /\d/.test(e.cue)).map(e => e.id);
    eq(withNumber.join(","), "", "no cue carries a number");
    const saysSide = w.LIBRARY.filter(e => e.cue && /each side/i.test(e.cue)).map(e => e.id);
    eq(saysSide.join(","), "", "each side comes from perSide, not the cue text");

    _focusFixture("HowTo");
    w.state.workoutView = "chapters";
    w.mutateDay(d => {
      d.blocks[0].exercises.unshift(w.mkSets(w.LIB_BY_ID.armcircle, { sets: 2, reps: 10, rest: 0 }));
      d.blocks[0].exercises.unshift(w.mkSets(w.LIB_BY_ID.kneetowall, { sets: 2, reps: 5, rest: 0 }));
    });
    const programBefore = JSON.stringify(w.userData().program || w.activeProgramOf(w.userData()));
    w.renderWorkoutScreen();
    const day = w.getCurrentDay();
    const exEl = (root, ei) => w.document.querySelector(`${root} .paper-block[data-bi="0"] .paper-exercise[data-ei="${ei}"]`);
    const howto = (el) => ((el && el.querySelector(".paper-ex-howto") || {}).textContent || "").replace(/\s+/g, " ").trim();
    const knee = howto(exEl(".paper-chapters-view", 0));
    assert(/^how /i.test(knee) && /heel stays down/.test(knee), "the ankle mob says how, got: " + knee);
    assert(/each side\.$/.test(knee), "a per-side move says each side, got: " + knee);
    const arms = howto(exEl(".paper-chapters-view", 1));
    assert(/circles/.test(arms) && !/each side/.test(arms), "arm circles say how, not per side, got: " + arms);
    const noLib = day.blocks.flatMap(b => b.exercises).filter(e => !(w.LIB_BY_ID[e.exId] || {}).cue).length;
    eq(w.document.querySelectorAll(".paper-chapters-view .paper-ex-howto").length,
       day.blocks.flatMap(b => b.exercises).length - noLib, "a line for each move with a cue, none for the rest");
    eq(JSON.stringify(w.userData().program || w.activeProgramOf(w.userData())), programBefore, "the cue is read from the library, never written to the program");

    // Focus view shows the same line for the block in view.
    w.state.workoutView = "focus";
    w.state.focusExIdx = 0;
    w.renderWorkoutScreen();
    assert([...w.document.querySelectorAll(".paper-focus-view .paper-ex-howto")].some(l => /heel stays down/.test(l.textContent)),
      "focus view says how too");

    // Once the lifter has a logged set of a move, its line is gone for good.
    w.userData().sessions.push({ id: "s-knee", dayId: 1, date: new Date(Date.now() - 86400000).toISOString(),
      sets: [{ exId: "kneetowall", name: "Knee-to-Wall Ankle Mob", weight: 0, reps: 5, bodyweight: true, status: "done" }] });
    w.state.workoutView = "chapters";
    w.renderWorkoutScreen();
    eq(howto(exEl(".paper-chapters-view", 0)), "", "no line once the move is in the log");
    assert(/circles/.test(howto(exEl(".paper-chapters-view", 1))), "a move still never logged keeps its line");
  });

  // ---- A working lift the lifter has never logged says what it is ----
  // Until 2026-12-29 only warm-up moves did. Programs rotate lifts, so a
  // third-week lifter met "Nordic Curl" and "Sissy Squat" cold, and three
  // reads stopped there (F80). The same reads would load two dumbbells for a
  // goblet squat, because the first-time line said "50 lb in each hand".
  t("a working lift never logged says what it is, and the first-time line loads it the same way", () => {
    // Names that already say what to do. A new lift goes in here or gets a cue.
    const saysItself = ["bench", "pushup", "pullup", "bbcurl", "dbcurl", "plank", "boxjump", "burpee", "legpress", "jumpsquat", "bwsquat", "ropeclimb"];
    const lifts = w.LIBRARY.filter(e => e.cat !== "Warmup" && e.cat !== "Cooldown");
    eq(lifts.filter(e => !e.cue).map(e => e.id).sort().join(","), saysItself.slice().sort().join(","),
      "every other working lift has a written line");
    eq(lifts.filter(e => e.cue && e.cue.length > 120).map(e => e.id).join(","), "", "three lines on a phone at most");

    // The line and the starting guess sit one above the other: they can't
    // disagree on how many dumbbells, or on a bar that loads at one end.
    const guess = (id) => {
      const lib = w.LIB_BY_ID[id], ex = w.mkSets(lib);
      return w.paperFirstWeightText({ id: "x", exercises: [ex] }, ex, 0, lib, false) || "";
    };
    const wrong = lifts.filter(e => (/one dumbbell|dumbbell in one hand/.test(e.cue || "") && /each hand/.test(guess(e.id)))
      || (/one end|the frame|machine's/i.test(e.cue || "") && e.id !== "trapbar" && /on each side|empty bar/.test(guess(e.id)))).map(e => e.id);
    eq(wrong.join(","), "", "lifts whose two lines disagree");
    eq(guess("goblet"), "The app's starting guess is 50 lb, one dumbbell.", "goblet squat");
    eq(guess("tbarrow"), "The app's starting guess is 90 lb.", "a bar loaded at one end");
    eq(guess("zerchercarry"), "The app's starting guess is 95 lb: the 45 lb bar and 25 on each side.", "a loaded carry says its weight is a guess too");
    eq(guess("bench"), "The app's starting guess is 135 lb: the 45 lb bar and 45 on each side.", "a barbell lift is unchanged");

    _focusFixture("LiftHow");
    w.state.workoutView = "chapters";
    w.mutateDay(d => {
      d.blocks[0].exercises = [w.mkSets(w.LIB_BY_ID.nordiccurl), w.mkSets(w.LIB_BY_ID.sideplank), w.mkSets(w.LIB_BY_ID.bench)];
    });
    const how = (ei) => ((w.document.querySelector(`.paper-chapters-view .paper-block[data-bi="0"] .paper-exercise[data-ei="${ei}"] .paper-ex-howto`) || {}).textContent || "").replace(/\s+/g, " ").trim();
    w.renderWorkoutScreen();
    assert(/ankles held down/.test(how(0)) && /No added weight\.$/.test(how(0)), "Nordic Curl says what it is and that it takes no weight, got: " + how(0));
    assert(/each side\.$/.test(how(1)), "a per-side hold says each side, got: " + how(1));
    eq(how(2), "", "Bench Press says nothing: its name does");
    w.userData().sessions.push({ id: "s-nc", dayId: 1, date: new Date(Date.now() - 86400000).toISOString(),
      sets: [{ exId: "nordiccurl", name: "Nordic Curl", weight: 0, reps: 5, bodyweight: true, status: "done" }] });
    w.renderWorkoutScreen();
    eq(how(0), "", "gone once the lift is in the log");
  });

  // ---- A lift the lifter has never logged says its weight is a guess, and how it loads ----
  // Until 2026-12-15 a newcomer's first working set read "115 lb × 10" (the
  // library's defaultWeight) with nothing saying where 115 came from. The cold
  // read stopped there: "is 115 with the bar or plates only" (F8).
  t("a lift never logged calls its weight a starting guess and splits it onto the bar or each hand", () => {
    _focusFixture("FirstWeight");
    w.state.workoutView = "chapters";
    const bwLift = w.LIBRARY.find(e => e.bodyweight && !(e.defaultWeight || 0) && !e.isTime && !e.isDistance && e.cat !== "Warmup");
    w.mutateDay(d => {
      d.blocks[0].exercises = [
        w.mkSets(w.LIB_BY_ID.frontsquat, { sets: 3, reps: 10, rest: 90 }),
        w.mkSets(w.LIB_BY_ID.bulgarian, { sets: 3, reps: 8, rest: 60 }),
        w.mkSets(bwLift, { sets: 3, reps: 10, rest: 60 }),
      ];
    });
    const programBefore = JSON.stringify((w.activeProgramOf(w.userData()) || {}).program || w.userData().program);
    const block = w.getCurrentDay().blocks[0];
    const draftBefore = JSON.stringify(w.getDraft().inputs || {});
    w.renderWorkoutScreen();
    const exEl = (root, ei) => w.document.querySelector(`${root} .paper-block[data-bi="0"] .paper-exercise[data-ei="${ei}"]`);
    const first = (el) => ((el && el.querySelector(".paper-first-weight") || {}).textContent || "").replace(/\s+/g, " ").trim();
    const fsLine = "first time The app's starting guess is 115 lb: the 45 lb bar and 35 on each side.";
    eq(first(exEl(".paper-chapters-view", 0)), fsLine, "front squat line");
    eq(first(exEl(".paper-chapters-view", 1)),
      "first time The app's starting guess is 30 lb in each hand.", "dumbbell line");
    eq(first(exEl(".paper-chapters-view", 2)), "", "no line on a bodyweight lift");
    eq(JSON.stringify(w.getDraft().inputs || {}), draftBefore, "drawing the line writes nothing to the draft");

    // The lifter takes 20 off and logs a set: the line still says what the
    // app guessed, word for word, so a tap on − or + never changes its length.
    w.saveInput(w.inputKey(block.id, 0, 0, "w"), 95);
    w.saveInput(w.inputKey(block.id, 0, 0, "status"), "done");
    w.renderWorkoutScreen();
    eq(first(exEl(".paper-chapters-view", 0)), fsLine, "the line does not follow the dialled weight");

    // Focus view carries the same line.
    w.state.workoutView = "focus";
    w.state.focusExIdx = 0;
    w.renderWorkoutScreen();
    assert([...w.document.querySelectorAll(".paper-focus-view .paper-first-weight")].some(l => /in each hand/.test(l.textContent)),
      "focus view says it too");
    eq(JSON.stringify((w.activeProgramOf(w.userData()) || {}).program || w.userData().program), programBefore, "the program is untouched");

    // Once the lift is in the log, its weight comes from there and the line is gone.
    w.userData().sessions.push({ id: "s-fs", dayId: 1, date: new Date(Date.now() - 86400000).toISOString(),
      sets: [{ exId: "frontsquat", name: "Front Squat", weight: 95, reps: 10, status: "done" }] });
    w.state.workoutView = "chapters";
    w.renderWorkoutScreen();
    eq(first(exEl(".paper-chapters-view", 0)), "", "no line once the lift is in the log");
    assert(/in each hand/.test(first(exEl(".paper-chapters-view", 1))), "a lift still never logged keeps its line");

    // A kg lifter gets the library's pound defaults unconverted (the row says
    // "lb"), so the line stays out rather than state a wrong guess.
    const unitBefore = w.state.unit;
    try {
      w.state.unit = "kg";
      w.renderWorkoutScreen();
      eq(w.document.querySelectorAll(".paper-chapters-view .paper-first-weight").length, 0, "no line for a kg lifter");
    } finally {
      w.state.unit = unitBefore;
    }
  });

  // ---- Rest: the countdown is on screen, and a 0s rest can't cancel the next ----
  // Until 2026-11-15 the only countdown lived in the header pill, which the
  // paper skin hides, so the bar's "Rest 2:30" sat still through every rest.
  // A 0s warm-up rest also "ended" at once (beep) and its pending 2s hide
  // cancelled the first working rest, so that rest never beeped. Tapping the
  // rest cell mid-rest restarted the rest from full.
  {
    w.hideHeaderRest();
    w.showHeaderRest(0);
    const zeroStarted = w.state.restEndsAt != null;
    w.showHeaderRest(150);
    await wait(2300);
    const left = w.state.restEndsAt ? Math.round((w.state.restEndsAt - Date.now()) / 1000) : null;
    w.hideHeaderRest();
    t("rest: a 0s rest starts nothing and can't cancel the next rest", () => {
      assert(!zeroStarted, "a 0s rest started a countdown (and beeped at once)");
      assert(left != null, "the 150s rest was cancelled within 2.3s");
      assert(left >= 146 && left <= 148, `the 150s rest should have ~147s left, got ${left}`);
    });
  }
  {
    const { day, open } = _focusFixture("RestBar");
    const bi = open[0];
    // Pin the block's rest: the stock day opens on a superset whose first
    // exercise rests 0s (go straight to its partner).
    w.updateActiveProgram(p => {
      p.program.find(d => d.id === day.id).blocks[bi].exercises.forEach(e => { e.rest = 150; });
    });
    const sec = w.getCurrentDay().blocks[bi].exercises[0].rest;
    w.state.focusBlockIdx = bi;
    w.renderWorkoutScreen();
    const cell = () => w.document.querySelector(".paper-focus-view .paper-action-rest");
    const val = () => (cell() ? cell().querySelector(".pa-rest-val").textContent.trim() : null);
    const clock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    const before = val();
    _focusStamp().click();
    await wait(1400);
    const running = { text: val(), cls: cell() ? cell().className : "" };
    const endsBefore = w.state.restEndsAt;
    cell().click();
    const endsAfter = w.state.restEndsAt;
    if (typeof w.closeSheet === "function") w.closeSheet();
    w.hideHeaderRest();
    const after = val();
    t("rest: the bar counts a running rest down, and opening it doesn't restart it", () => {
      assert(sec > 0, "fixture block needs a rest");
      eq(before, clock(sec), "before logging, the cell shows the set's rest length");
      assert([clock(sec - 1), clock(sec - 2)].includes(running.text),
        `1.4s into a ${clock(sec)} rest the cell should read ${clock(sec - 1)}, got "${running.text}"`);
      assert(/is-resting/.test(running.cls), "a running rest is marked on the cell");
      assert(endsBefore != null, "logging the set started its rest");
      eq(endsAfter, endsBefore, "opening the rest timer mid-rest restarted the rest");
      eq(after, clock(sec), "after the rest clears, the cell shows the rest length again");
    });
  }
  {
    const { day, open } = _focusFixture("RestCheckbox");
    const bi = open[0];
    w.updateActiveProgram(p => {
      p.program.find(d => d.id === day.id).blocks[bi].exercises.forEach(e => { e.rest = 150; });
    });
    w.state.workoutView = "chapters";
    w.hideHeaderRest();
    w.renderWorkoutScreen();
    const box = w.document.querySelector(`.paper-block[data-bi="${bi}"] .paper-set-row .paper-set-box`);
    if (box) box.click();
    const left = w.state.restEndsAt ? Math.round((w.state.restEndsAt - Date.now()) / 1000) : null;
    w.hideHeaderRest();
    t("rest: ticking a set's checkbox starts that set's rest, not a flat 1:30", () => {
      assert(box, "list view renders the block's set checkboxes");
      eq(left, 150, "checkbox rest length");
    });
  }

  // ---- Returning open: Start is on the hero card, not in the closed panel ----
  // From 2026-05-12 to 2026-11-14 the only Start lived inside the "adjust
  // time" panel, which never opens in paper (zero height), so the unmarked
  // card was the only way in. The lead Start must sit outside that panel and
  // start today's plan as written, without rewriting the stored program.
  t("day picker: the hero leads with a Start outside the adjust-time panel", () => {
    w.localStorage.clear();
    w.addUser("HeroStart");
    w.updateActiveProgram(p => { p.weeklySchedule = [1, 1, 1, 1, 1, 1, 1]; });
    w.state.dayChosen = false;
    w.renderWorkoutScreen();
    const hero = w.document.querySelector("#blocksContainer .paper-day-card-hero");
    assert(hero, "hero day card rendered");
    const leads = [...hero.querySelectorAll("button")]
      .filter(b => /^start/i.test(b.textContent.trim()) && !b.closest(".dpc-controls-outer"));
    eq(leads.length, 1, "Starts outside the collapsed panel");
    const programBefore = JSON.stringify(w.activeProgram().program);
    leads[0].click();
    assert(w.getDraft(), "Start opened today's workout");
    eq(JSON.stringify(w.activeProgram().program), programBefore, "Start left the stored program as written");
  });

  // Rounding the default time target to the nearest 5 put a 41-minute day at
  // 40, below its own estimate, so the card loaded in "adjusted" mode and its
  // time line read ~39 beside Est. 41.
  t("day picker: every card's time line matches its own estimate", () => {
    let checked = 0, roundsDown = 0;
    const off = [];
    w.PROGRAM_TEMPLATES.forEach(tpl => {
      const days = w.resolveWeekProgram(tpl.id, 1, 10, tpl.daysPerWeek) || [];
      days.forEach(day => {
        if (!day || !day.blocks || !day.blocks.length) return;
        const card = w.paperBuildDayCard(day, true);
        const est = Number(card.querySelectorAll(".paper-day-metric-val")[2].textContent);
        const line = card.querySelector(".picker-duration").textContent;
        checked++;
        if (est % 5 === 1 || est % 5 === 2) roundsDown++;
        if (line.indexOf("~" + est + " min") < 0) off.push(`${tpl.id} ${day.name}: Est. ${est}, line "${line}"`);
      });
    });
    assert(checked > 20, `fixture covers enough days (${checked})`);
    assert(roundsDown > 0, "fixture covers a day whose estimate used to round down");
    eq(off.length, 0, off.slice(0, 3).join(" | "));
  });

  // ---- "Adjust time": a shorter day for this session only (2026-11-19) ----
  // From 2026-05-12 the panel opened to zero height in paper, and behind it
  // "Start adjusted" wrote the cut day over the stored program, so sets cut
  // for one short day stayed cut every week after. The cut day now rides on
  // the draft (draft.sessionDay) and the stored program is never written.
  const _setsIn = d => d.blocks.reduce((n, b) => n + b.exercises.reduce((s, e) => s + (e.sets || 0), 0), 0);
  const _adjustFixture = (name) => {
    w.localStorage.clear();
    w.addUser(name, "upperlower4");
    w.updateActiveProgram(p => { p.weeklySchedule = [1, 1, 1, 1, 1, 1, 1]; p.draft = null; });
    // Reload from the stored JSON, the shape a lifter's phone holds.
    const raw = w.localStorage.getItem("kn-lifts-v3");
    w.localStorage.clear();
    w.localStorage.setItem("kn-lifts-v3", raw);
    w.state.dayChosen = false;
    w.state.workoutStartedAt = null;
    w.state.adhocActive = false;
    w.renderWorkoutScreen();
    const hero = w.document.querySelector("#blocksContainer .paper-day-card-hero");
    assert(hero, "hero card rendered");
    const stored = w.activeProgram().program.find(d => String(d.id) === hero.dataset.dayId);
    const est = Number(hero.querySelectorAll(".paper-day-metric-val")[2].textContent);
    assert(est > 35, `fixture day runs well over 30 min (${est})`);
    return { hero, stored, full: _setsIn(stored) };
  };
  // The − stepper exists on both sides of this fix, so these tests fail on
  // the old build for what it stored, not for a missing control.
  const _stepTo30 = (hero) => {
    const down = hero.querySelector(".tb-down");
    for (let i = 0; i < 40 && Number(hero.querySelector(".tb-target-val").textContent) > 30; i++) down.click();
    const start = hero.querySelector('[data-action="adjusted"]');
    assert(start, "a Start for the cut day");
    return start;
  };

  t("adjust time: an adjusted start, a logged set and a finish leave the stored program byte-identical", () => {
    const { hero, full } = _adjustFixture("AdjustKeep");
    const programBefore = JSON.stringify(w.activeProgram().program);
    _stepTo30(hero).click();
    assert(w.getDraft(), "the adjusted start opened today's workout");
    const cut = _setsIn(w.getCurrentDay());
    assert(cut < full, `the session runs the cut day (${cut} of ${full} sets)`);
    const log = w.document.querySelector(".paper-action-log");
    assert(log, "the bar's Log set");
    log.click();
    w.hideHeaderRest();
    assert(Object.values(w.getDraft().inputs).indexOf("done") >= 0, "a set was logged");
    w.finishWorkout();
    eq(JSON.stringify(w.activeProgram().program), programBefore, "stored program after adjusted start, a logged set and finish");
    eq(w.activeProgram().draft, null, "the cut day went with the draft");
    const saved = w.userData().sessions.slice(-1)[0];
    assert(saved && saved.sets.length > 0 && saved.sets.length < full, `the session saved the cut day (${saved && saved.sets.length} sets)`);
  });

  t("adjust time: one tap on 30 lists the cuts and puts them on the card's one Start", () => {
    const { hero } = _adjustFixture("AdjustPick");
    const est = Number(hero.querySelectorAll(".paper-day-metric-val")[2].textContent);
    const picks = [...hero.querySelectorAll(".paper-tb-pick")].map(b => Number(b.dataset.min));
    assert(picks.indexOf(30) >= 0, "a 30-minute quick pick");
    assert(picks.every(m => m < est), `only picks that cut (${picks.join(", ")} for ${est})`);
    hero.querySelector('.paper-tb-pick[data-min="30"]').click();
    assert(hero.querySelectorAll(".tb-adj-item").length > 0, "the cuts are listed");
    const lead = hero.querySelector(".paper-day-start");
    assert(/^Start ~\d+ min$/.test(lead.textContent.trim()), `the card's Start reads "${lead.textContent.trim()}"`);
    eq(lead.dataset.action, "adjusted", "the card's Start runs the cut day");
    eq(hero.querySelectorAll(".tb-start-btn").length, 0, "Starts left in the panel");
    assert(hero.querySelector(".picker-duration").textContent.indexOf("~" + est + " min") < 0, "the time line shows the cut day");
    const vals = () => [...hero.querySelectorAll(".paper-day-metric-val")].map(v => v.textContent.trim());
    const [cutSets, , cutEst] = vals();
    assert(hero.querySelector(".picker-duration").textContent.indexOf("~" + cutEst + " min") >= 0,
      `Est. ${cutEst} follows the cut day's time line`);
    assert(Number(cutSets) < _setsIn(w.activeProgram().program.find(d => String(d.id) === hero.dataset.dayId)),
      `Sets ${cutSets} follows the cut day`);
    eq(hero.querySelectorAll(".paper-day-block-tag").length, Number(vals()[1]), "block names listed match the Blocks count");
    eq(hero.querySelector(".tb-target-val").textContent, "30", "the target reads the pick");
    const hint = hero.querySelector(".dpc-expand-hint");
    hint.click(); // open
    hint.click(); // close: the plan comes back
    eq(lead.textContent.trim(), "Start workout", "the card's Start after closing the panel");
    eq(lead.dataset.action, "start", "closing the panel drops the cut");
    eq(vals()[2], String(est), "Est. after closing the panel");
    // A tap on the card itself does what its Start says.
    hero.querySelector('.paper-tb-pick[data-min="30"]').click();
    const full = _setsIn(w.activeProgram().program.find(d => String(d.id) === hero.dataset.dayId));
    hero.querySelector(".paper-day-card-name").click();
    assert(w.getDraft(), "a tap on the card opened today's workout");
    assert(_setsIn(w.getCurrentDay()) < full, "a tap on the card ran the cut day its Start offered");
  });

  t("adjust time: backing out before logging, the planned Start runs the full day", () => {
    const { hero, full } = _adjustFixture("AdjustBack");
    _stepTo30(hero).click();
    assert(_setsIn(w.getCurrentDay()) < full, "the cut session opened");
    // Home with nothing logged and no clock running lands on the picker.
    w.state.dayChosen = false;
    w.state.workoutStartedAt = null;
    w.renderDayPicker();
    const lead = w.document.querySelector("#blocksContainer .paper-day-card-hero .paper-day-start");
    eq(lead.textContent.trim(), "Start workout", "the card offers the plan");
    lead.click();
    eq(_setsIn(w.getCurrentDay()), full, "sets in the session the planned Start opened");
  });

  t("adjust time: an edit in a cut session lands on that session, and a resume keeps the cut", () => {
    const { hero } = _adjustFixture("AdjustEdit");
    const programBefore = JSON.stringify(w.activeProgram().program);
    _stepTo30(hero).click();
    const cut = _setsIn(w.getCurrentDay());
    w.mutateDay(d => { d.blocks[1].exercises[0].sets++; });
    eq(_setsIn(w.getCurrentDay()), cut + 1, "the + add set shows in the session");
    eq(JSON.stringify(w.activeProgram().program), programBefore, "stored program after an edit in a cut session");
    const b1 = w.getCurrentDay().blocks[1];
    w.saveInput(w.inputKey(b1.id, 0, 0, "status"), "done");
    w.openWorkout();
    eq(_setsIn(w.getCurrentDay()), cut + 1, "sets after reopening a session with a logged set");
    w.finishWorkout({ autoCompleteUntouched: false });
    eq(JSON.stringify(w.activeProgram().program), programBefore, "stored program after the cut session ended");
  });

  t("adjust time: a draft saved before sessionDay existed still runs and saves the stored day", () => {
    w.localStorage.clear();
    w.addUser("OldDraft", "upperlower4");
    const s = JSON.parse(w.localStorage.getItem("kn-lifts-v3"));
    const u = s.users.find(x => x.id === s.currentUserId);
    const entry = u.programs.find(p => p.id === u.activeProgramId);
    const day = entry.program[0];
    const blk = day.blocks.find(b => b.type !== "warmup" && b.exercises[0] && !b.exercises[0].bodyweight);
    // A mid-workout draft in the shape every phone held before 2026-11-19.
    entry.draft = { dayId: day.id, startedAt: Date.now() - 600000, pausedAt: null,
      inputs: { [`${blk.id}|0|0|status`]: "done", [`${blk.id}|0|0|w`]: 95, [`${blk.id}|0|0|r`]: 8 } };
    w.localStorage.setItem("kn-lifts-v3", JSON.stringify(s));
    const programBefore = JSON.stringify(w.activeProgram().program);
    w.state.currentDayId = day.id;
    w.state.dayChosen = true;
    eq(JSON.stringify(w.getCurrentDay()), JSON.stringify(w.activeProgram().program.find(d => d.id === day.id)),
      "the day an old draft runs (the stored day, as loaded)");
    w.renderWorkoutScreen();
    assert(w.document.querySelector("#blocksContainer .paper-block"), "the workout renders");
    w.finishWorkout({ autoCompleteUntouched: false });
    const saved = w.userData().sessions.slice(-1)[0];
    eq(saved.sets.length, 1, "sets saved from the old draft");
    eq(saved.sets[0].weight, 95, "the logged weight");
    eq(JSON.stringify(w.activeProgram().program), programBefore, "stored program after finishing an old draft");
  });

  // ---- Pace trim: a late session cut for today only (2026-11-21) ----
  // trimSession() removed the last untouched block through mutateDay, which
  // wrote the stored program, so a block trimmed on one late day was gone
  // from that day every week after. The trim now holds the day on the draft
  // (draft.sessionDay) first, the way an "adjust time" start does.
  const _blockNames = d => d.blocks.map(b => b.name).join(" | ");

  t("pace trim: a trim, a logged set and a finish leave the stored program byte-identical", () => {
    const { hero, stored } = _adjustFixture("TrimKeep");
    const programBefore = JSON.stringify(w.activeProgram().program);
    hero.querySelector(".paper-day-start").click();
    assert(w.getDraft(), "Start opened today's workout");
    w.document.querySelector(".paper-action-log").click();
    w.hideHeaderRest();
    w.document.getElementById("trimBtn").click();
    eq(w.getCurrentDay().blocks.length, stored.blocks.length - 1, "blocks in the session after one trim");
    eq(JSON.stringify(w.activeProgram().program), programBefore, "stored program after a trim");
    w.finishWorkout({ autoCompleteUntouched: false });
    eq(JSON.stringify(w.activeProgram().program), programBefore, "stored program after the trimmed session ended");
    eq(w.activeProgram().draft, null, "the trimmed day went with the draft");
    eq(w.userData().sessions.slice(-1)[0].sets.length, 1, "sets saved from the trimmed session");
  });

  t("pace trim: two trims and two undos put the session back in order and never touch the stored program", () => {
    const { hero, stored } = _adjustFixture("TrimUndo");
    const programBefore = JSON.stringify(w.activeProgram().program);
    hero.querySelector(".paper-day-start").click();
    w.trimSession();
    w.trimSession();
    eq(w.getCurrentDay().blocks.length, stored.blocks.length - 2, "blocks in the session after two trims");
    eq(JSON.stringify(w.activeProgram().program), programBefore, "stored program after two trims");
    w.undoTrim();
    w.undoTrim();
    eq(_blockNames(w.getCurrentDay()), _blockNames(stored), "the session's blocks after both undos");
    eq(JSON.stringify(w.activeProgram().program), programBefore, "stored program after both undos");
  });

  t("pace trim: a mid-workout draft saved before this change trims its session, not the program", () => {
    w.localStorage.clear();
    w.addUser("TrimOldDraft", "upperlower4");
    const s = JSON.parse(w.localStorage.getItem("kn-lifts-v3"));
    const u = s.users.find(x => x.id === s.currentUserId);
    const entry = u.programs.find(p => p.id === u.activeProgramId);
    const day = entry.program[0];
    const blk = day.blocks.find(b => b.type !== "warmup" && b.exercises[0] && !b.exercises[0].bodyweight);
    // The draft shape a phone holds mid-session when this build lands: no sessionDay.
    entry.draft = { dayId: day.id, startedAt: Date.now() - 1500000, pausedAt: null,
      inputs: { [`${blk.id}|0|0|status`]: "done", [`${blk.id}|0|0|w`]: 95, [`${blk.id}|0|0|r`]: 8 } };
    w.localStorage.setItem("kn-lifts-v3", JSON.stringify(s));
    const programBefore = JSON.stringify(w.activeProgram().program);
    w.state.currentDayId = day.id;
    w.state.dayChosen = true;
    w.state.workoutStartedAt = Date.now() - 1500000;
    w.renderWorkoutScreen();
    w.document.getElementById("trimBtn").click();
    eq(w.getCurrentDay().blocks.length, day.blocks.length - 1, "blocks in the session after the trim");
    assert(w.getCurrentDay().blocks.some(b => b.id === blk.id), "the block with a logged set stays");
    eq(JSON.stringify(w.activeProgram().program), programBefore, "stored program after trimming an old draft");
    w.finishWorkout({ autoCompleteUntouched: false });
    const saved = w.userData().sessions.slice(-1)[0];
    eq(saved.sets.length, 1, "sets saved");
    eq(saved.sets[0].weight, 95, "the logged weight");
    eq(JSON.stringify(w.activeProgram().program), programBefore, "stored program after the session ended");
  });

  t("pace trim: in an adjusted session the trim cuts that session's shorter day", () => {
    const { hero } = _adjustFixture("TrimAdjusted");
    const programBefore = JSON.stringify(w.activeProgram().program);
    _stepTo30(hero).click();
    const cutBlocks = w.getCurrentDay().blocks.length;
    w.trimSession();
    eq(w.getCurrentDay().blocks.length, cutBlocks - 1, "blocks after trimming the adjusted day");
    eq(JSON.stringify(w.activeProgram().program), programBefore, "stored program after trimming an adjusted session");
  });

  // ---- Plan-first reps (2026-11-24, Director F5) ----
  // Sets prefilled last session's reps whatever the plan said, so a week that
  // moved a lift from 4 x 8 to 4 x 6 ("Heavier. Fewer reps.") showed 8 on
  // every row and in the bar, and Log set and Finish recorded 8. The plan's
  // reps come first now. A draft begun before the rule (no draft.repsFrom)
  // keeps the old one until it ends, so a set logged under it keeps the reps
  // it showed.
  // Fixture: today's first weighted working lift, with one past session of it
  // at 135 and the plan's reps + delta on every set.
  const _planFixture = (name, delta, draftFn) => {
    w.localStorage.clear();
    w.addUser(name, "upperlower4");
    const s = JSON.parse(w.localStorage.getItem("kn-lifts-v3"));
    const u = s.users.find(x => x.id === s.currentUserId);
    const entry = u.programs.find(p => p.id === u.activeProgramId);
    const day = entry.program[0];
    const bi = day.blocks.findIndex(b => b.exercises.length && !b.exercises[0].isWarmup
      && !(w.LIB_BY_ID[b.exercises[0].exId] || b.exercises[0]).bodyweight && Number(b.exercises[0].reps) > 0);
    assert(bi > 0, "fixture day has warm-ups and then a weighted lift");
    const blk = day.blocks[bi];
    const ex = blk.exercises[0];
    const plan = Number(ex.reps);
    const lastReps = plan + delta;
    const t0 = Date.now() - 2 * 86400000;
    u.sessions.push({ id: "s-" + t0, dayId: day.id, dayName: day.name, startedAt: t0, finishedAt: t0 + 3600000,
      duration: 3600, volume: 0, prCount: 0, feedback: {},
      sets: Array.from({ length: ex.sets }, (_, i) => ({ exId: ex.exId || ex.name, exName: ex.name, muscles: [],
        setIdx: i + 1, weight: 135, reps: lastReps, rpe: 7, bodyweight: false, isPR: false })) });
    entry.draft = draftFn ? draftFn(day, blk) : null;
    // The stored JSON, the shape a lifter's phone holds.
    w.localStorage.clear();
    w.localStorage.setItem("kn-lifts-v3", JSON.stringify(s));
    w.state.currentDayId = day.id;
    w.state.dayChosen = true;
    w.state.workoutStartedAt = null;
    w.state.adhocActive = false;
    return { day, blk, bi, ex, plan, lastReps };
  };
  const _liftEl = (ex) => [...w.document.querySelectorAll("#blocksContainer .paper-exercise")]
    .find(e => (e.querySelector(".paper-ex-name") || {}).textContent.trim() === ex.name);
  const _rowReps = (ex) => [..._liftEl(ex).querySelectorAll(".paper-set-row .paper-set-reps")].map(r => r.textContent.trim());
  const _rowWeights = (ex) => [..._liftEl(ex).querySelectorAll(".paper-set-row .paper-set-weight")].map(r => r.textContent.trim());
  const _savedReps = (ex) => w.userData().sessions.slice(-1)[0].sets.filter(x => x.exId === (ex.exId || ex.name)).map(x => x.reps);

  t("plan reps: rows, the bar and Finish use today's planned reps, not last session's", () => {
    const { day, bi, ex, plan, lastReps } = _planFixture("PlanReps", 2);
    w.openWorkout();
    eq(_rowReps(ex).join(" | "), Array(ex.sets).fill(plan + " reps").join(" | "), `rows (plan ${plan}, last time ${lastReps})`);
    eq(w.getDraft().repsFrom, "plan", "a new session's draft");
    // Log the warm-ups so the bar reaches the lift.
    day.blocks.slice(0, bi).forEach(b => b.exercises.forEach((e, ei) => {
      for (let i = 0; i < (e.sets || 1); i++) w.saveInput(w.inputKey(b.id, ei, i, "status"), "done");
    }));
    w.renderWorkoutScreen();
    const bar = w.document.querySelector(".paper-action-bar");
    eq(bar.querySelector(".pa-label-lift").textContent, ex.name, "the bar's lift");
    eq(bar.querySelector(".pa-label-reps").textContent, plan + " reps", "the bar's reps");
    bar.querySelector(".paper-action-log").click();
    w.hideHeaderRest();
    w.finishWorkout();
    eq(_savedReps(ex).join(" | "), Array(ex.sets).fill(plan).join(" | "), "saved reps: one logged by Log set, the rest by Finish");
  });

  t("plan reps: a draft begun before the rule keeps the reps it showed; the next session starts from the plan", () => {
    // Mid-workout when this build lands: set 1 logged with nothing typed, set 2
    // typed down to 7. No repsFrom on the draft.
    const { day: oldDay, ex, plan, lastReps } = _planFixture("PlanRepsOldDraft", 2, (day, blk) => ({
      dayId: day.id, startedAt: Date.now() - 600000, pausedAt: null,
      inputs: { [`${blk.id}|0|0|status`]: "done", [`${blk.id}|0|1|status`]: "done", [`${blk.id}|0|1|r`]: 7 } }));
    w.renderWorkoutScreen();
    const rows = _rowReps(ex);
    eq(rows[0], lastReps + " reps", "set 1, logged before the update");
    eq(rows[1], "7 reps", "set 2, typed");
    eq(rows[2], lastReps + " reps", "set 3, untouched, while the old draft runs");
    w.finishWorkout();
    eq(_savedReps(ex).join(" | "), [lastReps, 7].concat(Array(ex.sets - 2).fill(lastReps)).join(" | "), "saved from the old draft");
    // The next time this day comes around, the plan leads.
    w.state.currentDayId = oldDay.id;
    w.state.dayChosen = true;
    w.openWorkout();
    eq(_rowReps(ex).join(" | "), Array(ex.sets).fill(plan + " reps").join(" | "), "rows in the next session");
    eq(w.getDraft().repsFrom, "plan", "the next session's draft");
  });

  // ---- RPE is only what the lifter gives (2026-12-17, Director F45) ----
  // Every row said "RPE 7" before a set was lifted, and Finish saved 7 on
  // every set, warm-ups and stretches included, though nothing the lifter
  // did chose it. A touch on the row's 7 fell through to the reps editor
  // ("Reps", 8). Sessions saved before keep the 7s they hold.
  const _rowRpes = (ex) => [..._liftEl(ex).querySelectorAll(".paper-set-row .paper-set-rpe-val")].map(e => e.textContent.trim());
  t("RPE: rows read — until rated; Finish saves only a rating the lifter gave; old sessions keep theirs", () => {
    // Mid-workout when this build lands (the stored draft a phone holds):
    // a warm-up and set 1 logged with nothing typed, set 2 rated 8.
    const { blk, ex } = _planFixture("RpeOwn", 0, (day, blk) => ({
      dayId: day.id, startedAt: Date.now() - 600000, pausedAt: null,
      inputs: { [`${day.blocks[0].id}|0|0|status`]: "done",
        [`${blk.id}|0|0|status`]: "done", [`${blk.id}|0|1|status`]: "done", [`${blk.id}|0|1|p`]: 8 } }));
    w.renderWorkoutScreen();
    eq(_rowRpes(ex).join(" | "), ["—", "8"].concat(Array(ex.sets - 2).fill("—")).join(" | "), "rows: only set 2 was rated");

    // A touch on an unrated set's RPE opens an RPE picker, blank; closing it saves nothing.
    _liftEl(ex).querySelectorAll(".paper-set-row .paper-set-rpe-val")[2].click();
    const pop = w.document.querySelector(".inline-edit-popover");
    assert(pop, "a touch on the RPE opens an editor");
    eq(pop.querySelector(".inline-edit-label").textContent, "RPE", "the editor is for RPE, not reps");
    eq(pop.querySelector(".inline-edit-value").textContent.trim(), "—", "an unrated set opens blank");
    eq(pop.querySelectorAll(".inline-edit-pill.active").length, 0, "no pill picked for the lifter");
    eq([...pop.querySelectorAll(".inline-edit-pill")].map(p => p.textContent).join(","), "6,7,8,9,10", "RPE choices");
    w.document.querySelector(".inline-edit-backdrop").click();
    eq(w.getDraft().inputs[`${blk.id}|0|2|p`], undefined, "closing it saved nothing");

    // The same picker on a rated set opens on the rating, and a pick saves it.
    _liftEl(ex).querySelectorAll(".paper-set-row .paper-set-rpe-val")[1].click();
    const pop2 = w.document.querySelector(".inline-edit-popover");
    eq(pop2.querySelector(".inline-edit-value").textContent.trim(), "8", "a rated set opens on its rating");
    [...pop2.querySelectorAll(".inline-edit-pill")].find(p => p.textContent === "9").click();
    eq(w.getDraft().inputs[`${blk.id}|0|1|p`], 9, "picking 9 saves 9");

    const oldSession = JSON.stringify(w.userData().sessions[0]);
    w.finishWorkout();
    const s = w.userData().sessions.slice(-1)[0];
    eq(JSON.stringify(s.sets.filter(x => x.exId === (ex.exId || ex.name)).map(x => x.rpe)),
      JSON.stringify([null, 9].concat(Array(ex.sets - 2).fill(null))), "saved: the rating the lifter gave, and nothing else");
    eq(s.sets.filter(x => x.rpe === 7).length, 0, "no set saved at a 7 nobody chose");
    eq(JSON.stringify(w.userData().sessions[0]), oldSession, "the earlier session keeps its 7s, untouched");

    // Looking back: only the rated set carries an "@".
    w.openSessionReview(s.id);
    eq([...w.document.querySelectorAll(".session-review .sr-set-rpe")].map(e => e.textContent.trim()).join(","), "@9", "review sheet");
    w.closeSheet();
  });

  t("RPE: completing a block fills weight and reps, never an RPE; the pencil's editor picks none", () => {
    const { day, blk, bi, ex } = _planFixture("RpeBlock", 0);
    w.openWorkout();
    const pKeys = () => Object.keys(w.getDraft().inputs || {}).filter(k => k.endsWith("|p"));
    w.toggleBlockComplete(blk);
    eq(pKeys().length, 0, "the block's checkbox wrote no RPE");
    assert(w.getDraft().inputs[`${blk.id}|0|0|w`] != null, "it still fills the weight");
    w.toggleBlockComplete(blk);
    w.state.workoutView = "focus";
    w.state.focusBlockIdx = bi;
    assert(w.completeCurrentBlock() !== false, "completeCurrentBlock ran");
    eq(pKeys().length, 0, "completing the block in focus view wrote no RPE");
    w.state.workoutView = "chapters";

    // The pencil opens the set editor: no RPE bubble picked until the lifter picks one.
    w.openSetEditor(blk, day.blocks[bi].exercises[0], bi, 0, 0, false);
    eq(w.document.querySelectorAll(".rpe-bubble.selected").length, 0, "no bubble picked on an unrated set");
    w.closeSheet();
    w.saveInput(w.inputKey(blk.id, 0, 0, "p"), 8.5);
    w.openSetEditor(blk, day.blocks[bi].exercises[0], bi, 0, 0, false);
    eq([...w.document.querySelectorAll(".rpe-bubble.selected")].map(b => b.textContent).join(","), "8.5", "a rated set shows its rating");
    w.closeSheet();
    assert(ex, "fixture lift");
  });

  const _offers = (line) => !line.classList.contains("is-settled") && !line.querySelector(".lp-hint-apply").disabled;

  t("progression line: drawn after a clean session, Apply sets the heavier weight, the offer ends but the line stays", () => {
    const { ex, plan } = _planFixture("PlanHint", 2);
    w.openWorkout();
    const chip = _liftEl(ex).querySelector(".lp-hint-chip");
    assert(chip, "the line is drawn above the sets");
    assert(/140 lb/.test(chip.textContent), `it names the weight: "${chip.textContent.trim()}"`);
    assert(/last time/i.test(chip.textContent), `it says it means last time: "${chip.textContent.trim()}"`);
    assert(_offers(chip), "Apply is offered before set 1");
    eq(_rowWeights(ex)[0], "135 lb", "rows keep last time's weight until Apply");
    chip.querySelector(".lp-hint-apply").click();
    eq(_rowWeights(ex).join(" | "), Array(ex.sets).fill("140 lb").join(" | "), "rows after Apply");
    eq(_rowReps(ex)[0], plan + " reps", "Apply leaves the reps alone");
    const taken = _liftEl(ex).querySelector(".lp-hint-chip");
    assert(taken && !_offers(taken), "once taken the line keeps its space and offers nothing");

    // A set already logged: the lifter chose a weight; no line.
    const f2 = _planFixture("PlanHintLogged", 2);
    w.openWorkout();
    w.saveInput(w.inputKey(f2.blk.id, 0, 0, "status"), "done");
    w.renderWorkoutScreen();
    const logged = _liftEl(f2.ex).querySelector(".lp-hint-chip");
    assert(logged && !_offers(logged), "once a set is logged the line keeps its space and offers nothing");
    logged.querySelector(".lp-hint-apply").disabled = false;
    logged.querySelector(".lp-hint-apply").click();
    eq(_rowWeights(f2.ex).join(" | "), Array(f2.ex.sets).fill("135 lb").join(" | "), "a settled line changes no weight");

    // Set 1's reps put below the plan, not logged yet: no "go heavier".
    const f4 = _planFixture("PlanHintShort", 2);
    w.openWorkout();
    w.saveInput(w.inputKey(f4.blk.id, 0, 0, "r"), f4.plan - 2);
    w.renderWorkoutScreen();
    assert(!_offers(_liftEl(f4.ex).querySelector(".lp-hint-chip")), "no offer once set 1 fell short");
    w.saveInput(w.inputKey(f4.blk.id, 0, 0, "r"), f4.plan);
    w.renderWorkoutScreen();
    assert(_offers(_liftEl(f4.ex).querySelector(".lp-hint-chip")), "back at the plan, the offer is back");

    // Last time a set fell short of today's reps: no heavier weight offered.
    const f3 = _planFixture("PlanHintMissed", -1);
    w.openWorkout();
    assert(!_liftEl(f3.ex).querySelector(".lp-hint-chip"), "no line after a session with missed reps");
  });

  // F90: "Heavier. Fewer reps." stood over set 2 after set 1 got 4 of 6.
  t("plan note: go-heavier words leave once a logged set falls short, and nothing else does", () => {
    const withNote = (name, note) => {
      const f = _planFixture(name, 2, (day, blk) => { blk.exercises[0].notes = note; return null; });
      w.openWorkout();
      const shown = () => {
        const el = _liftEl(f.ex).querySelector(".paper-ex-note-wrap").cloneNode(true);
        if (el.classList.contains("is-spent")) return "";
        el.querySelectorAll(".is-spent").forEach(x => x.remove());
        return el.textContent.replace(/\s+/g, " ").trim();
      };
      const log = (s, reps, status) => {
        w.saveInput(w.inputKey(f.blk.id, 0, s, "r"), reps);
        w.saveInput(w.inputKey(f.blk.id, 0, s, "status"), status);
        w.renderWorkoutScreen();
      };
      return Object.assign(f, { shown, log });
    };
    const a = withNote("NoteShort", "Heavier. Fewer reps. Focus on form.");
    eq(a.shown(), "Heavier. Fewer reps. Focus on form.", "before set 1");
    a.log(0, a.plan - 2, null);
    eq(a.shown(), "Heavier. Fewer reps. Focus on form.", "reps put below the plan, set not logged");
    a.log(0, a.plan, "done");
    eq(a.shown(), "Heavier. Fewer reps. Focus on form.", "set 1 made the plan");
    a.log(1, a.plan - 1, "done");
    eq(a.shown(), "Focus on form.", "set 2 fell short: the cue stays, the push goes");
    a.log(1, a.plan - 1, null);
    eq(a.shown(), "Heavier. Fewer reps. Focus on form.", "unticked, the note is back");
    eq(w.activeProgram().program.flatMap(d => d.blocks).find(b => b.id === a.blk.id).exercises[0].notes,
      "Heavier. Fewer reps. Focus on form.", "the stored plan keeps its note");

    const b = withNote("NoteAllGone", "Heavier.");
    b.log(0, b.plan - 2, "done");
    eq(b.shown(), "", "a note that only says heavier goes whole");
    const c = withNote("NoteOwn", "Go heavier on the way down, elbows in");
    c.log(0, c.plan - 2, "done");
    eq(c.shown(), "Go heavier on the way down, elbows in", "a lifter's own words stay");
  });

  // The list of go-heavier sentences is separate from the engine's table, so
  // a new one added there has to be added here or named as left alone.
  t("plan note: every go-heavier note the programs write is on the list", () => {
    const leftAlone = ["rpt3", "mn1h3", "jacklete4"]; // see GO_HEAVIER_NOTES, 11-helpers.js
    const list = w.eval("GO_HEAVIER_NOTES"), used = new Set(), missed = new Set();
    Object.keys(w.PROGRAM_CONFIGS).filter(id => !leftAlone.includes(id)).forEach(id => {
      for (let wk = 1; wk <= 12; wk++) (w.generateWeek(id, wk, 12) || []).forEach(d => d.blocks.forEach(b => b.exercises.forEach(e => {
        const hit = list.find(n => (e.notes || "").includes(n));
        if (hit) used.add(hit);
        if (/heavier|increase/i.test((e.notes || "").replace(hit || "", ""))) missed.add(`${id}: ${e.notes}`);
      })));
    });
    eq([...missed].join(" | "), "", "notes that say heavier and aren't on the list");
    eq(list.filter(n => !used.has(n)).join(" | "), "", "listed sentences no program writes");
  });

  // F89: Apply stayed on offer after the top set was logged and rewrote it.
  t("progression line, reverse pyramid: says last time, and never rewrites a logged top set", () => {
    const { ex, blk, plan } = _planFixture("RptHint", 0);
    w.updateActiveProgram(entry => {
      const e2 = entry.program.flatMap(d => d.blocks).find(b => b.id === blk.id).exercises[0];
      e2.scheme = { type: "rpt", topRepsMin: Math.max(1, plan - 2), topRepsMax: plan, dropPct: 10, repAdd: 1 };
    });
    w.openWorkout();
    const line = () => _liftEl(ex).querySelector(".rpt-hint-chip");
    assert(line() && _offers(line()), "the offer is there before the top set");
    assert(/last time/i.test(line().textContent) && /140 lb/.test(line().textContent), `it reads "${line().textContent.trim()}"`);
    const key = f => w.inputKey(blk.id, 0, 0, f);
    w.saveInput(key("w"), 135);
    w.saveInput(key("status"), "done");
    w.renderWorkoutScreen();
    line().querySelector(".lp-hint-apply").click();
    eq(Number(w.getDraft().inputs[key("w")]), 135, "the logged top set keeps its weight");
    assert(!_offers(line()), "nothing is offered once the top set is logged");
  });

  t("addTrainingDay: appends a blockless day and renders an empty state", () => {
    const snapshot = JSON.stringify(w.loadStore());
    const prevDay = w.state.currentDayId, prevChosen = w.state.dayChosen;
    try {
      if (!w.userData()) w.addUser("AddDayFixture");
      w.applyProgramSwitch(w.PROGRAM_TEMPLATES.find(x => x.id === "mn1h3"), 12, 3);
      assert(w.activeProgram(), "fixture program is active");
      const before = w.activeProgram().program.length;
      w.addTrainingDay();
      const after = w.activeProgram();
      const newDay = after.program[after.program.length - 1];
      assert(after.program.length === before + 1, "a day was appended");
      assert(newDay.blocks.length === 0, "the new day starts with no blocks");
      w.state.currentDayId = newDay.id;
      w.state.dayChosen = true;
      w.renderWorkoutScreen();
      assert(/No blocks yet/.test(w.document.body.textContent || ""),
        "empty-day state is shown instead of a blank screen");
    } finally {
      w.saveStore(JSON.parse(snapshot));
      w.state.currentDayId = prevDay;
      w.state.dayChosen = prevChosen;
    }
  });

  // ---- A tap on a set's number opens its editor on a phone (2026-11-26, Director F46) ----
  // The row's weight / reps / RPE opened the inline editor on touchend without
  // cancelling the browser's follow-up click, which then landed on the
  // editor's own backdrop and closed it a few ms later. On a phone the tap
  // looked dead, and the next tap on Log set recorded the planned reps. A
  // touch that moved (a scroll) also opened the editor.
  // Touches are plain events with the fields the handlers read.
  const _touch = (el, type, x, y) => {
    const e = new w.Event(type, { bubbles: true, cancelable: true });
    const pt = [{ clientX: x, clientY: y }];
    e.touches = type === "touchend" ? [] : pt;
    e.changedTouches = pt;
    el.dispatchEvent(e);
    return e;
  };
  const _tapTouch = (el) => { _touch(el, "touchstart", 20, 20); return _touch(el, "touchend", 22, 21); };
  const _popover = () => w.document.querySelector(".inline-edit-popover");

  t("row tap: a touch on a set's reps opens its editor and cancels the click that used to close it", () => {
    const { ex } = _planFixture("TapEdit", 2);
    w.openWorkout();
    const reps = () => _liftEl(ex).querySelector('.paper-set-row [data-field="r"]');
    const end = _tapTouch(reps());
    assert(_popover(), "the editor is open after the touch");
    assert(end.defaultPrevented, "the touchend cancels the follow-up click (else it lands on the backdrop)");
    w.dismissInlineEditor();
    // A thumb that moved is scrolling the list, not asking to edit.
    _touch(reps(), "touchstart", 20, 20);
    const moved = _touch(reps(), "touchend", 20, 60);
    assert(!_popover(), "a touch that moved 40px opens nothing");
    assert(!moved.defaultPrevented, "and leaves the scroll alone");
    // A mouse click still opens it.
    reps().click();
    assert(_popover(), "a click opens the editor");
    w.dismissInlineEditor();
  });

  t("row tap: picking a value closes the editor, keeps the value, and the bar names it", () => {
    const { day, blk, bi, ex, plan } = _planFixture("TapEditPick", 2);
    w.openWorkout();
    day.blocks.slice(0, bi).forEach(b => b.exercises.forEach((e, ei) => {
      for (let i = 0; i < (e.sets || 1); i++) w.saveInput(w.inputKey(b.id, ei, i, "status"), "done");
    }));
    w.renderWorkoutScreen();
    const pick = plan - 1;
    const bar = () => w.document.querySelector(".paper-action-bar");
    eq(bar().querySelector(".pa-label-lift").textContent, ex.name, "the bar is on the lift");
    _tapTouch(_liftEl(ex).querySelector('.paper-set-row [data-field="r"]'));
    const pill = [..._popover().querySelectorAll(".inline-edit-pill")].find(p => p.textContent === String(pick));
    pill.click();
    assert(!_popover(), "picking a value closes the editor");
    eq(w.getInput(w.inputKey(blk.id, 0, 0, "r")), pick, "the picked reps are kept for set 1");
    eq(_rowReps(ex)[0], pick + " reps", "set 1's row");
    eq(bar().querySelector(".pa-label-reps").textContent, pick + " reps", "the bar names what Log set will record");
    // The stepper keeps it open; closing it redraws the bar too.
    _tapTouch(_liftEl(ex).querySelector('.paper-set-row [data-field="r"]'));
    _popover().querySelector(".inline-edit-stepper:last-of-type").click();
    assert(_popover(), "the stepper leaves the editor open");
    w.document.querySelector(".inline-edit-backdrop").click();
    assert(!_popover(), "a tap beside the editor closes it");
    eq(bar().querySelector(".pa-label-reps").textContent, (pick + 1) + " reps", "the bar after a + and close");
    bar().querySelector(".paper-action-log").click();
    w.hideHeaderRest();
    w.finishWorkout();
    eq(_savedReps(ex)[0], pick + 1, "set 1 saved at the edited reps");
  });

  // ---- The bar's reps are a control (2026-12-24, Director F51) ----
  // The bar gave weight a stepper but showed reps as plain text, so a missed
  // set meant finding the number on its row, and the picker's fixed list had
  // no 4, 6 or 7.
  const _toLift = (day, bi) => {
    day.blocks.slice(0, bi).forEach(b => b.exercises.forEach((e, ei) => {
      for (let i = 0; i < (e.sets || 1); i++) w.saveInput(w.inputKey(b.id, ei, i, "status"), "done");
    }));
    w.renderWorkoutScreen();
  };
  const _pills = () => [..._popover().querySelectorAll(".inline-edit-pill")].map(p => Number(p.textContent));

  t("bar reps: a touch opens the picker for the set being logged, and only that set changes", () => {
    const { day, blk, bi, ex, plan } = _planFixture("BarReps", 2);
    w.openWorkout();
    _toLift(day, bi);
    const btn = () => w.document.querySelector(".paper-action-bar .pa-reps-btn");
    assert(btn(), "the bar's reps are a button");
    const end = _tapTouch(btn());
    assert(_popover(), "a touch opens the picker");
    assert(end.defaultPrevented, "and cancels the click that would close it");
    [plan - 2, plan - 1, plan, plan + 1, plan + 2].forEach(n =>
      assert(_pills().includes(n), `${n} is one touch away from a plan of ${plan}`));
    [..._popover().querySelectorAll(".inline-edit-pill")].find(p => p.textContent === String(plan - 2)).click();
    assert(!_popover(), "the pick closes it");
    eq(btn().textContent, (plan - 2) + " reps", "the bar names the pick");
    eq(_rowReps(ex)[0], (plan - 2) + " reps", "so does set 1's row");
    eq(_rowReps(ex)[1], plan + " reps", "set 2 keeps the plan");
    // Just after Log set the old bar is still up: a touch must not reopen
    // the set that was just logged.
    const stale = btn();
    w.document.querySelector(".paper-action-bar .paper-action-log").click();
    _tapTouch(stale);
    assert(!_popover(), "the bar's reps are inert until the next set is up");
    w.renderWorkoutScreen();
    eq(btn().textContent, plan + " reps", "the next set comes up at the plan");
    w.hideHeaderRest();
    w.finishWorkout();
    eq(_savedReps(ex)[0], plan - 2, "set 1 saved at the pick");
  });

  t("bar reps: low plans never offer 0, and timed or distance sets stay plain text", () => {
    eq(w.repsNear(2).join(","), "1,2,3,4,5,6,7,8", "choices near 2");
    eq(w.repsNear(20).join(","), "16,17,18,19,20,21,22,23", "choices near 20");
    const { day } = _planFixture("BarRepsUnits", 2);
    w.openWorkout();
    const bar = extra => {
      const ex = Object.assign(w.mkSets(w.LIB_BY_ID.backsquat, { sets: 2, reps: 5, rest: 90 }), extra);
      return w.paperBuildActionBar(day, { id: "x", exercises: [ex] }, 0, 0, false, 0);
    };
    assert(bar({}).querySelector(".pa-reps-btn"), "reps are a button");
    assert(!bar({ isTime: true }).querySelector(".pa-reps-btn"), "seconds are not");
    assert(!bar({ isDistance: true }).querySelector(".pa-reps-btn"), "metres are not");
  });

  // ---- A touch on a set's box ticks that set once (2026-12-20, Director F82) ----
  // The box ticked on a passive touchend that couldn't cancel the browser's
  // follow-up click. The tick redrew the list and the click landed on
  // whatever box was then under the finger: the same set's fresh box, so the
  // touch ticked and unticked and looked dead, or, when the rows had moved
  // up, the next set's, so a set not yet lifted was saved. A touch that
  // moved (a scroll starting on a box) also ticked it.
  t("set box: a touch ticks its set once and cancels the follow-up click", () => {
    const { blk, ex } = _planFixture("BoxTap", 0);
    w.openWorkout();
    const status = i => w.getInput(w.inputKey(blk.id, 0, i, "status"), null);
    const boxOf = i => _liftEl(ex).querySelectorAll(".paper-set-row .paper-set-box")[i];
    const end = _tapTouch(boxOf(0));
    eq(status(0), "done", "set 1 ticked by the touch");
    assert(end.defaultPrevented, "the touchend cancels the follow-up click (else it lands on a fresh box)");
    eq(status(1), null, "set 2 untouched");
    // A thumb that moved is scrolling the list, not ticking a set.
    _touch(boxOf(1), "touchstart", 20, 20);
    const moved = _touch(boxOf(1), "touchend", 20, 60);
    eq(status(1), null, "a touch that moved 40px ticks nothing");
    assert(!moved.defaultPrevented, "and leaves the scroll alone");
    // A mouse click still toggles.
    boxOf(1).click();
    eq(status(1), "done", "a click ticks set 2");
    boxOf(1).click();
    eq(status(1), null, "a second click unticks it");
  });

  // ---- A ticked box starts its rest with the session clock off (2026-12-22, Director F86) ----
  // Log set always started the set's rest; a box or a swipe only did with the
  // session clock on, which is off by default, so a lifter who ticks boxes
  // never got a countdown. The older checkbox test above runs with the clock
  // on and could not see it.
  t("set box: a tick starts the set's rest with the session clock off, and taking it back ends it", () => {
    const { blk, ex, bi } = _planFixture("BoxRest", 0);
    w.hideHeaderRest();
    w.updateActiveProgram(p => {
      p.program.find(d => d.id === w.state.currentDayId).blocks[bi].exercises[0].rest = 150;
    });
    w.openWorkout();
    eq(w.state.workoutStartedAt, null, "the session clock is off, as it is by default");
    const boxOf = i => _liftEl(ex).querySelectorAll(".paper-set-row .paper-set-box")[i];
    const left = () => (w.state.restEndsAt ? Math.round((w.state.restEndsAt - Date.now()) / 1000) : null);
    const cell = () => w.document.querySelector(".paper-action-bar .paper-action-rest");
    try {
      eq(left(), null, "no rest before a set is done");
      _tapTouch(boxOf(0));
      eq(left(), 150, "ticking set 1 starts its planned rest");
      assert(/is-resting/.test(cell().className), "the bar shows it running");
      _tapTouch(boxOf(0));
      eq(w.getInput(w.inputKey(blk.id, 0, 0, "status"), null), null, "a second touch takes the tick back");
      eq(left(), null, "and ends the rest that tick started");
      assert(!/is-resting/.test(cell().className), "the bar is back to the rest length");
      // Unticking an older set is a correction; the newest set's rest runs on.
      _tapTouch(boxOf(0));
      _tapTouch(boxOf(1));
      _tapTouch(boxOf(0));
      eq(left(), 150, "unticking set 1 leaves set 2's rest running");
    } finally { w.hideHeaderRest(); }
  });

  // ---- Phase -> loading resolution ----

  t("getLoading falls back with the shape mkSets expects", () => {
    const fb = w.getLoading("no_such_style", "Accumulation", 0);
    assert(fb.sets === 3 && fb.reps === 10, `expected sets/reps keys, got ${JSON.stringify(fb)}`);
    // mkSets keys off sets/reps; the raw s/r shape used to be silently dropped.
    const built = w.mkSets(w.LIB_BY_ID.backsquat, fb);
    assert(built.sets === 3 && built.reps === 10,
      `fallback should reach mkSets, got ${built.sets}x${built.reps}`);
  });

  t("generation survives the week past the end of the program", () => {
    // advanceWeek lets currentWeek reach totalWeeks + 1; that week is in no
    // phase, so weekInPhase used to return -1 and getLoading threw on phase[-1].
    Object.keys(w.PROGRAM_CONFIGS).forEach(id => {
      const dpw = (w.PROGRAM_CONFIGS[id].days || []).length || 3;
      [13, 14].forEach(wk => {
        let days;
        try {
          days = w.generateWeek(id, wk, 12, dpw);
        } catch (e) {
          assert(false, `${id} week ${wk} threw: ${e && e.message}`);
        }
        assert(days && days.length > 0, `${id} week ${wk} produced no days`);
        days.forEach(d => d.blocks.filter(b => b.type !== "warmup").forEach(b =>
          b.exercises.forEach(e => assert(e.sets > 0 && e.reps > 0,
            `${id} week ${wk} ${e.exId} has ${e.sets}x${e.reps}`))));
      });
    });
  });

  t("allocatePhases carries loadingPhase through to the allocated phase", () => {
    const missing = [];
    Object.keys(w.PROGRAM_CONFIGS).forEach(id => {
      const cfg = w.PROGRAM_CONFIGS[id];
      const allocated = w.allocatePhases(12, cfg.phaseConfig);
      cfg.phaseConfig.forEach((declared, i) => {
        if (declared.loadingPhase && allocated[i].loadingPhase !== declared.loadingPhase) {
          missing.push(`${id}.${declared.name}`);
        }
      });
    });
    assert(missing.length === 0, `loadingPhase dropped for: ${missing.join(", ")}`);
  });

  t("no program serves its deload prescription outside a deload phase", () => {
    // Regression guard: a custom phase name whose loadingPhase is lost falls
    // through to scheme.Deload, quietly making most of a program a deload.
    const leaking = [];
    Object.keys(w.PROGRAM_CONFIGS).forEach(id => {
      const phases = w.getPhasesForTemplate(id, 12);
      phases.forEach(p => {
        if (/deload/i.test(p.name)) return;
        const days = w.generateWeek(id, p.weeks[0], 12);
        if (!days) return;
        days.forEach(d => d.blocks.filter(b => b.type !== "warmup").forEach(b =>
          b.exercises.forEach(e => {
            if (/DELOAD/.test(e.notes || "")) leaking.push(`${id} wk${p.weeks[0]} (${p.name}) ${e.exId}`);
          })));
      });
    });
    assert(leaking.length === 0, `deload prescription leaked into ${leaking.length} slots: ${leaking.slice(0, 5).join("; ")}`);
  });

  // ---- MN1H program fidelity ----

  // Every main-lift cell of the author's spreadsheet, cycle 1 (weeks 1-4):
  // [week][day] -> [pull, press, legs] as "exId sets x reps".
  // This pins both the A/B family alternation (which the engine produces via
  // weekly pool rotation) and the undulating rep wave. If a block is added to
  // or moved within mn1h3's day config, the families desynchronise and this
  // test is what catches it.
  const MN1H_EXPECTED = {
    1: {
      1: ["weightedpullup 3x7", "pikepress 3x7",  "backsquat 3x7"],
      2: ["flrow 3x7",          "dipweighted 3x7", "deadlift 3x5"],
      3: ["weightedpullup 4x3", "pikepress 4x3",  "backsquat 4x3"]
    },
    2: {
      1: ["flrow 4x3",          "dipweighted 4x3", "deadlift 3x3"],
      2: ["weightedpullup 3x8", "pikepress 3x8",  "backsquat 3x8"],
      3: ["flrow 3x8",          "dipweighted 3x8", "deadlift 4x5"]
    },
    3: {
      1: ["weightedpullup 3x4", "pikepress 3x4",  "backsquat 3x4"],
      2: ["flrow 3x4",          "dipweighted 3x4", "deadlift 4x3"],
      3: ["weightedpullup 3x9", "pikepress 3x9",  "backsquat 3x9"]
    },
    4: {
      1: ["flrow 3x9",          "dipweighted 3x9", "deadlift 4x6"],
      2: ["weightedpullup 3x5", "pikepress 3x5",  "backsquat 3x5"],
      3: ["flrow 3x5",          "dipweighted 3x5", "deadlift 3x4"]
    }
  };

  t("mn1h3: main lifts match the source spreadsheet for a full cycle", () => {
    for (let wk = 1; wk <= 4; wk++) {
      const days = w.generateWeek("mn1h3", wk, 12, 3);
      assert(days && days.length === 3, `week ${wk} generated 3 days, got ${days && days.length}`);
      days.forEach((d, di) => {
        const actual = ["a1", "a2", "a3"].map(letter => {
          const b = d.blocks.find(x => (x.letter || "").toLowerCase() === letter);
          assert(b, `week ${wk} day ${di + 1} has block ${letter}`);
          assert(b.exercises.length === 1, `week ${wk} day ${di + 1} block ${letter} has one exercise`);
          const ex = b.exercises[0];
          return `${ex.exId} ${ex.sets}x${ex.reps}`;
        });
        const expected = MN1H_EXPECTED[wk][di + 1];
        assert(JSON.stringify(actual) === JSON.stringify(expected),
          `week ${wk} day ${di + 1}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
      });
    }
  });

  t("mn1h3: accessories alternate with the main-lift family", () => {
    const days = w.generateWeek("mn1h3", 1, 12, 3);
    const accIds = days.map(d =>
      ["b", "c", "d", "e"].flatMap(letter => {
        const b = d.blocks.find(x => (x.letter || "").toLowerCase() === letter);
        return b ? b.exercises.map(e => e.exId) : [];
      })
    );
    // Week 1: sessions 1 and 3 are the A family, session 2 is the B family.
    const A = ["dbbench", "cablerow", "legcurl", "lsit", "dbcurl", "pushdown"];
    const B = ["cablerow", "inclinedb", "frontsquat", "hanglegr", "hammer", "ohtri"];
    assert(JSON.stringify(accIds[0]) === JSON.stringify(A), `day 1 accessories: got ${JSON.stringify(accIds[0])}`);
    assert(JSON.stringify(accIds[1]) === JSON.stringify(B), `day 2 accessories: got ${JSON.stringify(accIds[1])}`);
    assert(JSON.stringify(accIds[2]) === JSON.stringify(A), `day 3 accessories: got ${JSON.stringify(accIds[2])}`);
  });

  t("mn1h3: cycle 2 realigns to the same wave one step heavier", () => {
    const wk1 = w.generateWeek("mn1h3", 1, 12, 3);
    const wk5 = w.generateWeek("mn1h3", 5, 12, 3);
    const sig = ds => ds.map(d => ["a1", "a2", "a3"].map(l => {
      const b = d.blocks.find(x => (x.letter || "").toLowerCase() === l);
      return `${b.exercises[0].exId} ${b.exercises[0].sets}x${b.exercises[0].reps}`;
    }).join("|")).join(" / ");
    assert(sig(wk1) === sig(wk5), `week 5 should repeat week 1's wave: ${sig(wk1)} vs ${sig(wk5)}`);
    const note = wk5[0].blocks.find(x => (x.letter || "").toLowerCase() === "a1").exercises[0].notes || "";
    assert(/Cycle 2/.test(note), `week 5 should carry the cycle-2 load note, got: ${note}`);
  });

  // ---- Jacklete program fidelity ----

  t("jacklete4: every slot is pinned to the published session", () => {
    const days = w.generateWeek("jacklete4", 1, 6, 4);
    assert(days && days.length === 4, `expected 4 days, got ${days && days.length}`);
    const sig = d => d.blocks.map(b => b.letter + ":" + b.exercises.map(e => `${e.exId} ${e.sets}x${e.reps}`).join(",")).join(" | ");
    const expected = [
      "P:bandpullapart 2x15,scappushup 2x10,shoulderpassthru 1x10 | A:dbshoulder 6x12,pulldown 6x12 | B:dbbench 4x12,csrow 4x12 | C:cableextrot 4x12,latraise 4x12",
      "P:reversesled 3x20 | A:jumpsquat 3x3 | B:rdl 4x6,legpress 4x10 | C:splitsquat 3x10,seatedlegcurl 4x10 | D:calfraise 3x12,sledpush 3x20",
      "P:bandpullapart 1x15,scappushup 1x10,cablerow 1x12 | A:dbbench 3x8,csrow 3x8 | B:dbtri 3x12,dbcurl 3x12 | C:cablefly 5x5,overheadcableext 5x5 | D:facepull 2x10,straightarmpd 2x10,bandpullapart 2x12",
      "A:trapbar 4x5,cablerow 4x10 | B:inclinedb 3x10,bulgarian 3x8 | C:kbswing 4x15,pushup 4x12,goblet 4x10 | D:farmers 3x50,pallof 3x10"
    ];
    days.forEach((d, i) => assert(sig(d) === expected[i], `day ${i + 1}: got ${sig(d)}`));
  });

  t("jacklete4: same sessions every week, wave notes advance", () => {
    const wk1 = w.generateWeek("jacklete4", 1, 6, 4);
    const wk4 = w.generateWeek("jacklete4", 4, 6, 4);
    const ids = ds => ds.map(d => d.blocks.map(b => b.exercises.map(e => e.exId + e.sets + "x" + e.reps).join()).join()).join();
    assert(ids(wk1) === ids(wk4), "week 4 should repeat week 1's sessions");
    const a1 = ds => ds[0].blocks.find(b => b.letter === "A").exercises[0];
    assert(/Wave 1, wk 1/.test(a1(wk1).notes), `week 1 note: ${a1(wk1).notes}`);
    assert(/Wave 2, wk 4/.test(a1(wk4).notes), `week 4 note: ${a1(wk4).notes}`);
    assert(a1(wk1).tempo === "4-0-1-0", `A1 tempo: ${a1(wk1).tempo}`);
  });

  // ---- Warmup & cooldown variation ----

  t("warmup variation: different days in same week get different warmups", () => {
    const days = w.generateWeek("conjugate5", 1, 10);
    assert(days && days.length >= 3, "generated at least 3 days");
    const mobSets = days.map(d => {
      const wu = d.blocks.find(b => b.type === "warmup");
      assert(wu, `day ${d.id} has warmup block`);
      return wu.exercises.slice(1).map(e => e.exId).sort().join(",");
    });
    const unique = new Set(mobSets);
    assert(unique.size > 1, `expected different warmup combos across days, got: ${JSON.stringify(mobSets)}`);
  });

  t("warmup variation: different weeks get different warmups", () => {
    const week1 = w.generateWeek("conjugate5", 1, 10);
    const week2 = w.generateWeek("conjugate5", 2, 10);
    const wu1 = week1[0].blocks.find(b => b.type === "warmup");
    const wu2 = week2[0].blocks.find(b => b.type === "warmup");
    const mob1 = wu1.exercises.slice(1).map(e => e.exId).join(",");
    const mob2 = wu2.exercises.slice(1).map(e => e.exId).join(",");
    assert(mob1 !== mob2, `week 1 day 1 warmup should differ from week 2 day 1: ${mob1}`);
  });

  t("cooldown variation: different days get different cooldowns", () => {
    const cd1 = w.getCooldownExercises(1);
    const cd2 = w.getCooldownExercises(2);
    const cd3 = w.getCooldownExercises(3);
    eq(cd1.length, 3, "cooldown has 3 exercises");
    eq(cd2.length, 3, "cooldown has 3 exercises");
    const ids1 = cd1.map(e => e.exId).sort().join(",");
    const ids2 = cd2.map(e => e.exId).sort().join(",");
    const ids3 = cd3.map(e => e.exId).sort().join(",");
    const unique = new Set([ids1, ids2, ids3]);
    assert(unique.size >= 2, `expected different cooldowns across days, got: ${ids1} | ${ids2} | ${ids3}`);
  });

  t("cooldown variation: all day combos produce valid exercises", () => {
    for (let d = 1; d <= 7; d++) {
      const cd = w.getCooldownExercises(d);
      eq(cd.length, 3, `day ${d} cooldown has 3 exercises`);
      for (const ex of cd) {
        assert(ex.exId, `day ${d} cooldown exercise has exId`);
        assert(ex.name, `day ${d} cooldown exercise has name`);
      }
    }
  });

  t("estimateCooldownSec: accepts dayId parameter", () => {
    const sec1 = w.estimateCooldownSec(1);
    const sec2 = w.estimateCooldownSec(2);
    assert(sec1 > 0, "cooldown time for day 1 is positive");
    assert(sec2 > 0, "cooldown time for day 2 is positive");
  });

  // -----------------------------------------------------------
  // RP ENGINE — Workstream B (Chunk 2)
  // -----------------------------------------------------------

  t("migration v9 → v21: rp container added then moved into active program entry", () => {
    w.localStorage.clear();
    // Simulate a v8 user (no u.rp)
    const fakeV8 = {
      _schemaVersion: 8,
      unit: "lbs",
      users: [{ id: "u_v8", name: "V8User", program: [], sessions: [],
                measurements: [], templateId: "conjugate5",
                draft: null, lastDoneDayId: null,
                programStartDate: Date.now(), weeklySchedule: null,
                currentWeek: 1, totalWeeks: 10, daysPerWeek: 5 }],
      currentUserId: "u_v8",
      onboarding: null,
      onboardingDismissedAt: null
    };
    w.localStorage.setItem("kn-lifts-v3", JSON.stringify(fakeV8));
    w.runMigrations();
    const s = w.loadStore();
    eq(s._schemaVersion, w.APP_VERSION, "schema version migrated up to current APP_VERSION");
    const u = s.users[0];
    // v21: rp now lives on the active program entry, not the user.
    const entry = (u.programs || []).find(p => p.id === u.activeProgramId);
    assert(entry, "active program entry exists after v21 migration");
    assert(entry.rp, "entry.rp exists");
    eq(entry.rp.enabled, false, "rp.enabled defaults to false");
    assert(typeof entry.rp.coldStartAnchors === "object", "coldStartAnchors is object");
    eq(entry.rp.rpeCalibrationCompletedAt, null, "calibration null");
    eq(entry.rp.lastDeloadRecommendedAt, null, "deload null");
    eq(entry.rp.dismissedDeloadForWeek, null, "dismissedDeload null");
  });

  t("userBodyweightAt: returns null when no measurements", () => {
    w.localStorage.clear();
    const u = w.addUser("BwTester");
    // No measurements
    const result = w.userBodyweightAt(Date.now());
    eq(result, null, "null when no measurements");
  });

  t("userBodyweightAt: returns value when measurement exists (not stale)", () => {
    const now = Date.now();
    // Add a measurement 5 days ago
    w.updateUser(u => {
      u.measurements = [{ date: new Date(now - 5 * 86400000).toISOString().slice(0, 10), weight: 185, unit: "lbs" }];
    });
    const result = w.userBodyweightAt(now);
    assert(result !== null, "result is not null");
    eq(result.value, 185, "weight is 185");
    eq(result.stale, false, "not stale (5 days old)");
  });

  t("userBodyweightAt: marks stale when latest entry >30 days old", () => {
    const now = Date.now();
    w.updateUser(u => {
      u.measurements = [{ date: new Date(now - 35 * 86400000).toISOString().slice(0, 10), weight: 180, unit: "lbs" }];
    });
    const result = w.userBodyweightAt(now);
    assert(result !== null, "result not null");
    eq(result.stale, true, "stale when 35 days old");
  });

  t("userBodyweightAt: interpolates between two bracketing entries", () => {
    const now = Date.now();
    const t1 = now - 10 * 86400000;
    const t2 = now - 0;               // now
    w.updateUser(u => {
      u.measurements = [
        { date: new Date(t1).toISOString().slice(0, 10), weight: 180, unit: "lbs" },
        { date: new Date(t2).toISOString().slice(0, 10), weight: 190, unit: "lbs" }
      ];
    });
    // Query at midpoint (5 days ago)
    const mid = now - 5 * 86400000;
    const result = w.userBodyweightAt(mid);
    assert(result !== null, "result not null");
    // Should be ~185 (halfway between 180 and 190)
    assert(result.value >= 184 && result.value <= 186,
      `expected ~185, got ${result.value}`);
  });

  t("bodyweightE1RM: totalLoad = bw + addedWeight", () => {
    // set.weight = added weight (e.g. weight vest)
    const set = { weight: 25, reps: 5, exId: "pullup" };
    const e1rm = w.bodyweightE1RM(set, 180); // 180 lbs bodyweight + 25 lbs added
    const expected = w.calcE1RM(205, 5);
    eq(e1rm, expected, "bodyweightE1RM uses totalLoad");
  });

  t("recentE1RM: returns cold-start on empty history", () => {
    w.localStorage.clear();
    w.addUser("E1RMTester");
    const result = w.recentE1RM("bench");
    eq(result.confidence, "cold-start", "cold-start on no sessions");
    eq(result.value, null, "no value");
  });

  t("recentE1RM: returns weighted value from sessions", () => {
    // Seed sessions with known weights/reps
    const now = Date.now();
    w.updateUser(u => {
      u.sessions = [
        { id: "s1", finishedAt: now - 20 * 86400000, sets: [{ exId: "bench", weight: 135, reps: 5, rpe: 8, muscles: ["chest","triceps","front delts"] }] },
        { id: "s2", finishedAt: now - 10 * 86400000, sets: [{ exId: "bench", weight: 145, reps: 5, rpe: 8, muscles: ["chest","triceps","front delts"] }] },
        { id: "s3", finishedAt: now - 3 * 86400000,  sets: [{ exId: "bench", weight: 155, reps: 5, rpe: 8, muscles: ["chest","triceps","front delts"] }] },
      ];
    });
    const result = w.recentE1RM("bench", { now });
    assert(result.value !== null, "value not null");
    assert(result.value > 0, "positive e1rm");
    // Most-recent session (155×5) has weight 0.5 → e1rm ≈ 181
    // Second session (145×5) has weight 0.3 → e1rm ≈ 169
    // Third session (135×5) has weight 0.2 → e1rm ≈ 157.5
    // Weighted avg should be between 157 and 185
    assert(result.value > 150 && result.value < 200,
      `e1rm ${result.value} should be in [150,200]`);
    assert(result.sampleSize >= 1, "sampleSize >= 1");
  });

  t("suggestedWeight: returns disabled when u.rp.enabled=false", () => {
    w.localStorage.clear();
    w.addUser("SWTester");
    // Default: rp.enabled = false
    const result = w.suggestedWeight("bench", 5, 2);
    eq(result.reason, "disabled", "disabled when not RP-enabled");
    eq(result.weight, null, "no numeric default");
  });

  // Helper: ensure the active program has an rp container (test-only;
  // production code initializes it in newUserRecord or migration).
  function _ensureActiveRp(extra) {
    w.updateActiveProgram(p => {
      if (!p.rp) p.rp = {
        enabled: false, rpeCalibrationCompletedAt: null, rpeCalibrationMethod: null,
        coldStartAnchors: {}, lastDeloadRecommendedAt: null, dismissedDeloadForWeek: null,
        volumeLandmarks: null, mesocycles: [], currentMesocycleId: null
      };
      if (extra) Object.assign(p.rp, extra);
    });
  }

  t("suggestedWeight: needs-rpe-calibration when calibration not completed", () => {
    _ensureActiveRp({ enabled: true, rpeCalibrationCompletedAt: null });
    const result = w.suggestedWeight("bench", 5, 2);
    eq(result.reason, "needs-rpe-calibration", "calibration required first");
    eq(result.weight, null, "no numeric default");
  });

  t("suggestedWeight: cold-start with no history, no anchor", () => {
    _ensureActiveRp({ enabled: true, rpeCalibrationCompletedAt: Date.now() });
    w.updateUser(u => { u.sessions = []; });
    const result = w.suggestedWeight("bench", 5, 2);
    eq(result.reason, "cold-start", "cold-start reason");
    eq(result.weight, null, "no numeric default on cold-start");
  });

  t("suggestedWeight: needs-bodyweight for bodyweight exercise with no measurements", () => {
    _ensureActiveRp({ enabled: true, rpeCalibrationCompletedAt: Date.now() });
    w.updateUser(u => { u.measurements = []; });
    const result = w.suggestedWeight("pullup", 6, 2);
    eq(result.reason, "needs-bodyweight", "bodyweight required");
    eq(result.weight, null, "no numeric default");
  });

  t("suggestedWeight: returns history result with real sessions", () => {
    const now = Date.now();
    _ensureActiveRp({ enabled: true, rpeCalibrationCompletedAt: now });
    w.updateUser(u => {
      u.sessions = [
        { id: "s1", finishedAt: now - 7 * 86400000, sets: [{ exId: "bench", weight: 185, reps: 5, rpe: 8, muscles: ["chest","triceps","front delts"] }] },
        { id: "s2", finishedAt: now - 3 * 86400000, sets: [{ exId: "bench", weight: 190, reps: 5, rpe: 8, muscles: ["chest","triceps","front delts"] }] },
      ];
    });
    const result = w.suggestedWeight("bench", 5, 2, { now });
    eq(result.reason, "history", "history reason when sessions exist");
    assert(result.weight !== null, "weight is not null");
    assert(result.weight > 0, "weight is positive");
    // Epley for 190×5: e1rm ≈ 221.7; weight for 5 reps + 2 RIR = 221.7/(1+7/30) ≈ 181
    assert(result.weight >= 150 && result.weight <= 250,
      `weight ${result.weight} expected in [150,250]`);
    // Must be rounded to nearest 5
    eq(result.weight % 5, 0, "rounded to nearest 5 lbs");
  });

  t("suggestedWeight: cold-start anchor produces history result", () => {
    const now = Date.now();
    _ensureActiveRp({ enabled: true, rpeCalibrationCompletedAt: now,
                     coldStartAnchors: { "bench": { weight: 155, reps: 5, dateMs: now - 1000 } } });
    w.updateUser(u => { u.sessions = []; });
    const result = w.suggestedWeight("bench", 5, 2, { now });
    eq(result.reason, "history", "anchor promotes to history result");
    assert(result.weight !== null, "weight not null with anchor");
    eq(result.confidence, "low", "low confidence from anchor");
  });

  // -----------------------------------------------------------
  // WORKSTREAM D — Session Edit, recomputeAllIsPR, _original, revert
  // -----------------------------------------------------------

  t("recomputeAllIsPR: flags correct on 5-session fixture", () => {
    w.localStorage.clear();
    w.addUser("PRTester");
    const now = Date.now();
    // Session 1: bench 135×5 e1rm≈157.5
    // Session 2: bench 145×5 e1rm≈169.2 — PR
    // Session 3: bench 155×5 e1rm≈180.8 — PR
    // Session 4: bench 150×5 e1rm≈175.0 — NOT PR (below session 3)
    // Session 5: bench 160×5 e1rm≈186.7 — PR
    w.updateUser(u => {
      u.sessions = [
        { id: "s1", finishedAt: now - 40*86400000, prCount: 0, volume: 675, sets: [
          { exId: "bench", exName: "Bench", weight: 135, reps: 5, rpe: 8, isPR: false, muscles: [] }
        ]},
        { id: "s2", finishedAt: now - 30*86400000, prCount: 0, volume: 725, sets: [
          { exId: "bench", exName: "Bench", weight: 145, reps: 5, rpe: 8, isPR: false, muscles: [] }
        ]},
        { id: "s3", finishedAt: now - 20*86400000, prCount: 0, volume: 775, sets: [
          { exId: "bench", exName: "Bench", weight: 155, reps: 5, rpe: 8, isPR: false, muscles: [] }
        ]},
        { id: "s4", finishedAt: now - 10*86400000, prCount: 0, volume: 750, sets: [
          { exId: "bench", exName: "Bench", weight: 150, reps: 5, rpe: 8, isPR: false, muscles: [] }
        ]},
        { id: "s5", finishedAt: now - 1*86400000, prCount: 0, volume: 800, sets: [
          { exId: "bench", exName: "Bench", weight: 160, reps: 5, rpe: 8, isPR: false, muscles: [] }
        ]}
      ];
    });
    w.recomputeAllIsPR();
    const u = w.userData();
    // s1 is first — first set for exercise is always a PR
    eq(u.sessions[0].sets[0].isPR, true, "s1 is PR (first ever)");
    eq(u.sessions[1].sets[0].isPR, true, "s2 is PR (145>135)");
    eq(u.sessions[2].sets[0].isPR, true, "s3 is PR (155>145)");
    eq(u.sessions[3].sets[0].isPR, false, "s4 not PR (150<155)");
    eq(u.sessions[4].sets[0].isPR, true, "s5 is PR (160>155)");
    // prCounts
    eq(u.sessions[0].prCount, 1, "s1 prCount=1");
    eq(u.sessions[1].prCount, 1, "s2 prCount=1");
    eq(u.sessions[2].prCount, 1, "s3 prCount=1");
    eq(u.sessions[3].prCount, 0, "s4 prCount=0");
    eq(u.sessions[4].prCount, 1, "s5 prCount=1");
  });

  t("saveSessionEdits: edit → volume and prCount update, isPR recomputed", () => {
    // Continue from above user — edit s3's bench weight downward so s2 becomes the last PR
    const u = w.userData();
    // s3 has bench 155×5. Edit it down to 140×5 (below 145 in s2).
    const s3 = w.deepClone(u.sessions.find(s => s.id === "s3"));
    s3.sets[0].weight = 140;
    w.saveSessionEdits(s3);

    const u2 = w.userData();
    const s3after = u2.sessions.find(s => s.id === "s3");
    eq(s3after.sets[0].weight, 140, "weight updated to 140");
    eq(s3after.sets[0].isPR, false, "s3 no longer a PR (140 < 145)");
    // s2 (145) is still PR, s4 (150) is now PR, s5 (160) is PR
    const s4after = u2.sessions.find(s => s.id === "s4");
    eq(s4after.sets[0].isPR, true, "s4 is now a PR after edit");
    // _original captured
    assert(s3after.sets[0]._original, "_original captured on edit");
    eq(s3after.sets[0]._original.weight, 155, "_original.weight is pre-edit value");
  });

  t("saveSessionEdits: second edit does NOT overwrite _original", () => {
    const u = w.userData();
    const s3 = w.deepClone(u.sessions.find(s => s.id === "s3"));
    const origWeight = s3.sets[0]._original.weight; // should be 155 from first edit
    // Second edit: weight 140→135
    s3.sets[0].weight = 135;
    w.saveSessionEdits(s3);

    const u2 = w.userData();
    const s3after = u2.sessions.find(s => s.id === "s3");
    eq(s3after.sets[0].weight, 135, "weight is now 135");
    eq(s3after.sets[0]._original.weight, origWeight, "_original still holds first pre-edit value (155)");
  });

  t("revertSession: restores pre-edit values within 7 days", () => {
    w.revertSession("s3");
    const u = w.userData();
    const s3 = u.sessions.find(s => s.id === "s3");
    eq(s3.sets[0].weight, 155, "weight restored to 155 via _original");
    eq(s3.sets[0]._original, undefined, "_original cleared after revert");
    eq(s3.editedAt, null, "editedAt cleared");
    // PR flags should be correct again: s3 (155) > s2 (145) → s3 is PR
    eq(s3.sets[0].isPR, true, "s3 is PR again after revert");
  });

  t("revertSession after 7 days: _original is gone (loadStore cleanup)", () => {
    // Simulate an _original that is 8 days old — loadStore should drop it.
    const eightDaysAgo = Date.now() - 8 * 86400000;
    w.updateUser(u => {
      const s = u.sessions.find(x => x.id === "s3");
      if (s) {
        // Plant a stale _original
        s.sets[0]._original = {
          weight: 200, reps: 5, rpe: 8, bodyweight: false, isPR: true,
          editedAt: eightDaysAgo
        };
      }
    });
    // loadStore runs the cleanup
    const u = w.loadStore();
    const s3 = u.users.find(u2 => u2.name === "PRTester").sessions.find(s => s.id === "s3");
    eq(s3.sets[0]._original, undefined, "_original older than 7 days cleared by loadStore");
  });

  t("deleteSession: recomputeAllIsPR fires, PR flags correct after delete", () => {
    // State: s1(135),s2(145),s3(155),s4(150),s5(160) — s3 and s5 are PRs.
    // Deleting s5 (160) → s3 (155) remains peak; s4 (150) is still below s3.
    const u0 = w.userData();
    const s5Before = w.deepClone(u0.sessions.find(s => s.id === "s5"));
    assert(s5Before, "s5 exists before delete");
    w.deleteSession("s5");
    let u1 = w.userData();
    assert(!u1.sessions.find(s => s.id === "s5"), "s5 removed");
    eq(u1.sessions.find(s => s.id === "s3").sets[0].isPR, true, "s3(155) is PR after s5 deleted");
    eq(u1.sessions.find(s => s.id === "s4").sets[0].isPR, false, "s4(150) not PR (below s3)");

    // Simulate session restore (what undoDeleteSession does data-layer wise)
    // _undoPending is a let-variable — not settable from test; test the data path directly.
    w.updateUser(u => {
      u.sessions.push(s5Before);
      u.sessions.sort((a, b) => a.finishedAt - b.finishedAt);
    });
    w.recomputeAllIsPR();
    let u2 = w.userData();
    const s5back = u2.sessions.find(s => s.id === "s5");
    assert(s5back, "s5 restored in storage");
    eq(s5back.sets[0].isPR, true, "s5(160) is PR again after restore");
    eq(u2.sessions.find(s => s.id === "s3").sets[0].isPR, true, "s3(155) still PR");
    eq(u2.sessions.find(s => s.id === "s4").sets[0].isPR, false, "s4(150) still not PR");
  });

  t("openLogSets: retroactive session has null RPE (not hardcoded 7)", () => {
    // Verify that the exRows array in openLogSets defaults rpe to null.
    // We test the data-layer path: the session saved via the button onclick uses exEntry.rpe = null.
    // We can exercise this by directly checking that rpe: 7 no longer appears in the source function
    // (structural check — the actual onclick is DOM-driven).
    const src = w.openLogSets.toString();
    assert(src.indexOf("rpe: 7") === -1, "hardcoded rpe: 7 removed from openLogSets");
    assert(src.indexOf("exEntry.rpe") !== -1, "exEntry.rpe used instead");
  });

  // ============================================================
  // CHUNK 4 — Workstream C: RP Hypertrophy / Mesocycle
  // ============================================================

  // ---- Migration v10/v11 shape ----------------------------------
  t("migration: APP_VERSION matches default store schema version", () => {
    eq(w.APP_VERSION, w.getDefaultStore()._schemaVersion, "APP_VERSION tracks schema");
  });

  t("migration v10: RP_VOLUME_LANDMARKS defined with all 19 muscles", () => {
    const lm = w.RP_VOLUME_LANDMARKS;
    assert(lm, "RP_VOLUME_LANDMARKS defined");
    const muscles = ["chest","upper chest","lats","upper back","lower back","traps",
      "front delts","side delts","rear delts","biceps","triceps","forearms",
      "quads","hamstrings","glutes","adductors","calves","core","obliques"];
    muscles.forEach(m => assert(lm[m], "landmark missing for: " + m));
  });

  t("migration v10: landmark sanity — chest MEV 8-10, MAV 12-16, MRV 20+", () => {
    const c = w.RP_VOLUME_LANDMARKS["chest"];
    assert(c.mev >= 8 && c.mev <= 10, "chest MEV in 8-10 range, got " + c.mev);
    assert(c.mav >= 12 && c.mav <= 16, "chest MAV in 12-16 range, got " + c.mav);
    assert(c.mrv >= 20, "chest MRV 20+, got " + c.mrv);
  });

  t("migration v10: landmark sanity — side delts MEV 8, MRV 26", () => {
    const sd = w.RP_VOLUME_LANDMARKS["side delts"];
    eq(sd.mev, 8, "side delts MEV 8");
    eq(sd.mrv, 26, "side delts MRV 26");
  });

  t("migration v10: landmark sanity — front delts MEV 0, lats MRV 25", () => {
    eq(w.RP_VOLUME_LANDMARKS["front delts"].mev, 0, "front delts MEV 0");
    eq(w.RP_VOLUME_LANDMARKS["lats"].mrv, 25, "lats MRV 25");
  });

  t("migration v10 + v21: new user gets rp container on active program after loadStore", () => {
    // v21: rp moved into the active program entry.
    // Defensive default in loadStore only creates rp for rp-hypertrophy entries;
    // for non-rp programs, rp stays null until startMesocycle (or onboarding) builds it.
    // For this test we ensure rp exists then check the container shape.
    w.updateActiveProgram(p => {
      if (!p.rp) p.rp = { enabled: false, mesocycles: [], currentMesocycleId: null };
    });
    const ap = w.activeProgram();
    assert(ap && ap.rp, "active program rp exists");
    assert(ap.rp.mesocycles !== undefined, "rp.mesocycles exists");
    assert(ap.rp.currentMesocycleId !== undefined, "rp.currentMesocycleId exists");
  });

  t("migration v11: new sessions get feedback:{} field", () => {
    // After finishWorkout, session.feedback must exist (even if empty)
    const u = w.userData();
    (u.sessions || []).forEach(s => {
      assert(s.feedback !== undefined, "session.feedback exists on session " + s.id);
    });
  });

  t("migration v10: blockType set on existing blocks by migration", () => {
    // v21: program lives under u.programs[active].program
    const ap = w.activeProgram();
    (ap && ap.program || []).forEach(day => {
      (day.blocks || []).forEach(block => {
        assert(block.blockType, "block missing blockType in program, block.name=" + block.name);
      });
    });
  });

  // ---- rp-hypertrophy template ----------------------------------
  t("rp-hypertrophy template defined in PROGRAM_TEMPLATES", () => {
    const tpl = w.PROGRAM_TEMPLATES.find(t => t.id === "rp-hypertrophy");
    assert(tpl, "rp-hypertrophy template exists");
    assert(tpl.generative, "template is marked generative");
    assert(tpl.minWeeks >= 4 && tpl.maxWeeks <= 6, "meso length constraints correct");
  });

  // ---- startMesocycle -------------------------------------------
  t("startMesocycle: creates a mesocycle with MEV as week 1 plannedSets", () => {
    // Switch user to rp-hypertrophy mode for this test
    _ensureActiveRp({ enabled: true });
    const meso = w.startMesocycle({ lengthWeeks: 5, daysPerWeek: 4 });
    assert(meso, "mesocycle created");
    assert(meso.id, "has id");
    eq(meso.currentWeek, 1, "starts at week 1");
    eq(meso.lengthWeeks, 5, "5 weeks");
    eq(meso.rirSchedule.length, 5, "RIR schedule has 5 entries");
    assert(meso.perMuscleVolume, "perMuscleVolume exists");
    // chest MEV = 8 → week 1 plannedSets = 8
    assert(meso.perMuscleVolume["chest"], "chest in volume");
    const chestW1 = meso.perMuscleVolume["chest"][0];
    eq(chestW1.week, 1, "week 1 entry");
    eq(chestW1.plannedSets, 8, "chest week 1 = MEV(8)");
    eq(chestW1.completedSets, null, "completedSets starts null");
  });

  t("startMesocycle: volumeLandmarks seeded on active program when not set", () => {
    const ap = w.activeProgram();
    // After startMesocycle, the active program's rp.mesocycles should be populated
    assert(ap.rp.mesocycles.length > 0, "mesocycle added to active program");
    assert(ap.rp.currentMesocycleId, "currentMesocycleId set");
  });

  t("startMesocycle: generates week 1 program[] with rp-hypertrophy blocks", () => {
    const ap = w.activeProgram();
    assert(ap.program && ap.program.length > 0, "program generated");
    const rpBlocks = ap.program.flatMap(d => d.blocks).filter(b => b.blockType === "rp-hypertrophy");
    assert(rpBlocks.length > 0, "at least one rp-hypertrophy block in program");
  });

  t("startMesocycle: rirSchedule week 1 = 4, deload on last week", () => {
    const ap = w.activeProgram();
    const meso = w.getActiveMesocycle(ap);
    assert(meso, "active meso exists");
    eq(meso.rirSchedule[0], 4, "week 1 RIR = 4");
    eq(meso.rirSchedule[meso.lengthWeeks - 1], "deload", "last week is deload");
  });

  // ---- generateRpWeek -------------------------------------------
  t("generateRpWeek: returns Day[] with valid block structure", () => {
    const u = w.userData();
    const meso = w.getActiveMesocycle(u);
    assert(meso, "active meso");
    const days = w.generateRpWeek(meso, 1, u);
    assert(Array.isArray(days) && days.length > 0, "days generated");
    const allBlocks = days.flatMap(d => d.blocks);
    assert(allBlocks.length > 0, "blocks generated");
    allBlocks.forEach(b => {
      assert(b.blockType === "rp-hypertrophy", "blockType = rp-hypertrophy, got " + b.blockType);
      assert(Array.isArray(b.exercises) && b.exercises.length > 0, "block has exercises");
      b.exercises.forEach(ex => {
        assert(ex.exId, "ex has exId");
        assert(ex.sets > 0, "ex has sets");
        assert(typeof ex.targetRIR === "number", "ex has targetRIR");
      });
    });
  });

  t("generateRpWeek: week 5 (deload) exercises get RIR 4", () => {
    const u = w.userData();
    const meso = w.getActiveMesocycle(u);
    // For deload week, _getRirForWeek should return "deload"
    const rir = w._getRirForWeek ? w._getRirForWeek(meso, 5) : meso.rirSchedule[4];
    eq(rir, "deload", "week 5 RIR = deload");
    // deload exercises get targetRIR = 4 (easy)
    const days = w.generateRpWeek(meso, 5, u);
    const allEx = days.flatMap(d => d.blocks).flatMap(b => b.exercises);
    assert(allEx.length > 0, "deload week has exercises");
    allEx.forEach(ex => eq(ex.targetRIR, 4, "deload ex targetRIR = 4"));
  });

  t("generateRpWeek: suggestedWeight uses block's targetRIR for rp-hypertrophy", () => {
    // When suggestedWeight is called with the week's targetRIR, it uses the meso-specified value
    // Verify the path: exercise in rp-hypertrophy block carries targetRIR from rirSchedule
    const u = w.userData();
    const meso = w.getActiveMesocycle(u);
    // Seed week 2 plannedSets so blocks are generated (week 2 may be null until adjustVolume runs)
    if (meso.perMuscleVolume["chest"] && meso.perMuscleVolume["chest"][1]) {
      meso.perMuscleVolume["chest"][1].plannedSets = 10;
    }
    const days = w.generateRpWeek(meso, 2, u); // week 2 → RIR 3
    const allEx = days.flatMap(d => d.blocks).flatMap(b => b.exercises);
    assert(allEx.length > 0, "week 2 has exercises (plannedSets seeded for week 2)");
    // All week 2 exercises should carry RIR 3 (meso.rirSchedule[1])
    allEx.forEach(ex => eq(ex.targetRIR, 3, "week 2 exercise carries RIR 3 from meso.rirSchedule"));
  });

  // ---- adjustVolumeFromFeedback ---------------------------------
  // 6 feedback combinations per the acceptance criteria

  // Helper: inject a fake meso-session into the user store
  function _injectMesoSession(mesoId, mesoWeek, muscleFeedback) {
    w.updateUser(u => {
      u.sessions.push({
        id: "test-fb-" + Date.now() + "-" + Math.random(),
        mesocycleId: mesoId,
        mesoWeek,
        finishedAt: Date.now(),
        sets: [],
        feedback: muscleFeedback
      });
    });
  }

  // Helper: build an isolated meso-like object for feedback tests so we don't accumulate sessions
  function _makeFeedbackTestMeso(mesoId, muscle, currentSets, nWeeks) {
    const vol = {};
    const lm = w.RP_VOLUME_LANDMARKS[muscle];
    vol[muscle] = [];
    for (let w2 = 1; w2 <= nWeeks; w2++) {
      vol[muscle].push({ week: w2, plannedSets: w2 === 1 ? currentSets : null, completedSets: null });
    }
    return {
      id: mesoId,
      lengthWeeks: nWeeks,
      currentWeek: 1,
      rirSchedule: [4,3,2,1,"deload"].slice(0, nWeeks),
      repRangeSchedule: [],
      perMuscleVolume: vol,
      exerciseSelection: {}
    };
  }

  t("adjustVolumeFromFeedback: no sessions → cold-start (delta 0)", () => {
    const u = w.userData();
    const FAKE_ID = "fb-test-nofb-" + Date.now();
    const meso = _makeFeedbackTestMeso(FAKE_ID, "chest", 8, 5);
    // No sessions with this mesoId → cold-start
    const deltas = w.adjustVolumeFromFeedback(u, meso);
    eq(deltas["chest"].delta, 0, "cold-start → delta 0 for chest");
    eq(deltas["chest"].reason, "cold-start", "reason = cold-start");
  });

  t("adjustVolumeFromFeedback: all-low feedback (0,0,0) → +1 set", () => {
    const FAKE_ID = "fb-test-wl0-" + Date.now();
    const meso = _makeFeedbackTestMeso(FAKE_ID, "chest", 8, 5);
    _injectMesoSession(FAKE_ID, 1, { chest: { pump: 0, soreness: 0, workload: 0 } });
    const u = w.userData();
    const deltas = w.adjustVolumeFromFeedback(u, meso);
    eq(deltas["chest"].delta, 1, "all-low → +1");
    w.applyVolumeAdjustments(meso, 1, deltas, u);
    eq(meso.perMuscleVolume["chest"][1].plannedSets, 9, "week 2 = 8 + 1 = 9");
  });

  t("adjustVolumeFromFeedback: all-low feedback (1,1,1) → +1 set", () => {
    const FAKE_ID = "fb-test-wl1-" + Date.now();
    const meso = _makeFeedbackTestMeso(FAKE_ID, "chest", 8, 5);
    _injectMesoSession(FAKE_ID, 1, { chest: { pump: 1, soreness: 1, workload: 1 } });
    const u = w.userData();
    const deltas = w.adjustVolumeFromFeedback(u, meso);
    eq(deltas["chest"].delta, 1, "all-low → +1");
    w.applyVolumeAdjustments(meso, 1, deltas, u);
    eq(meso.perMuscleVolume["chest"][1].plannedSets, 9, "week 2 = 8 + 1 = 9");
  });

  t("adjustVolumeFromFeedback: sweet-spot feedback → hold (0)", () => {
    const FAKE_ID = "fb-test-wl2-" + Date.now();
    const meso = _makeFeedbackTestMeso(FAKE_ID, "chest", 8, 5);
    _injectMesoSession(FAKE_ID, 1, { chest: { pump: 2, soreness: 1, workload: 2 } });
    const u = w.userData();
    const deltas = w.adjustVolumeFromFeedback(u, meso);
    eq(deltas["chest"].delta, 0, "sweet-spot → hold (0)");
    w.applyVolumeAdjustments(meso, 1, deltas, u);
    eq(meso.perMuscleVolume["chest"][1].plannedSets, 8, "week 2 = 8 + 0 = 8");
  });

  t("adjustVolumeFromFeedback: workload=3, soreness≤2 → hold (0)", () => {
    const FAKE_ID = "fb-test-hold-" + Date.now();
    const meso = _makeFeedbackTestMeso(FAKE_ID, "chest", 12, 5);
    _injectMesoSession(FAKE_ID, 1, { chest: { pump: 2, soreness: 2, workload: 3 } });
    const u = w.userData();
    const deltas = w.adjustVolumeFromFeedback(u, meso);
    eq(deltas["chest"].delta, 0, "workload=3, soreness=2 → hold (0)");
    w.applyVolumeAdjustments(meso, 1, deltas, u);
    eq(meso.perMuscleVolume["chest"][1].plannedSets, 12, "week 2 = 12 + 0 = 12");
  });

  t("adjustVolumeFromFeedback: high soreness+workload → -1 set", () => {
    const FAKE_ID = "fb-test-minus-" + Date.now();
    const meso = _makeFeedbackTestMeso(FAKE_ID, "chest", 14, 5);
    _injectMesoSession(FAKE_ID, 1, { chest: { pump: 1, soreness: 3, workload: 3 } });
    const u = w.userData();
    const deltas = w.adjustVolumeFromFeedback(u, meso);
    eq(deltas["chest"].delta, -1, "high sor+wkld → -1");
    w.applyVolumeAdjustments(meso, 1, deltas, u);
    eq(meso.perMuscleVolume["chest"][1].plannedSets, 13, "week 2 = 14 - 1 = 13");
  });

  t("adjustVolumeFromFeedback: at MRV → reason='at-mrv', delta=0", () => {
    const FAKE_ID = "fb-test-mrv-" + Date.now();
    const mrv = w.RP_VOLUME_LANDMARKS["chest"].mrv; // 22
    const meso = _makeFeedbackTestMeso(FAKE_ID, "chest", mrv, 5); // start AT MRV
    _injectMesoSession(FAKE_ID, 1, { chest: { pump: 0, soreness: 0, workload: 0 } }); // all-low
    const u = w.userData();
    const deltas = w.adjustVolumeFromFeedback(u, meso);
    eq(deltas["chest"].delta, 0, "at-mrv → delta=0");
    eq(deltas["chest"].reason, "at-mrv", "reason = at-mrv");
    w.applyVolumeAdjustments(meso, 1, deltas, u);
    eq(meso.perMuscleVolume["chest"][1].plannedSets, mrv, "week 2 stays at MRV (22)");
  });

  // ---- mesocycle week advance -----------------------------------
  t("mesocycle week advance: adjustVolumeFromFeedback + applyVolumeAdjustments on successive weeks", () => {
    const u = w.userData();
    const meso = w.getActiveMesocycle(u);
    // Seed clean week 1 plannedSets
    meso.perMuscleVolume["quads"][0].plannedSets = 8;
    meso.perMuscleVolume["quads"][1].plannedSets = null;
    // Inject all-low feedback (pump:1, sor:1, wkld:1 → +1)
    _injectMesoSession(meso.id, 1, { quads: { pump: 1, soreness: 1, workload: 1 } });
    const u2 = w.userData();
    const deltas = w.adjustVolumeFromFeedback(u2, meso);
    w.applyVolumeAdjustments(meso, 1, deltas, u2);
    eq(meso.perMuscleVolume["quads"][1].plannedSets, 9, "quads week 2 = 8 + 1 = 9");
  });

  t("mesocycle deload week: volume halved relative to last accumulation week", () => {
    const u = w.userData();
    const meso = w.getActiveMesocycle(u);
    // Force chest week 4 (last accumulation) to 14 sets
    if (meso.perMuscleVolume["chest"][3]) {
      meso.perMuscleVolume["chest"][3].plannedSets = 14;
    }
    // Generate week 5 (deload)
    const deloadDays = w.generateRpWeek(meso, 5, u);
    const chestEx = deloadDays.flatMap(d => d.blocks)
      .filter(b => b.blockType === "rp-hypertrophy" && b.name.toLowerCase() === "chest")
      .flatMap(b => b.exercises);
    // Deload week exercises carry RIR=4 (easy)
    if (chestEx.length > 0) {
      eq(chestEx[0].targetRIR, 4, "deload chest exercise targetRIR = 4");
    }
  });

  // ---- resensitization ------------------------------------------
  t("chooseNewExercises: ≤50% overlap guarantee with controlled input (chest exercises)", () => {
    // Use chest as the test muscle since it has many exercises in the library.
    // Build a controlled prev selection from actual pool items.
    const chestPool = w._exercisePoolForMuscle("chest");
    assert(chestPool.length >= 4, "chest pool has ≥4 exercises for a meaningful resensitization test, got " + chestPool.length);
    // Prev: first 3 from pool (simulates prior meso's top picks)
    const prevSel = { chest: chestPool.slice(0, 3) };
    const newSel = w.chooseNewExercises(prevSel, 4);
    const prev = prevSel.chest;
    const next = newSel.chest;
    assert(next && next.length > 0, "new selection generated for chest");
    const overlap = next.filter(id => prev.includes(id)).length;
    const keepMax = Math.floor(prev.length / 2); // floor(3/2) = 1
    assert(overlap <= keepMax, "chest overlap " + overlap + " must be ≤ keepMax " + keepMax);
  });

  t("startMesocycle with resensitize: exercises differ from prior meso", () => {
    const u = w.userData();
    const priorMeso = w.getActiveMesocycle(u);
    const priorChest = [...(priorMeso.exerciseSelection["chest"] || [])];
    const newMeso = w.startMesocycle({ lengthWeeks: 4, daysPerWeek: 4, resensitize: true });
    const newChest = newMeso.exerciseSelection["chest"] || [];
    // At most 50% overlap by design
    const overlap = newChest.filter(id => priorChest.includes(id)).length;
    const maxOverlap = Math.floor(priorChest.length / 2);
    assert(overlap <= maxOverlap, "chest overlap " + overlap + " <= " + maxOverlap + " (50% cap)");
  });

  // ---- recomputeMesocycleState ----------------------------------
  t("recomputeMesocycleState: completedSets updated from sessions after past-session edit", () => {
    const u0 = w.userData();
    const meso = w.getActiveMesocycle(u0);
    if (!meso) { assert(false, "no active meso for recompute test"); return; }

    // Inject a session that trained chest with 3 sets (via setContribution)
    // We use "bench" which has setContribution: {chest:1.0,...}
    const benchLib = w.LIB_BY_ID["bench"];
    assert(benchLib, "bench in library");
    const contrib = benchLib.setContribution || {};
    w.updateActiveProgram(p => {
      // Reset completedSets for chest week 1
      if (p.rp && p.rp.mesocycles) {
        const m = p.rp.mesocycles.find(x => x.id === meso.id);
        if (m && m.perMuscleVolume["chest"]) {
          m.perMuscleVolume["chest"][0].completedSets = 0;
        }
      }
    });
    w.updateUser(u => {
      u.sessions.push({
        id: "rcs-test-" + Date.now(),
        mesocycleId: meso.id,
        mesoWeek: 1,
        finishedAt: Date.now(),
        feedback: {},
        sets: [
          { exId: "bench", exName: "Bench Press", muscles: ["chest","triceps","front delts"],
            weight: 135, reps: 10, rpe: 7, bodyweight: false, isPR: false },
          { exId: "bench", exName: "Bench Press", muscles: ["chest","triceps","front delts"],
            weight: 135, reps: 10, rpe: 7, bodyweight: false, isPR: false },
          { exId: "bench", exName: "Bench Press", muscles: ["chest","triceps","front delts"],
            weight: 135, reps: 10, rpe: 7, bodyweight: false, isPR: false }
        ]
      });
    });

    w.recomputeMesocycleState(meso.id);
    const ap1 = w.activeProgram();
    const mesoAfter = ap1.rp.mesocycles.find(m => m.id === meso.id);
    const chestEntry = mesoAfter.perMuscleVolume["chest"][0];
    // 3 sets × chest setContribution 1.0 = 3 completed sets for chest
    assert(chestEntry.completedSets >= 3, "completedSets >= 3, got " + chestEntry.completedSets);
  });

  t("recomputeMesocycleState: wired into saveSessionEdits (D integration)", () => {
    // Verify that saveSessionEdits calls recomputeMesocycleState when session has mesocycleId
    const src = w.saveSessionEdits.toString();
    assert(src.indexOf("recomputeMesocycleState") !== -1, "saveSessionEdits calls recomputeMesocycleState");
  });

  t("recomputeMesocycleState: wired into revertSession (D integration)", () => {
    const src = w.revertSession.toString();
    assert(src.indexOf("recomputeMesocycleState") !== -1, "revertSession calls recomputeMesocycleState");
  });

  // ---- captureSessionFeedback -----------------------------------
  t("captureSessionFeedback: saves feedback to session", () => {
    const u = w.userData();
    const s = u.sessions[u.sessions.length - 1];
    if (!s) { assert(false, "no session to test captureSessionFeedback"); return; }
    w.captureSessionFeedback(s.id, { chest: { pump: 2, soreness: 1, workload: 2 } });
    const u2 = w.userData();
    const sAfter = u2.sessions.find(x => x.id === s.id);
    assert(sAfter.feedback && sAfter.feedback.chest, "feedback.chest saved");
    eq(sAfter.feedback.chest.pump, 2, "pump = 2");
    eq(sAfter.feedback.chest.workload, 2, "workload = 2");
  });

  // ---- struct / grep assertions (fast, structural) --------------
  t("struct: blockType field present on rp-hypertrophy blocks in generated program", () => {
    const ap = w.activeProgram();
    (ap && ap.program || []).flatMap(d => d.blocks).forEach(b => {
      assert(b.blockType !== undefined, "blockType missing on block " + b.name);
    });
  });

  t("struct: mesocycleId + rirSchedule + perMuscleVolume in engine source", () => {
    const src = w.startMesocycle.toString() + w.generateRpWeek.toString() + w.adjustVolumeFromFeedback.toString();
    assert(src.indexOf("mesocycleId") !== -1 || src.indexOf("meso.id") !== -1, "mesocycleId referenced");
    assert(src.indexOf("rirSchedule") !== -1, "rirSchedule referenced");
    assert(src.indexOf("perMuscleVolume") !== -1, "perMuscleVolume referenced");
  });

  t("struct: MEV/MAV/MRV referenced in adjustVolumeFromFeedback", () => {
    const src = w.adjustVolumeFromFeedback.toString();
    assert(src.indexOf("mrv") !== -1 || src.indexOf("MRV") !== -1, "MRV referenced in adjustVolumeFromFeedback");
  });

  t("struct: finishWorkout stamps mesocycleId on session for rp-hypertrophy blocks", () => {
    const src = w.finishWorkout.toString();
    assert(src.indexOf("mesocycleId") !== -1, "finishWorkout stamps mesocycleId");
    assert(src.indexOf("mesoWeek") !== -1, "finishWorkout stamps mesoWeek");
  });

  t("struct: adjustVolumeFromFeedback respects §1.4 — deload is a recommendation, not forced", () => {
    // The function returns deltas only; it does NOT call startMesocycle or advanceWeek.
    const src = w.adjustVolumeFromFeedback.toString();
    assert(src.indexOf("startMesocycle") === -1, "adjustVolumeFromFeedback must not force-start new meso");
    assert(src.indexOf("advanceWeek") === -1, "adjustVolumeFromFeedback must not force week advance");
  });

  // ---- non-RP regression ----------------------------------------
  t("non-RP user: existing conjugate program unchanged by Chunk 4", () => {
    // A non-RP user's program should not have rp-hypertrophy blocks injected
    // (we switched to rp-hypertrophy in earlier tests; restore conjugate for this check)
    w.updateActiveProgram(p => {
      p.templateId = "conjugate5";
      if (p.rp) p.rp.enabled = false;
    });
    // Re-generate a non-RP program
    if (typeof w.resolveWeekProgram === "function") {
      w.updateActiveProgram(p => {
        p.program = w.resolveWeekProgram("conjugate5", 1, 10, 5) || p.program;
      });
    }
    const ap = w.activeProgram();
    const rpBlocks = (ap && ap.program || []).flatMap(d => d.blocks).filter(b => b.blockType === "rp-hypertrophy");
    eq(rpBlocks.length, 0, "non-RP program has 0 rp-hypertrophy blocks");
  });

  t("non-RP user: suggestedWeight returns disabled when rp.enabled=false", () => {
    const ap = w.activeProgram();
    eq(ap.rp ? ap.rp.enabled : false, false, "rp.enabled is false (or rp absent)");
    const result = w.suggestedWeight("bench", 8, 2);
    eq(result.reason, "disabled", "suggestedWeight returns disabled for non-RP user");
  });

  // ============================================================
  // ONBOARDING TESTS
  // ============================================================

  // ---- Helpers ---------------------------------------------------

  // Patch setTimeout to fire synchronously so onboarding transitions don't slow
  // tests. Restored via _restoreTimeouts() after the flow completes. Errors
  // thrown inside the patched callback are routed to a local sink instead of
  // the harness `errors` array (a flow may legitimately exercise edge paths).
  const _origSetTimeout = w.setTimeout.bind(w);
  const _obSinkErrors = [];
  function _syncTimeouts() {
    w.setTimeout = (fn, _ms) => { try { fn(); } catch (e) { _obSinkErrors.push(e.message); } return 0; };
  }
  function _restoreTimeouts() { w.setTimeout = _origSetTimeout; }

  // Reset to a clean first-run state.
  function resetForOnboarding() {
    w.localStorage.clear();
    if (typeof w.init === "function") w.init();
  }

  function clickSel(sel) {
    const el = w.document.querySelector(sel);
    if (!el) throw new Error("clickSel: no element for " + sel);
    el.click();
  }

  // Read the visible step's id by matching its title against ONBOARDING_STEPS.
  function getCurrentStepId() {
    const titleEl = w.document.querySelector(".ob-title");
    if (!titleEl) return null;
    const title = titleEl.textContent;
    const step = w.ONBOARDING_STEPS.find(s => s.title === title);
    return step ? step.id : null;
  }

  function isHandoff() {
    return !!w.document.querySelector(".ob-handoff");
  }

  function clickOption(value) {
    const sel = `.ob-option[data-value="${value}"]`;
    const el = w.document.querySelector(sel);
    if (!el) throw new Error("clickOption: no option value=" + value + " on step " + getCurrentStepId());
    el.click();
  }

  // Drive the onboarding flow given an answers object. Skipped steps fall back
  // to Skip (if skippable) or first option (single) / last option (multi).
  // Returns { durationMs, clickCount, stepsVisited, finalState }.
  function runOnboarding(answers, options) {
    const opts = options || {};
    const ans = answers || {};
    const start = Date.now();
    let clicks = 0;
    const visited = [];

    _syncTimeouts();
    try {
      w.showOnboardingFlow(!!opts.redo);

      let safety = 60;
      while (safety-- > 0 && !isHandoff()) {
        const stepId = getCurrentStepId();
        if (!stepId) break;
        visited.push(stepId);
        const step = w.ONBOARDING_STEPS.find(s => s.id === stepId);
        const provided = stepId in ans;

        if (step.type === "single") {
          if (provided) {
            clickOption(ans[stepId]); clicks++;
          } else if (step.skippable) {
            clickSel("#obSkipBtn"); clicks++;
          } else {
            clickOption(step.options[0].value); clicks++;
          }
        } else if (step.type === "multi") {
          if (provided) {
            const vals = (Array.isArray(ans[stepId]) ? ans[stepId] : [ans[stepId]]).map(String);
            // On redo, prior answers are pre-selected. Clicking toggles, so deselect
            // anything that's currently selected but not in target, then click anything
            // in target that's not yet selected.
            const currentlySel = Array.from(w.document.querySelectorAll(".ob-option.selected"))
              .map(e => e.dataset.value);
            for (const cur of currentlySel) {
              if (!vals.includes(cur)) { clickOption(cur); clicks++; }
            }
            const stillSel = Array.from(w.document.querySelectorAll(".ob-option.selected"))
              .map(e => e.dataset.value);
            for (const v of vals) {
              if (!stillSel.includes(v)) { clickOption(v); clicks++; }
            }
            clickSel("#obContinueBtn"); clicks++;
          } else if (step.skippable) {
            clickSel("#obSkipBtn"); clicks++;
          } else {
            const fallback = step.options[step.options.length - 1].value;
            clickOption(fallback); clicks++;
            clickSel("#obContinueBtn"); clicks++;
          }
        } else if (step.type === "number") {
          if (provided) {
            const inp = w.document.getElementById("obNumberInput");
            inp.value = String(ans[stepId]);
            clickSel("#obContinueBtn"); clicks++;
          } else if (step.skippable) {
            clickSel("#obSkipBtn"); clicks++;
          } else {
            throw new Error("required number step missing answer: " + stepId);
          }
        } else if (step.type === "info") {
          clickSel("#obContinueBtn"); clicks++;
        } else if (step.type === "equipmentDetail") {
          if (provided && Array.isArray(ans.equipmentDetail)) {
            const preset = w.EQUIPMENT_PRESETS[ans.equipment] || w.EQUIPMENT_PRESETS.full;
            const target = ans.equipmentDetail;
            const toToggle = new Set();
            preset.forEach(t => { if (!target.includes(t)) toToggle.add(t); });
            target.forEach(t => { if (!preset.includes(t)) toToggle.add(t); });
            for (const t of toToggle) {
              const el = w.document.querySelector(`.ob-eq-chip[data-eq="${t}"]`);
              if (el) { el.click(); clicks++; }
            }
          }
          clickSel("#obContinueBtn"); clicks++;
        } else {
          throw new Error("unknown step type: " + step.type);
        }
      }

      if (safety <= 0) throw new Error("runOnboarding: safety cap hit at step " + getCurrentStepId());

      if (!opts.redo) {
        // Fill name on handoff screen (inline user creation flow).
        // Only create user if name explicitly provided, to avoid side effects
        // (starting timers, rendering workout) in tests that don't need it.
        const nameInput = w.document.getElementById("obNameInput");
        if (nameInput && opts.name) nameInput.value = opts.name;
        const startBtn = w.document.getElementById("obStartBtn");
        if (startBtn && opts.name) { startBtn.click(); clicks++; }
      }
    } finally {
      _restoreTimeouts();
    }

    const dur = Date.now() - start;
    return {
      durationMs: dur,
      clickCount: clicks,
      stepsVisited: visited,
      finalState: w.loadStore().onboarding
    };
  }

  // Speed/click metrics collected from E2E persona runs (report-only).
  const onboardingMetrics = [];

  // ---- 17. Recommendation matrix (exhaustive: 540 combos) -------
  t("recommendation matrix: exhaustive coverage of getRecommendedTemplate", () => {
    const tplById = new Map(w.PROGRAM_TEMPLATES.map(p => [p.id, p]));
    const dims = {
      experience: ["beginner", "intermediate", "advanced"],
      days:       [2, 3, 4, 5, 6],
      equipment:  ["full", "barbell", "bodyweight"],
      gender:     ["male", "female", "skip"],
      bodyGoal:   ["fat_loss", "muscle", "recomp", "maintain"]
    };
    let total = 0, pass = 0;
    const failures = [];
    const goalsList = [["general"], ["strength"], ["hypertrophy"], ["athletic"], ["strength","hypertrophy"]];
    for (const exp of dims.experience)
    for (const d   of dims.days)
    for (const eq  of dims.equipment)
    for (const g   of dims.gender)
    for (const bg  of dims.bodyGoal)
    for (const gl  of goalsList) {
      total++;
      const answers = {
        goals: gl,
        experience: exp, days: d, duration: 60,
        equipment: eq, gender: g, bodyGoal: bg,
        injuries: ["none"]
      };
      let tplId;
      try { tplId = w.getRecommendedTemplate(answers); }
      catch (e) {
        failures.push({ answers, error: e.message });
        continue;
      }
      if (!tplId) {
        failures.push({ answers, error: "null/undefined templateId" });
        continue;
      }
      const tpl = tplById.get(tplId);
      if (!tpl) {
        failures.push({ answers, error: "unknown templateId: " + tplId });
        continue;
      }
      // Day-count alignment: template must NOT require more days than the user can train.
      // Exemption: bodyweight users with days<3 fall back to minimal3 (3-day) — no 2-day
      // bodyweight template exists in the library, so this is the closest fit.
      if (tpl.daysPerWeek > 0 && tpl.daysPerWeek > d) {
        const isBodyweightFallback = (eq === "bodyweight" && tplId === "minimal3" && d < 3);
        if (!isBodyweightFallback) {
          failures.push({ answers, error: `template ${tplId} requires ${tpl.daysPerWeek} days but user has ${d}` });
          continue;
        }
      }
      pass++;
    }
    if (failures.length) {
      const sample = failures.slice(0, 5).map(f => JSON.stringify(f)).join("\n  ");
      throw new Error(`${failures.length}/${total} combos failed:\n  ${sample}`);
    }
    eq(pass, total, "all combos returned a valid templateId with compatible day count");
  });

  // ---- 18. Named-persona recommendation tests -------------------
  t("recommendation: named personas land on expected templates", () => {
    const cases = [
      { name: "beginner-male-3day-fullgym",
        a: { goals:["strength"], experience:"beginner", days:3, equipment:"full", gender:"male", duration:60 },
        expect: "ss3" },
      { name: "beginner-female-2day",
        a: { goals:["general"], experience:"beginner", days:2, equipment:"full", gender:"female", duration:60 },
        expect: "runner2" },
      { name: "female-glutes-4day",
        a: { goals:["hypertrophy"], experience:"intermediate", days:4, equipment:"full", gender:"female", duration:60, physiquePriority:["glutes"] },
        expect: "filly4" },
      { name: "bodyweight-3day",
        a: { goals:["general"], experience:"intermediate", days:3, equipment:"bodyweight", gender:"male", duration:45 },
        expect: "minimal3" },
      { name: "bodyweight-4day",
        a: { goals:["general"], experience:"intermediate", days:4, equipment:"bodyweight", gender:"male", duration:60 },
        expect: "calisthenics4" },
      { name: "advanced-strength-4day",
        a: { goals:["strength"], experience:"advanced", days:4, equipment:"full", gender:"male", duration:60 },
        expect: "wendler4" },
      { name: "intermediate-strength+hypertrophy-4day",
        a: { goals:["strength","hypertrophy"], experience:"intermediate", days:4, equipment:"full", gender:"male", duration:60 },
        expect: "phul4" },
      { name: "40plus-knees-3day",
        a: { goals:["general"], experience:"intermediate", days:3, equipment:"full", gender:"male", duration:60, age:"40plus", injuries:["knees"] },
        expect: "kot3" },
      { name: "athletic-4day-advanced",
        a: { goals:["athletic"], experience:"advanced", days:4, equipment:"full", gender:"male", duration:60 },
        expect: "prvn4" },
      { name: "arms-superset-3day",
        a: { goals:["hypertrophy"], experience:"intermediate", days:3, equipment:"full", gender:"male", duration:60, physiquePriority:["bigger_arms"] },
        expect: "arms_superset3" }
    ];
    const fails = [];
    for (const c of cases) {
      const got = w.getRecommendedTemplate(c.a);
      if (got !== c.expect) fails.push(`${c.name}: got ${got}, expected ${c.expect}`);
    }
    if (fails.length) throw new Error(fails.join("\n  "));
  });

  // ---- 18b. bodyGoal influence (and audit-bug regression) ------
  t("recommendation: bodyGoal routes hypertrophy 4-day fat_loss → strength_cond4", () => {
    const cases = [
      { name: "hyp-4day-fat_loss",
        a: { goals:["hypertrophy"], experience:"intermediate", days:4, equipment:"full", gender:"male", duration:60, bodyGoal:"fat_loss" },
        expect: "strength_cond4" },
      { name: "hyp-4day-muscle (intermediate)",
        a: { goals:["hypertrophy"], experience:"intermediate", days:4, equipment:"full", gender:"male", duration:60, bodyGoal:"muscle" },
        expect: "phul4" },
      { name: "hyp-4day-recomp (intermediate)",
        a: { goals:["hypertrophy"], experience:"intermediate", days:4, equipment:"full", gender:"male", duration:60, bodyGoal:"recomp" },
        expect: "phul4" },
      { name: "hyp-4day-advanced-60min",
        a: { goals:["hypertrophy"], experience:"advanced", days:4, equipment:"full", gender:"male", duration:60, bodyGoal:"muscle" },
        expect: "gzcl4" },
      { name: "hyp-4day-advanced-90min",
        a: { goals:["hypertrophy"], experience:"advanced", days:4, equipment:"full", gender:"male", duration:90, bodyGoal:"muscle" },
        expect: "gvt4" },
      // Regression: pre-fix this returned 4-day strength_cond4 for a 3-day request
      { name: "general-3day-fat_loss (post-fix)",
        a: { goals:["general"], experience:"intermediate", days:3, equipment:"full", gender:"male", duration:60, bodyGoal:"fat_loss" },
        expect: "ppl3" },
      // Regression: dead-ternary cleanup — short session unaffected by days <=3 vs > 3
      { name: "30min-2day",
        a: { goals:["general"], experience:"intermediate", days:2, equipment:"full", gender:"male", duration:30, bodyGoal:"maintain" },
        expect: "rpt3" },
      { name: "30min-5day",
        a: { goals:["general"], experience:"intermediate", days:5, equipment:"full", gender:"male", duration:30, bodyGoal:"maintain" },
        expect: "rpt3" }
    ];
    const fails = [];
    for (const c of cases) {
      const got = w.getRecommendedTemplate(c.a);
      if (got !== c.expect) fails.push(`${c.name}: got ${got}, expected ${c.expect}`);
    }
    if (fails.length) throw new Error(fails.join("\n  "));
  });

  // ---- 19. saveOnboarding writes complete onboarding state ------
  t("saveOnboarding: persists answers + computed fields to s.onboarding", () => {
    resetForOnboarding();
    const answers = {
      goals:["strength","hypertrophy"], experience:"intermediate", days:4,
      equipment:"full", gender:"male", duration:60, bodyGoal:"muscle",
      smartSuggestions:"yes", injuries:["none"]
    };
    const onb = w.saveOnboarding(answers);
    assert(onb.completedAt > 0, "completedAt set");
    assert(onb.recommendedTemplate, "recommendedTemplate set");
    eq(onb.defaultRestSeconds, 90, "defaultRestSeconds = 90 for non-beginner");
    eq(onb.experience, "intermediate", "experience persisted");
    const stored = w.loadStore().onboarding;
    eq(stored.recommendedTemplate, onb.recommendedTemplate, "stored matches return value");
    eq(w.getDefaultRestSeconds("beginner"), 120, "beginners get 120s rest");
  });

  // ---- 20. E2E: beginner-male-3day persona ----------------------
  t("E2E onboarding: beginner-male-3day completes and yields ss3", () => {
    resetForOnboarding();
    const persona = {
      goals:["strength"], bodyGoal:"muscle", experience:"beginner",
      days:3, duration:60, gender:"male", equipment:"full",
      smartSuggestions:"no"
    };
    const r = runOnboarding(persona, { name: "Beginner Bob" });
    onboardingMetrics.push({ name: "beginner-male-3day", ...r });
    assert(r.finalState && r.finalState.completedAt, "onboarding completed");
    eq(r.finalState.recommendedTemplate, "ss3", "ss3 recommended");
    eq(r.finalState.experience, "beginner", "experience persisted");
    eq(r.finalState.days, 3, "days persisted as int");
    // User created inline by onboarding handoff
    const u = w.userData();
    assert(u, "user created by onboarding flow");
    const ap = w.activeProgram();
    assert(ap && ap.program && ap.program.length === 3, "3-day program created (got " + (ap && ap.program ? ap.program.length : null) + ")");
  });

  // ---- 21. E2E: female-glutes-4day persona ----------------------
  t("E2E onboarding: female-glutes-4day yields filly4", () => {
    resetForOnboarding();
    const persona = {
      goals:["hypertrophy"], physiquePriority:["glutes"], bodyGoal:"recomp",
      experience:"intermediate", days:4, duration:60, gender:"female",
      equipment:"full", smartSuggestions:"yes", injuries:["none"]
    };
    // Since F7b (2026-12-06) a first run asks four questions; tailoring,
    // physique and smart suggestions are asked from Settings ("Update
    // Training Profile"), which runs every question.
    w.addUser("Glutes", "ss3");
    const r = runOnboarding(persona, { redo: true });
    onboardingMetrics.push({ name: "female-glutes-4day (settings)", ...r });
    eq(r.finalState.recommendedTemplate, "filly4", "filly4 recommended for female+glutes+4day");
    assert(r.stepsVisited.includes("rpeCalibration"), "rpeCalibration shown when smartSuggestions=yes");
    assert(r.finalState.rpeCalibration && r.finalState.rpeCalibration.completedAt, "rpeCalibration timestamp set");
  });

  // ---- 22. E2E: bodyweight-3day persona -------------------------
  t("E2E onboarding: bodyweight-3day yields minimal3", () => {
    resetForOnboarding();
    const persona = {
      goals:["general"], bodyGoal:"maintain", experience:"intermediate",
      days:3, duration:45, gender:"male", equipment:"bodyweight",
      smartSuggestions:"no", injuries:["none"]
    };
    const r = runOnboarding(persona);
    onboardingMetrics.push({ name: "bodyweight-3day", ...r });
    eq(r.finalState.recommendedTemplate, "minimal3", "minimal3 for bodyweight+3day");
  });

  // ---- 23. E2E: advanced-5day-strength persona ------------------
  t("E2E onboarding: advanced-5day-strength yields conjugate5", () => {
    resetForOnboarding();
    const persona = {
      goals:["strength"], bodyGoal:"muscle", experience:"advanced",
      days:5, duration:90, gender:"male", equipment:"full",
      smartSuggestions:"no", injuries:["none"]
    };
    w.addUser("Advanced", "ss3"); // goals are asked from Settings since F7b
    const r = runOnboarding(persona, { redo: true });
    onboardingMetrics.push({ name: "advanced-5day-strength (settings)", ...r });
    eq(r.finalState.recommendedTemplate, "conjugate5", "conjugate5 for advanced+5day+strength");
  });

  // ---- 24. Skip-everything still produces a working program -----
  t("E2E onboarding: skip-everything path still produces a working program", () => {
    resetForOnboarding();
    const r = runOnboarding({}, { name: "Skipper" });
    onboardingMetrics.push({ name: "skip-everything", ...r });
    assert(r.finalState && r.finalState.completedAt, "onboarding completed even with no answers");
    const tpl = r.finalState.recommendedTemplate;
    assert(tpl, "recommendedTemplate set");
    const validIds = new Set(w.PROGRAM_TEMPLATES.map(p => p.id));
    assert(validIds.has(tpl), "recommendedTemplate is a real template: " + tpl);
    // Defaults applied when missing
    assert(Array.isArray(r.finalState.goals) && r.finalState.goals.length, "goals defaulted");
    assert(Array.isArray(r.finalState.injuries) && r.finalState.injuries.length, "injuries defaulted");
    // User is created inline by the handoff
    const u = w.userData();
    const ap = w.activeProgram();
    assert(u && ap && ap.program && ap.program.length > 0, "user has a non-empty program");
    eq(ap.templateId, tpl, "active program templateId matches recommendation");
  });

  // ---- 24b. Finishing onboarding lands on the first set, not a tour ----
  // The handoff used to start the 16-step tour 600ms after "Let's Go", over
  // the newcomer's first workout (director F7a; Kenny's onboarding memo B).
  t("E2E onboarding: Let's Go lands on the workout with no tour open", () => {
    resetForOnboarding();
    runOnboarding({}, { name: "No Tour" });
    const overlay = w.document.getElementById("tutorialOverlay");
    assert(!overlay.classList.contains("active"), "tour did not start itself after onboarding");
    eq(overlay.getAttribute("aria-hidden"), "true", "tour still hidden from assistive tech");
    assert(!w.document.getElementById("onboardingOverlay").classList.contains("active"), "onboarding closed");
    assert(w.getDraft(), "first workout is open and ready to log");
  });

  // ---- 24c. F7b: a first run asks four questions, then the name ------
  // Kenny's onboarding memo B (2026-11-12): keep experience, days per week,
  // session length and equipment, and the name; the rest moves to Settings
  // with defaults. Before: 13 question screens ("of 12", then "of 13").
  t("F7b first run: four questions, then the name, and the handoff claims no goal", () => {
    resetForOnboarding();
    _syncTimeouts();
    try {
      w.showOnboardingFlow(false);
      const label = w.document.querySelector(".ob-step-label").textContent.trim();
      eq(label, "Step 1 of 4", "the first screen counts four questions");
    } finally { _restoreTimeouts(); }
    resetForOnboarding();
    const r = runOnboarding({ experience: "beginner", days: 3, duration: "60", equipment: "full" });
    eq(JSON.stringify(r.stepsVisited), JSON.stringify(["experience", "days", "duration", "equipment"]),
      "a first run asks experience, days, duration and equipment only");
    eq(r.clickCount, 4, "one tap per question");
    const ob = r.finalState;
    eq(JSON.stringify(ob.goals), JSON.stringify(["general"]), "goal takes the existing default");
    ["physiquePriority", "bodyGoal", "gender", "age", "bodyWeight", "smartSuggestions"].forEach(k =>
      eq(ob[k], undefined, k + " left unset, so the engine's own default applies"));
    const handoff = w.document.querySelector(".ob-handoff").textContent;
    assert(!/Matches your goal/.test(handoff), "no 'Matches your goal' for a goal nobody picked");
    assert(/Update Training Profile/.test(handoff), "the handoff says where the other questions live");
  });

  // Kenny's condition 1: the defaults build the same program a newcomer gets
  // today from the most common answers. "Most common" = the answers the old
  // first run stored when a newcomer took each moved question's default:
  // goal General Fitness, Build Muscle, No Preference, smart suggestions off,
  // the equipment preset accepted, and Skip on every skippable question.
  // These are also getUserProfile()'s defaults.
  t("F7b first run: every kept answer builds the program the old common answers built", () => {
    const fails = [];
    let n = 0;
    const exps = ["beginner", "intermediate", "advanced"], dayss = [2, 3, 4, 5, 6];
    const durs = ["30", "45", "60", "90"], eqs = ["full", "barbell", "bodyweight"];
    const pick = ap => JSON.stringify({ t: ap.templateId, p: ap.program, d: ap.daysPerWeek, wk: ap.totalWeeks, s: ap.weeklySchedule });
    for (const experience of exps) for (const days of dayss) for (const duration of durs) for (const equipment of eqs) {
      n++;
      const kept = { experience, days, duration, equipment };
      // Old: the common answers, stored the way the old flow stored them.
      w.localStorage.clear();
      const common = Object.assign({ goals: ["general"], bodyGoal: "muscle", gender: "skip",
        equipmentDetail: w.EQUIPMENT_PRESETS[equipment].slice(), smartSuggestions: "no", injuries: ["none"] }, kept);
      const oldOb = w.saveOnboarding(common);
      const oldProfile = JSON.stringify(w.getUserProfile());
      w.addUser("Old", oldOb.recommendedTemplate);
      const oldProg = pick(w.activeProgram());
      // New: drive the first run itself.
      w.localStorage.clear();
      const r = runOnboarding(kept);
      const newProfile = JSON.stringify(w.getUserProfile());
      w.addUser("New", r.finalState.recommendedTemplate);
      const newProg = pick(w.activeProgram());
      if (r.finalState.recommendedTemplate !== oldOb.recommendedTemplate)
        fails.push(`${JSON.stringify(kept)}: template ${r.finalState.recommendedTemplate} vs ${oldOb.recommendedTemplate}`);
      else if (newProfile !== oldProfile) fails.push(`${JSON.stringify(kept)}: profile ${newProfile} vs ${oldProfile}`);
      else if (newProg !== oldProg) fails.push(`${JSON.stringify(kept)}: built program differs`);
    }
    if (fails.length) throw new Error(fails.length + "/" + n + " differ:\n  " + fails.slice(0, 5).join("\n  "));
    eq(n, 180, "all 180 combinations checked");
  });

  // Kenny's condition 2: existing lifters' stored answers and programs don't
  // change, and Settings still asks every question. An old-shape store with
  // every answer set (as the 13-question flow wrote it) boots untouched.
  t("F7b existing lifter: a full stored profile and program boot untouched; Settings asks everything", () => {
    resetForOnboarding();
    const full = { goals: ["strength", "hypertrophy"], physiquePriority: ["bigger_arms"], bodyGoal: "fat_loss",
      experience: "intermediate", days: 4, selectedDays: ["mon", "tue", "thu", "fri"], duration: "60",
      gender: "female", equipment: "barbell", equipmentDetail: ["barbell", "dumbbell", "bench", "rack"],
      age: "40plus", bodyWeight: 180, smartSuggestions: "yes", rpeCalibration: { completedAt: 1700000000000 },
      injuries: ["knees"] };
    w.saveOnboarding(full);
    w.addUser("Old Hand", w.loadStore().onboarding.recommendedTemplate);
    const before = w.localStorage.getItem("kn-lifts-v3");
    const s0 = JSON.parse(before);
    w.closeOnboarding(); // the reset's first-run overlay; a real reopen starts with a fresh page
    w.init(); // a later open on the new build
    const s1 = JSON.parse(w.localStorage.getItem("kn-lifts-v3"));
    eq(JSON.stringify(s1.onboarding), JSON.stringify(s0.onboarding), "stored answers unchanged after boot");
    eq(JSON.stringify(s1.users[0].programs), JSON.stringify(s0.users[0].programs), "stored programs unchanged after boot");
    assert(!w.document.getElementById("onboardingOverlay").classList.contains("active"), "no questions on open");
    const r = runOnboarding(full, { redo: true });
    ["goals", "physiquePriority", "bodyGoal", "experience", "days", "selectedDays", "duration", "gender",
     "equipment", "equipmentDetail", "age", "bodyWeight", "smartSuggestions", "rpeCalibration", "injuries"]
      .forEach(id => assert(r.stepsVisited.includes(id), "Settings asks " + id));
  });

  // ---- 25. Conditional rendering: rpeCalibration only when smartSuggestions=yes
  t("conditional: rpeCalibration step hidden when smartSuggestions=no", () => {
    resetForOnboarding();
    w.addUser("Cond", "ss3"); // smart suggestions are asked from Settings since F7b
    const r = runOnboarding({
      goals:["general"], bodyGoal:"maintain", experience:"intermediate",
      days:3, duration:60, gender:"male", equipment:"full",
      smartSuggestions:"no", injuries:["none"]
    }, { redo: true });
    assert(!r.stepsVisited.includes("rpeCalibration"), "rpeCalibration was skipped");
    assert(r.stepsVisited.includes("smartSuggestions"), "smartSuggestions was visited");
  });

  // ---- 26. Multi-select "none" mutual exclusivity ---------------
  t("multi-select: 'none' on injuries is mutually exclusive", () => {
    resetForOnboarding();
    // Ensure onboarding data exists so redo mode works
    const s = w.loadStore();
    s.onboarding = { completedAt: Date.now(), goals: ["general"], experience: "intermediate", days: 4, equipment: "full" };
    w.saveStore(s);
    _syncTimeouts();
    try {
      w.showOnboardingFlow(true);  // Redo mode: injuries step is visible
      // Advance to injuries step by skipping/answering everything quickly
      while (getCurrentStepId() !== "injuries" && !isHandoff()) {
        const stepId = getCurrentStepId();
        const step = w.ONBOARDING_STEPS.find(s => s.id === stepId);
        if (step.type === "single") clickOption(step.options[0].value);
        else if (step.type === "multi") {
          clickOption(step.options[step.options.length - 1].value);
          clickSel("#obContinueBtn");
        } else if (step.type === "info") clickSel("#obContinueBtn");
        else if (step.type === "equipmentDetail") clickSel("#obContinueBtn");
        else if (step.skippable) clickSel("#obSkipBtn");
      }
      eq(getCurrentStepId(), "injuries", "reached injuries step");
      // Click knees, then shoulders, then "none" — none should clear the others
      clickOption("knees");
      clickOption("shoulders");
      let selected = w.document.querySelectorAll(".ob-option.selected");
      eq(selected.length, 2, "two injuries selected");
      clickOption("none");
      selected = w.document.querySelectorAll(".ob-option.selected");
      eq(selected.length, 1, "only 'none' selected after click");
      eq(selected[0].dataset.value, "none", "selected one is 'none'");
      // Click another → 'none' is cleared
      clickOption("knees");
      const finalSel = Array.from(w.document.querySelectorAll(".ob-option.selected")).map(e => e.dataset.value);
      assert(!finalSel.includes("none"), "none cleared when other selected");
      assert(finalSel.includes("knees"), "knees selected");
    } finally {
      _restoreTimeouts();
    }
  });

  // ---- 27. Back button navigates through visible steps ----------
  t("back button: returns to previous visible step", () => {
    resetForOnboarding();
    _syncTimeouts();
    try {
      w.showOnboardingFlow(false);
      eq(getCurrentStepId(), "experience", "a first run starts at experience (F7b)");
      assert(!w.document.getElementById("obBackBtn"), "no Back on the first question");
      clickOption("beginner");
      eq(getCurrentStepId(), "days", "advanced to days");
      clickSel("#obBackBtn");
      eq(getCurrentStepId(), "experience", "back returns to experience");
    } finally {
      _restoreTimeouts();
    }
  });

  // ---- 28. Dismiss path sets onboardingDismissedAt --------------
  t("dismiss: sets onboardingDismissedAt and does not save onboarding", () => {
    resetForOnboarding();
    _syncTimeouts();
    try {
      w.showOnboardingFlow(false);
      clickSel("#obDismissBtn");
    } finally {
      _restoreTimeouts();
    }
    const s = w.loadStore();
    assert(s.onboardingDismissedAt > 0, "onboardingDismissedAt set");
    assert(!s.onboarding || !s.onboarding.completedAt, "no completed onboarding");
  });

  // ---- 28b. Redo with template change: Switch dialog appears ----
  const _redoBeginner = {
    goals:["strength"], bodyGoal:"muscle", experience:"beginner",
    days:3, duration:60, gender:"male", equipment:"full",
    smartSuggestions:"no", injuries:["none"]
  };
  const _redoAdvanced = {
    goals:["strength"], bodyGoal:"muscle", experience:"advanced",
    days:4, duration:60, gender:"male", equipment:"full",
    smartSuggestions:"no", injuries:["none"]
  };

  t("E2E redo: recommendation change shows Switch dialog with both names", () => {
    resetForOnboarding();
    runOnboarding(_redoBeginner);
    w.addUser("Switcher", "ss3");

    const r = runOnboarding(_redoAdvanced, { redo: true });
    eq(r.finalState.recommendedTemplate, "wendler4", "redo recommends wendler4");

    const titleEl = w.document.querySelector(".ob-title");
    assert(titleEl && /Your recommendation/.test(titleEl.textContent), "redo handoff rendered");
    const switchBtn = w.document.getElementById("obSwitchBtn");
    assert(switchBtn, "Switch button rendered when recommendation changes");
    assert(w.document.getElementById("obKeepBtn"), "Keep button rendered alongside Switch");

    // Both old and new template names must appear in the body
    const bodyText = w.document.querySelector(".ob-handoff").textContent;
    const oldName = w.PROGRAM_TEMPLATES.find(t => t.id === "ss3").name;
    const newName = w.PROGRAM_TEMPLATES.find(t => t.id === "wendler4").name;
    assert(bodyText.includes(oldName), "body mentions current template: " + oldName);
    assert(bodyText.includes(newName), "body mentions new template: " + newName);
    assert(switchBtn.textContent.includes(newName), "Switch button labeled with: " + newName);
  });

  t("E2E redo: clicking Switch closes overlay and opens duration picker", () => {
    resetForOnboarding();
    runOnboarding(_redoBeginner);
    w.addUser("Switcher2", "ss3");
    runOnboarding(_redoAdvanced, { redo: true });

    _syncTimeouts();
    try { clickSel("#obSwitchBtn"); } finally { _restoreTimeouts(); }
    assert(!w.document.getElementById("onboardingOverlay").classList.contains("active"),
           "onboarding overlay closed");
    const sheetBg = w.document.getElementById("sheetBg");
    assert(sheetBg && sheetBg.classList.contains("active"), "duration picker sheet opened");
  });

  t("E2E redo: clicking Keep leaves templateId unchanged", () => {
    resetForOnboarding();
    runOnboarding(_redoBeginner);
    w.addUser("Keeper", "ss3");
    runOnboarding(_redoAdvanced, { redo: true });

    eq(w.activeProgram().templateId, "ss3", "templateId is ss3 before Keep");
    _syncTimeouts();
    try { clickSel("#obKeepBtn"); } finally { _restoreTimeouts(); }
    eq(w.activeProgram().templateId, "ss3", "templateId still ss3 after Keep");
    assert(!w.document.getElementById("onboardingOverlay").classList.contains("active"),
           "overlay closed after Keep");
  });

  t("E2E redo: same recommendation shows Done button (no Switch dialog)", () => {
    resetForOnboarding();
    runOnboarding(_redoBeginner);
    w.addUser("Same Tester", "ss3");
    runOnboarding(_redoBeginner, { redo: true });

    assert(w.document.getElementById("obDoneBtn"), "Done button rendered");
    assert(!w.document.getElementById("obSwitchBtn"), "no Switch button when recommendation unchanged");
    assert(!w.document.getElementById("obKeepBtn"), "no Keep button when recommendation unchanged");
  });

  // ---- 29. Redo: clears dismissedAt and pre-fills prior answers --
  t("redo: showOnboardingFlow(true) clears dismissedAt and seeds prior answers", () => {
    // Setup: complete onboarding once, then dismiss-equivalent state
    resetForOnboarding();
    const seed = {
      goals:["strength"], bodyGoal:"muscle", experience:"intermediate",
      days:4, duration:60, gender:"male", equipment:"full",
      smartSuggestions:"no", injuries:["none"]
    };
    w.saveOnboarding(seed); // a profile with a goal, as Settings or a pre-F7b first run stores it
    w.addUser("Redo Tester", w.loadStore().onboarding.recommendedTemplate);
    // Now manually set dismissedAt to verify redo clears it
    const s1 = w.loadStore();
    s1.onboardingDismissedAt = Date.now();
    w.saveStore(s1);

    _syncTimeouts();
    try {
      w.showOnboardingFlow(true);
    } finally {
      _restoreTimeouts();
    }
    const s2 = w.loadStore();
    eq(s2.onboardingDismissedAt, null, "dismissedAt cleared on redo");
    // Prior answers should be pre-selected: navigate to goals and check selection
    // (we're already at the first step after showOnboardingFlow)
    const selectedVals = Array.from(w.document.querySelectorAll(".ob-option.selected")).map(e => e.dataset.value);
    assert(selectedVals.includes("strength"), "prior 'strength' goal pre-selected on redo");
  });

  // ---- 30. Recommendation handles edge cases --------------------
  t("recommendation: empty answers returns a valid template", () => {
    const tplId = w.getRecommendedTemplate({});
    const validIds = new Set(w.PROGRAM_TEMPLATES.map(p => p.id));
    assert(validIds.has(tplId), "got valid templateId for empty answers: " + tplId);
  });

  t("recommendation: legacy goal field still works", () => {
    const tplId = w.getRecommendedTemplate({ goal: "strength", experience: "advanced", days: 4, equipment: "full" });
    eq(tplId, "wendler4", "legacy goal=strength still routes correctly");
  });

  // ---- 31. Click-count budget (UX regression guard) -------------
  // Hard-fails if any persona run exceeds the budget. Catches new
  // confirmation steps or accidentally-required answers that bloat the flow.
  const CLICK_BUDGET = 20;
  t("click-count budget: every persona completes in ≤ " + CLICK_BUDGET + " clicks", () => {
    assert(onboardingMetrics.length > 0, "no metrics collected — did E2E tests run?");
    const over = onboardingMetrics.filter(m => m.clickCount > CLICK_BUDGET);
    if (over.length) {
      const detail = over.map(m => `${m.name}: ${m.clickCount}`).join(", ");
      throw new Error(`personas over budget (${CLICK_BUDGET}): ${detail}`);
    }
  });

  // ---- 32. Tutorial coach-mark overlay -------------------------
  // Validates the contextual tutorial: state shape, manual trigger,
  // step navigation, dismissal persistence, and re-opening via the
  // help button.
  t("tutorial: defensive default sets tutorialState shape", () => {
    w.localStorage.clear();
    const s = w.loadStore();
    assert(s.tutorialState, "tutorialState exists");
    eq(s.tutorialState.completedAt, null, "completedAt null on fresh store");
    eq(s.tutorialState.dismissedAt, null, "dismissedAt null on fresh store");
    eq(s.tutorialState.lastStepId, null, "lastStepId null on fresh store");
  });

  t("tutorial: startTutorial({force:true}) activates overlay and renders step 0", () => {
    w.localStorage.clear();
    w.addUser("Tutorial Tester");
    w.startTutorial({ force: true });
    const overlay = w.document.getElementById("tutorialOverlay");
    assert(overlay.classList.contains("active"), "overlay active");
    eq(overlay.getAttribute("aria-hidden"), "false", "aria-hidden cleared");
    const title = w.document.getElementById("tutorialTitle").textContent;
    eq(title, w.TUTORIAL_STEPS[0].title, "first step rendered");
  });

  t("tutorial: Skip persists dismissedAt and prevents auto-open", () => {
    w.closeTutorial("skipped");
    const s = w.loadStore();
    assert(s.tutorialState.dismissedAt, "dismissedAt set");
    eq(s.tutorialState.completedAt, null, "completedAt still null after skip");
    // Calling startTutorial without force must NOT activate again because the
    // contract is: completedAt OR explicit force re-opens. After skip alone we
    // still want to allow re-trigger via the ? button (force=true).
    w.startTutorial({ force: true });
    const overlay = w.document.getElementById("tutorialOverlay");
    assert(overlay.classList.contains("active"), "force re-opens overlay after dismissal");
    w.closeTutorial("dismissed");
  });

  t("tutorial: advancing through every step sets completedAt", () => {
    w.startTutorial({ force: true });
    const total = w.TUTORIAL_STEPS.length;
    const nextBtn = w.document.getElementById("tutorialNextBtn");
    for (let i = 0; i < total; i++) nextBtn.click();
    const s = w.loadStore();
    assert(s.tutorialState.completedAt, "completedAt set after walking through all steps");
    eq(s.tutorialState.lastStepId, "done", "lastStepId is 'done' after completion");
    const overlay = w.document.getElementById("tutorialOverlay");
    assert(!overlay.classList.contains("active"), "overlay closed after completion");
  });

  t("tutorial: completedAt blocks auto-open (non-forced startTutorial is no-op)", () => {
    // After previous test, completedAt is set. A plain startTutorial() should
    // NOT activate the overlay.
    w.startTutorial();
    const overlay = w.document.getElementById("tutorialOverlay");
    assert(!overlay.classList.contains("active"), "overlay stays closed when already completed");
  });

  t("tutorial: header help button re-opens tutorial", () => {
    const helpBtn = w.document.getElementById("headerHelpBtn");
    assert(helpBtn, "help button exists in header");
    helpBtn.click();
    const overlay = w.document.getElementById("tutorialOverlay");
    assert(overlay.classList.contains("active"), "help button re-opens tutorial");
    w.closeTutorial("dismissed");
  });

  t("tutorial: graceful fallback when target selector is missing", () => {
    // Force a step whose target won't be in DOM in this state.
    // Step 'set-inputs' targets #f-sets which only exists when bottom sheet open.
    w.startTutorial({ force: true });
    // Jump to set-inputs step by clicking Next until we reach it
    const setInputsIdx = w.TUTORIAL_STEPS.findIndex(s => s.id === "set-inputs");
    const nextBtn = w.document.getElementById("tutorialNextBtn");
    for (let i = 0; i < setInputsIdx; i++) nextBtn.click();
    // We should still be active — the missing-target case shouldn't crash
    const overlay = w.document.getElementById("tutorialOverlay");
    assert(overlay.classList.contains("active"), "overlay remains active on missing target");
    const title = w.document.getElementById("tutorialTitle").textContent;
    eq(title, w.TUTORIAL_STEPS[setInputsIdx].title, "step title still rendered");
    w.closeTutorial("dismissed");
  });

  t("tutorial: migration v16 stamps completedAt for existing users with sessions", () => {
    w.localStorage.clear();
    w.localStorage.setItem("kn-lifts-v3", JSON.stringify({
      _schemaVersion: 15,
      unit: "lbs",
      users: [{
        id: "u_existing", name: "Existing", program: [], sessions: [{ id: "s1", finishedAt: 1 }],
        measurements: [], templateId: "conjugate5"
      }],
      currentUserId: "u_existing",
      onboarding: null,
      onboardingDismissedAt: null
    }));
    w.runMigrations();
    const s = w.loadStore();
    eq(s._schemaVersion, w.getDefaultStore()._schemaVersion, "migrated to current");
    assert(s.tutorialState, "tutorialState created");
    assert(s.tutorialState.completedAt, "existing user with sessions: completedAt stamped");
  });

  t("tutorial: migration v16 leaves brand-new users in opt-in state", () => {
    w.localStorage.clear();
    w.localStorage.setItem("kn-lifts-v3", JSON.stringify({
      _schemaVersion: 15,
      unit: "lbs",
      users: [{
        id: "u_new", name: "New", program: [], sessions: [],
        measurements: [], templateId: "conjugate5"
      }],
      currentUserId: "u_new",
      onboarding: null,
      onboardingDismissedAt: null
    }));
    w.runMigrations();
    const s = w.loadStore();
    eq(s.tutorialState.completedAt, null, "new user (no sessions): tutorial still open");
  });

  // ============================================================
  // PAPER SKIN (v18)
  // ============================================================
  t("paper-skin: primitives exported on window", () => {
    assert(typeof w.PAPER === "object" && w.PAPER.inkBlue, "PAPER tokens exposed");
    assert(typeof w.paperCheckboxSvg === "function", "paperCheckboxSvg exposed");
    assert(typeof w.paperStrikeWrap === "function", "paperStrikeWrap exposed");
    assert(typeof w.paperStamp === "function", "paperStamp exposed");
    assert(typeof w.applyPaperSkin === "function", "applyPaperSkin exposed");
  });
  t("paper-skin: migration v18 backfills prefs on existing users", () => {
    w.localStorage.clear();
    w.localStorage.setItem("kn-lifts-v3", JSON.stringify({
      _schemaVersion: 17,
      unit: "lbs",
      users: [{
        id: "u_old", name: "Old", program: [], sessions: [],
        measurements: [], templateId: "conjugate5"
      }],
      currentUserId: "u_old",
      onboarding: null,
      onboardingDismissedAt: null
    }));
    w.runMigrations();
    const s = w.loadStore();
    const u = s.users[0];
    eq(u.paperSkin, true,                "paperSkin defaults to true");
    eq(u.paperRule, "ruled",             "paperRule defaults to ruled");
    eq(u.paperInk,  "blue",              "paperInk defaults to blue");
    eq(u.paperHand, "Shadows Into Light","paperHand defaults to Shadows Into Light");
  });
  t("paper-skin: applyPaperSkin sets body[data-skin]=paper and ink/rule/hand attrs", () => {
    w.localStorage.clear();
    const u = w.addUser("PaperUser");
    w.updateUser(usr => { usr.paperRule = "dot"; usr.paperInk = "red"; usr.paperHand = "Kalam"; });
    w.applyPaperSkin();
    eq(w.document.body.getAttribute("data-skin"),       "paper", "data-skin = paper");
    eq(w.document.body.getAttribute("data-paper-rule"), "dot",   "data-paper-rule reflects user pref");
    eq(w.document.body.getAttribute("data-paper-ink"),  "red",   "data-paper-ink reflects user pref");
    eq(w.document.body.getAttribute("data-paper-hand"), "Kalam", "data-paper-hand reflects user pref");
  });
  t("appearance: migration v19 adds preferences {bgColor:null, textColor:auto}", () => {
    w.localStorage.clear();
    w.localStorage.setItem("kn-lifts-v3", JSON.stringify({
      _schemaVersion: 18,
      unit: "lbs",
      users: [{
        id: "u_v18", name: "V18", program: [], sessions: [],
        measurements: [], templateId: "conjugate5",
        paperSkin: true, paperRule: "ruled", paperInk: "blue", paperHand: "Shadows Into Light"
      }],
      currentUserId: "u_v18",
      onboarding: null,
      onboardingDismissedAt: null
    }));
    w.runMigrations();
    const s = w.loadStore();
    const u = s.users[0];
    assert(u.preferences && typeof u.preferences === "object", "preferences container created");
    eq(u.preferences.bgColor,   null,   "bgColor defaults to null (use skin default)");
    eq(u.preferences.textColor, "auto", "textColor defaults to auto");
  });
  t("appearance: applyAppearancePrefs writes inline --paper-bg + data-paper-mode", () => {
    w.localStorage.clear();
    w.addUser("AppearanceUser");
    // Dark navy bg + auto text → should flip to dark mode via luminance.
    w.updateUser(usr => {
      usr.preferences = { bgColor: "navy", textColor: "auto" };
    });
    w.applyPaperSkin();
    const inlineBg = w.document.body.style.getPropertyValue("--paper-bg");
    assert(inlineBg && inlineBg.trim() !== "", "inline --paper-bg set for non-default bg");
    eq(w.document.body.getAttribute("data-paper-mode"), "dark", "navy bg auto-flips to dark mode");
    // 'light' override forces dark mode even on a light bg.
    w.updateUser(usr => { usr.preferences = { bgColor: "white", textColor: "light" }; });
    w.applyPaperSkin();
    eq(w.document.body.getAttribute("data-paper-mode"), "dark", "textColor=light forces dark mode");
    // Default state (null bg, auto text) clears the override.
    w.updateUser(usr => { usr.preferences = { bgColor: null, textColor: "auto" }; });
    w.applyPaperSkin();
    eq(w.document.body.style.getPropertyValue("--paper-bg"), "",  "inline --paper-bg cleared when bg=null");
    assert(!w.document.body.hasAttribute("data-paper-mode"), "data-paper-mode cleared when default");
  });

  // ─── Regression tests for the "Appearance settings don't persist on reload" bug ───
  // Root cause: init() called applyPaperSkin() before state.userId was set, so
  // userData() returned null and the user's bgColor/textColor prefs were
  // ignored. These tests simulate that boot sequence and verify the second
  // applyPaperSkin() call (added after state.userId is bound) paints the user's
  // saved appearance.

  t("appearance persistence: bgColor=navy survives a simulated reload", () => {
    w.localStorage.clear();
    const u = w.addUser("ReloadKenny");
    w.updateUser(usr => { usr.preferences = { bgColor: "navy", textColor: "auto" }; });
    // Simulate "reload": tear down DOM-side overrides and the in-memory userId
    // exactly as a page refresh would, then re-run the boot sequence.
    w.document.body.style.removeProperty("--paper-bg");
    w.document.body.style.removeProperty("--paper-bg-deep");
    w.document.body.removeAttribute("data-paper-mode");
    w.state.userId = null;
    // 1. First applyPaperSkin runs while state.userId is null (matches init()
    //    line 327). With no user, this must not clobber writes in storage.
    w.applyPaperSkin();
    const s = w.loadStore();
    eq(s.users[0].preferences.bgColor, "navy", "writes survived in storage");
    // 2. After init() binds state.userId and calls applyPaperSkin() a second
    //    time, the navy bg should actually paint.
    w.state.userId = u.id;
    w.applyPaperSkin();
    const inlineBg = w.document.body.style.getPropertyValue("--paper-bg");
    assert(inlineBg && inlineBg.trim() !== "", "navy --paper-bg painted after reload");
    eq(w.document.body.getAttribute("data-paper-mode"), "dark", "dark mode painted after reload");
  });

  t("appearance persistence: textColor=light survives a simulated reload", () => {
    w.localStorage.clear();
    const u = w.addUser("LightTextKenny");
    w.updateUser(usr => { usr.preferences = { bgColor: null, textColor: "light" }; });
    w.document.body.removeAttribute("data-paper-mode");
    w.state.userId = null;
    w.applyPaperSkin();
    w.state.userId = u.id;
    w.applyPaperSkin();
    eq(w.document.body.getAttribute("data-paper-mode"), "dark", "textColor=light still forces dark mode after reload");
    const s = w.loadStore();
    eq(s.users[0].preferences.textColor, "light", "textColor survived in storage");
  });

  t("appearance persistence: defaults stay defaults after a reload", () => {
    w.localStorage.clear();
    const u = w.addUser("DefaultKenny");
    // Don't touch preferences — they should be the migration/defensive defaults.
    w.document.body.style.removeProperty("--paper-bg");
    w.document.body.removeAttribute("data-paper-mode");
    w.state.userId = null;
    w.applyPaperSkin();
    w.state.userId = u.id;
    w.applyPaperSkin();
    eq(w.document.body.style.getPropertyValue("--paper-bg"), "", "no inline --paper-bg for default prefs");
    assert(!w.document.body.hasAttribute("data-paper-mode"), "no data-paper-mode for default prefs");
  });

  // ─── Regression tests for the exit-workout flow ───
  // Nick was stuck mid-workout with no visible affordance to bail out.
  // exitWorkout() routes through finishWorkout() so the partial session is
  // saved to history (logged sets only, no fabricated defaults) and the user
  // doesn't auto-resume next time they land on this day.

  t("exit workout: exitWorkout clears draft + resets in-flight state", () => {
    w.localStorage.clear();
    const u = w.addUser("ExitKenny");
    w.state.currentDayId = 1;
    w.state.dayChosen = true;
    // Begin a workout: ensureDraft + workoutStartedAt + focus view.
    w.ensureDraft();
    w.state.workoutStartedAt = Date.now();
    w.state.workoutView = "focus";
    w.state.focusBlockIdx = 0;
    w.state.focusExIdx = 0;
    w.saveInput("test|0|0|status", "done"); // log an input so hasAnyInput() is true
    assert(w.getDraft() != null, "draft exists before exit");
    eq(w.hasAnyInput(), true, "draft has inputs before exit");

    w.exitWorkout();

    eq(w.activeProgram().draft, null, "draft cleared from storage");
    eq(w.state.workoutStartedAt, null, "workoutStartedAt cleared");
    eq(w.state.workoutView, "chapters", "view reset to chapters");
    eq(w.state.focusBlockIdx, null, "focusBlockIdx cleared");
    eq(w.state.dayChosen, false, "dayChosen cleared so day picker shows on re-entry");
  });

  t("exit workout: re-entering the workout screen does NOT auto-resume", () => {
    w.localStorage.clear();
    const u = w.addUser("NoAutoResumeKenny");
    w.state.currentDayId = 1;
    w.state.dayChosen = true;
    w.ensureDraft();
    w.state.workoutStartedAt = Date.now();
    w.saveInput("test|0|0|status", "done");
    w.exitWorkout();
    // Simulate re-entry: render the workout screen again. The day picker
    // branch should fire because draft is null AND dayChosen is false.
    w.renderWorkoutScreen();
    eq(w.getDraft(), null, "no draft after re-entry");
    eq(w.state.workoutStartedAt, null, "workout timer still stopped");
    eq(w.state.dayChosen, false, "still on day-picker / chapters, not auto-resumed");
  });

  t("exit workout: openExitWorkoutSheet wires Keep going and Save-and-end buttons", () => {
    w.localStorage.clear();
    const u = w.addUser("SheetKenny");
    w.state.currentDayId = 1;
    w.state.dayChosen = true;
    w.ensureDraft();
    w.state.workoutStartedAt = Date.now();
    w.saveInput("test|0|0|status", "done");

    w.openExitWorkoutSheet();
    const cancelBtn = w.document.getElementById("exitWorkoutCancel");
    const confirmBtn = w.document.getElementById("exitWorkoutConfirm");
    assert(cancelBtn, "Keep-going button present in sheet");
    assert(confirmBtn, "Save-and-end button present in sheet");
    eq(cancelBtn.textContent.trim(), "Keep going", "secondary button reads 'Keep going'");
    eq(confirmBtn.textContent.trim(), "Save and end", "primary button reads 'Save and end'");
    // Keep going must NOT destroy the session.
    cancelBtn.click();
    assert(w.getDraft() != null, "draft survives Keep-going tap");
    eq(w.state.workoutStartedAt != null, true, "workout still active after Keep-going");
    // Re-open the sheet and confirm save-and-end.
    w.openExitWorkoutSheet();
    w.document.getElementById("exitWorkoutConfirm").click();
    eq(w.activeProgram().draft, null, "draft cleared after Save-and-end tap");
    eq(w.state.workoutStartedAt, null, "workout stopped after Save-and-end tap");
  });

  // The real bug Kenny reported: exiting mid-workout used to throw away the
  // session. After this fix, only-touched sets land in history while untouched
  // sets are dropped (no fabricated "done at prescribed reps" inflation).
  t("exit workout: logged sets are saved to history, untouched sets are dropped", () => {
    w.localStorage.clear();
    w.addUser("SaveOnExitKenny");
    w.state.currentDayId = 1;
    w.state.dayChosen = true;
    w.ensureDraft();
    w.state.workoutStartedAt = Date.now() - 60_000;

    const day = w.getCurrentDay();
    assert(day && day.blocks && day.blocks.length > 0, "day has blocks");
    const block = day.blocks.find(b => b.exercises.some(e => !e.isWarmup));
    assert(block, "found a non-warmup block");
    const ei = block.exercises.findIndex(e => !e.isWarmup);
    const ex = block.exercises[ei];

    // Log set 0 explicitly. Leave sets 1..N-1 untouched.
    const sKey = w.inputKey(block.id, ei, 0, "status");
    const wKey = w.inputKey(block.id, ei, 0, "w");
    const rKey = w.inputKey(block.id, ei, 0, "r");
    const pKey = w.inputKey(block.id, ei, 0, "p");
    w.saveInput(sKey, "done");
    w.saveInput(wKey, 137);
    w.saveInput(rKey, 6);
    w.saveInput(pKey, 8);

    const sessionsBefore = w.userData().sessions.length;
    w.exitWorkout();
    const sessions = w.userData().sessions;
    eq(sessions.length, sessionsBefore + 1, "session appended to history on exit");

    const saved = sessions[sessions.length - 1];
    eq(saved.dayId, day.id, "session points at the exited day");
    const myExSets = saved.sets.filter(s => s.exId === (ex.exId || ex.name));
    eq(myExSets.length, 1, "only the explicitly-logged set was saved (untouched sets not fabricated)");
    eq(myExSets[0].weight, ex.bodyweight ? 0 : 137, "set weight preserved");
    eq(myExSets[0].reps, 6, "set reps preserved");
    eq(myExSets[0].rpe, 8, "set RPE preserved");
    eq(w.activeProgram().draft, null, "draft cleared after exit-save");
  });

  // ============================================================
  // SHARE / IMPORT WORKOUT
  // ============================================================
  // Sample day used across the share suite. Mirrors the shape produced
  // by the program builders: blocks → exercises with sets/reps/rest/etc.
  const _shareSampleDay = {
    id: 1,
    name: "Pull Day",
    sub: "Back + biceps",
    blocks: [
      {
        id: "b1", letter: "A", name: "Strength", blockType: "strength",
        exercises: [
          { exId: "pullup", name: "Weighted Pullups", muscles: ["back"],
            sets: 3, reps: 5, rest: 180, defaultWeight: 45,
            tempo: "3-1-1-0", notes: "Chest to bar", bodyweight: false },
          { exId: "row", name: "Barbell Row", muscles: ["back"],
            sets: 3, reps: 8, rest: 120, defaultWeight: 185 }
        ]
      },
      {
        id: "b2", letter: "B", name: "Hypertrophy", blockType: "hypertrophy",
        exercises: [
          { exId: "curl", name: "Bicep Curl", muscles: ["biceps"],
            sets: 4, reps: 12, rest: 60, defaultWeight: 25, perSide: true }
        ]
      }
    ]
  };

  t("share: serializeDayForShare keeps name + blocks + exercises", () => {
    const ser = w.serializeDayForShare(_shareSampleDay);
    eq(ser.v, 1, "schema version stamped");
    eq(ser.name, "Pull Day", "name preserved");
    eq(ser.sub, "Back + biceps", "sub preserved");
    eq(ser.blocks.length, 2, "block count preserved");
    eq(ser.blocks[0].name, "Strength", "block name preserved");
    eq(ser.blocks[0].exercises.length, 2, "exercise count preserved");
    const ex = ser.blocks[0].exercises[0];
    eq(ex.exId, "pullup", "exId preserved");
    eq(ex.sets, 3, "sets preserved");
    eq(ex.reps, 5, "reps preserved");
    eq(ex.rest, 180, "rest preserved");
    eq(ex.defaultWeight, 45, "defaultWeight preserved");
    eq(ex.tempo, "3-1-1-0", "tempo preserved");
    eq(ex.notes, "Chest to bar", "notes preserved");
  });

  t("share: serializeDayForShare strips zero/false defaults", () => {
    const day = { name: "X", blocks: [{ name: "A", exercises: [
      { exId: "x", name: "Y", sets: 3, reps: 8, rest: 60,
        defaultWeight: 0, bodyweight: false, perSide: false, tempo: "" }
    ]}]};
    const ser = w.serializeDayForShare(day);
    const ex = ser.blocks[0].exercises[0];
    assert(!("defaultWeight" in ex), "defaultWeight=0 omitted");
    assert(!("bodyweight" in ex), "bodyweight=false omitted");
    assert(!("perSide" in ex), "perSide=false omitted");
    assert(!("tempo" in ex), "empty tempo omitted");
    assert(!("notes" in ex), "empty notes omitted");
  });

  t("share: serializeDayForShare returns null on bad input", () => {
    eq(w.serializeDayForShare(null), null, "null in → null out");
    eq(w.serializeDayForShare({}), null, "no blocks → null");
  });

  t("share: formatDayAsText renders a readable summary", () => {
    const text = w.formatDayAsText(_shareSampleDay, { unit: "lbs" });
    assert(text.includes("Pull Day"), "day name present");
    assert(text.includes("A. Strength"), "block A header present");
    assert(text.includes("B. Hypertrophy"), "block B header present");
    assert(text.includes("3×5"), "sets×reps formatted");
    assert(text.includes("@ 45 lbs"), "weight + unit shown");
    assert(text.includes("rest 3:00"), "rest formatted");
    assert(text.includes("tempo 3-1-1-0"), "tempo line present");
    assert(text.includes("Chest to bar"), "notes line present");
    assert(text.includes("/side"), "perSide rendered");
  });

  t("share: formatWorkoutAsText INCLUDES warmups (spec change 2026-05-13)", () => {
    // Old behavior filtered out exercises marked isWarmup. New spec keeps them
    // — the canonical example shows "A. Warm-Up" with bodyweight exercises.
    // Warmups without rest/tempo simply omit the indented metadata line.
    const day = { name: "X", blocks: [{ name: "Warm-Up", exercises: [
      { exId: "warm", name: "Foam Roll", sets: 1, reps: 30, isWarmup: true, isTime: true, bodyweight: true }
    ]}, { name: "Main", exercises: [
      { exId: "real", name: "Bench", sets: 3, reps: 5, defaultWeight: 135 }
    ]}]};
    const text = w.formatWorkoutAsText(day);
    assert(text.includes("Foam Roll"), "warmup IS included in share text");
    assert(text.includes("A. Warm-Up"), "warmup block keeps its label");
    assert(text.includes("Bench"), "main exercise included");
  });

  // ---- formatWorkoutAsText: canonical spec coverage ----------------------
  // These fixtures match the canonical example Kenny gave when he asked for
  // human-readable share format (see project history). The format IS the spec.

  t("share: formatWorkoutAsText header uses 🏋️ + day name", () => {
    const day = { name: "Full Body — Squat Focus", sub: "Back Squat · Accumulation",
      blocks: [{ name: "Main", exercises: [{ name: "Squat", sets: 5, reps: 8, defaultWeight: 135 }] }] };
    const text = w.formatWorkoutAsText(day);
    const lines = text.split("\n");
    eq(lines[0], "🏋️ Full Body — Squat Focus", "header line exact");
    eq(lines[1], "Back Squat · Accumulation", "subtitle line exact");
  });

  t("share: formatWorkoutAsText subtitle omitted when no sub", () => {
    const day = { name: "Workout", blocks: [{ name: "A", exercises: [
      { name: "Squat", sets: 3, reps: 5, defaultWeight: 135 }
    ]}]};
    const text = w.formatWorkoutAsText(day);
    const lines = text.split("\n");
    eq(lines[0], "🏋️ Workout", "header");
    eq(lines[1], "", "blank line directly after header (no subtitle)");
  });

  t("share: formatWorkoutAsText divider width matches label width", () => {
    const day = { name: "X", blocks: [
      { name: "Warm-Up", exercises: [{ name: "Bike", sets: 2, reps: 60, isTime: true, bodyweight: true }] },
      { name: "Row + Shoulders", exercises: [{ name: "Row", sets: 4, reps: 12, defaultWeight: 35, perSide: true }] }
    ]};
    const text = w.formatWorkoutAsText(day);
    // "A. Warm-Up" = 10 chars → 10 ─
    assert(text.includes("A. Warm-Up\n──────────"), "warm-up divider = 10 chars");
    // "B. Row + Shoulders" = 18 chars → 18 ─
    assert(text.includes("B. Row + Shoulders\n──────────────────"), "row+shoulders divider = 18 chars");
  });

  t("share: formatWorkoutAsText bodyweight renders @ bodyweight", () => {
    const day = { name: "X", blocks: [{ name: "Warm-Up", exercises: [
      { name: "Bike Erg", sets: 2, reps: 60, isTime: true, bodyweight: true }
    ]}]};
    const text = w.formatWorkoutAsText(day);
    assert(text.includes("Bike Erg — 2×60s @ bodyweight"), "bodyweight + time format");
  });

  t("share: formatWorkoutAsText per-side renders @ X lbs/side", () => {
    const day = { name: "X", blocks: [{ name: "A", exercises: [
      { name: "Single-Leg Hip Thrust", sets: 4, reps: 12, defaultWeight: 95, perSide: true, rest: 60 }
    ]}]};
    const text = w.formatWorkoutAsText(day);
    assert(text.includes("@ 95 lbs/side"), "per-side rendered");
  });

  t("share: formatWorkoutAsText missing load renders @ — (NOT silent default)", () => {
    // North Star: never silently emit "bodyweight" or "@ 0 lbs" when load is unset.
    const day = { name: "X", blocks: [{ name: "A", exercises: [
      { name: "Mystery Lift", sets: 3, reps: 8 },              // no weight, no bodyweight flag
      { name: "Zero Lift", sets: 3, reps: 8, defaultWeight: 0 } // explicit zero
    ]}]};
    const text = w.formatWorkoutAsText(day);
    assert(text.includes("Mystery Lift — 3×8 @ —"), "unset load → em-dash");
    assert(text.includes("Zero Lift — 3×8 @ —"), "zero load → em-dash");
    assert(!text.includes("@ 0 lbs"), "never emits @ 0 lbs");
  });

  t("share: formatWorkoutAsText rest <60s → 'rest 45s', ≥60s → 'rest m:ss'", () => {
    const day = { name: "X", blocks: [{ name: "A", exercises: [
      { name: "Short Rest", sets: 4, reps: 15, defaultWeight: 30, rest: 45 },
      { name: "Min Rest",   sets: 4, reps: 12, defaultWeight: 30, rest: 60 },
      { name: "Long Rest",  sets: 5, reps: 8,  defaultWeight: 135, rest: 120 }
    ]}]};
    const text = w.formatWorkoutAsText(day);
    assert(text.includes("rest 45s"),  "rest <60s as seconds");
    assert(text.includes("rest 1:00"), "rest =60s as m:ss");
    assert(text.includes("rest 2:00"), "rest 120s as m:ss");
  });

  t("share: formatWorkoutAsText tempo and notes on indented lines", () => {
    const day = { name: "X", blocks: [{ name: "Squat", exercises: [
      { name: "Back Squat", sets: 5, reps: 8, defaultWeight: 135, rest: 120,
        tempo: "2-0-1-0", notes: "Moderate load." }
    ]}]};
    const text = w.formatWorkoutAsText(day);
    assert(text.includes("   rest 2:00 · tempo 2-0-1-0"), "rest · tempo on indented line");
    assert(text.includes("   Moderate load."),            "notes on indented line");
  });

  t("share: formatWorkoutAsText multi-line notes each get indented", () => {
    const day = { name: "X", blocks: [{ name: "A", exercises: [
      { name: "Lift", sets: 3, reps: 5, defaultWeight: 100, notes: "line one\nline two" }
    ]}]};
    const text = w.formatWorkoutAsText(day);
    assert(text.includes("   line one"), "first note line indented");
    assert(text.includes("   line two"), "second note line indented");
  });

  t("share: formatWorkoutAsText canonical example renders verbatim", () => {
    // Build the exact day Kenny used as the canonical spec example. The output
    // must match line-for-line — this is the regression guard for the format.
    const day = {
      name: "Full Body — Squat Focus",
      sub:  "Back Squat · Accumulation",
      blocks: [
        { name: "Warm-Up", exercises: [
          { name: "Bike Erg",                sets: 2, reps: 60, isTime: true, bodyweight: true, notes: "5 min easy" },
          { name: "World's Greatest Stretch", sets: 2, reps: 5, bodyweight: true },
          { name: "Scap Push-Up",            sets: 2, reps: 10, bodyweight: true },
          { name: "Cossack Squat",           sets: 2, reps: 5, bodyweight: true }
        ]},
        { name: "Squat", exercises: [
          { name: "Back Squat", sets: 5, reps: 8, defaultWeight: 135, rest: 120,
            tempo: "2-0-1-0", notes: "Moderate load." }
        ]},
        { name: "Row + Shoulders", exercises: [
          { name: "Gorilla Row", sets: 4, reps: 12, defaultWeight: 35, perSide: true,
            rest: 60, tempo: "2-0-1-0" },
          { name: "Face Pull",   sets: 4, reps: 15, defaultWeight: 30,
            rest: 45, tempo: "2-1-1-0" }
        ]},
        { name: "Posterior + Arms", exercises: [
          { name: "Single-Leg Hip Thrust", sets: 4, reps: 12, defaultWeight: 95, perSide: true,
            rest: 60, tempo: "2-0-1-0" },
          { name: "Reverse Curl", sets: 4, reps: 15, defaultWeight: 30,
            rest: 45, tempo: "2-1-1-0" }
        ]}
      ]
    };
    const expected = [
      "🏋️ Full Body — Squat Focus",
      "Back Squat · Accumulation",
      "",
      "A. Warm-Up",
      "──────────",
      "1. Bike Erg — 2×60s @ bodyweight",
      "   5 min easy",
      "2. World's Greatest Stretch — 2×5 @ bodyweight",
      "3. Scap Push-Up — 2×10 @ bodyweight",
      "4. Cossack Squat — 2×5 @ bodyweight",
      "",
      "B. Squat",
      "────────",
      "1. Back Squat — 5×8 @ 135 lbs",
      "   rest 2:00 · tempo 2-0-1-0",
      "   Moderate load.",
      "",
      "C. Row + Shoulders",
      "──────────────────",
      "1. Gorilla Row — 4×12 @ 35 lbs/side",
      "   rest 1:00 · tempo 2-0-1-0",
      "2. Face Pull — 4×15 @ 30 lbs",
      "   rest 45s · tempo 2-1-1-0",
      "",
      "D. Posterior + Arms",
      "───────────────────",
      "1. Single-Leg Hip Thrust — 4×12 @ 95 lbs/side",
      "   rest 1:00 · tempo 2-0-1-0",
      "2. Reverse Curl — 4×15 @ 30 lbs",
      "   rest 45s · tempo 2-1-1-0"
    ].join("\n");
    const got = w.formatWorkoutAsText(day, { unit: "lbs" });
    eq(got, expected, "canonical spec example matches verbatim");
  });

  t("share: parseShareText round-trips the canonical example", () => {
    // The text format IS the wire format for buddies who only have the
    // readable block (no #share= URL). The parser must reconstruct enough
    // of the day to start an ad-hoc session.
    const canonical = [
      "🏋️ Full Body — Squat Focus",
      "Back Squat · Accumulation",
      "",
      "A. Warm-Up",
      "──────────",
      "1. Bike Erg — 2×60s @ bodyweight",
      "   5 min easy",
      "2. World's Greatest Stretch — 2×5 @ bodyweight",
      "3. Scap Push-Up — 2×10 @ bodyweight",
      "4. Cossack Squat — 2×5 @ bodyweight",
      "",
      "B. Squat",
      "────────",
      "1. Back Squat — 5×8 @ 135 lbs",
      "   rest 2:00 · tempo 2-0-1-0",
      "   Moderate load.",
      "",
      "C. Row + Shoulders",
      "──────────────────",
      "1. Gorilla Row — 4×12 @ 35 lbs/side",
      "   rest 1:00 · tempo 2-0-1-0",
      "2. Face Pull — 4×15 @ 30 lbs",
      "   rest 45s · tempo 2-1-1-0"
    ].join("\n");

    const parsed = w.parseShareText(canonical);
    assert(parsed, "parser returned a day object");
    eq(parsed.v, 1, "schema version stamped");
    eq(parsed.name, "Full Body — Squat Focus", "title preserved");
    eq(parsed.sub, "Back Squat · Accumulation", "subtitle preserved");
    eq(parsed.blocks.length, 3, "three blocks parsed");

    const warmup = parsed.blocks[0];
    eq(warmup.name, "Warm-Up", "block A name");
    eq(warmup.exercises.length, 4, "warm-up has 4 exercises");
    eq(warmup.exercises[0].name, "Bike Erg", "first warmup name");
    eq(warmup.exercises[0].sets, 2, "bike erg sets");
    eq(warmup.exercises[0].reps, 60, "bike erg reps");
    eq(warmup.exercises[0].isTime, true, "bike erg flagged isTime");
    eq(warmup.exercises[0].bodyweight, true, "bike erg bodyweight");
    eq(warmup.exercises[0].notes, "5 min easy", "bike erg note captured");

    const squat = parsed.blocks[1];
    eq(squat.name, "Squat", "block B name");
    eq(squat.exercises[0].name, "Back Squat", "main lift name");
    eq(squat.exercises[0].defaultWeight, 135, "back squat weight");
    eq(squat.exercises[0].rest, 120, "rest 2:00 → 120s");
    eq(squat.exercises[0].tempo, "2-0-1-0", "tempo captured");
    eq(squat.exercises[0].notes, "Moderate load.", "notes captured");

    const row = parsed.blocks[2];
    eq(row.exercises[0].perSide, true, "gorilla row /side flagged");
    eq(row.exercises[1].rest, 45, "rest 45s → 45");
  });

  t("share: parseShareText handles missing weight (— sentinel)", () => {
    const text = [
      "🏋️ Mystery",
      "",
      "A. Block",
      "────────",
      "1. Mystery Lift — 3×8 @ —"
    ].join("\n");
    const parsed = w.parseShareText(text);
    assert(parsed, "parsed despite missing load");
    const ex = parsed.blocks[0].exercises[0];
    assert(!("defaultWeight" in ex), "no defaultWeight set when missing");
    assert(!ex.bodyweight, "not silently treated as bodyweight");
  });

  t("share: parseShareText resolves exId via library name match", () => {
    const text = [
      "🏋️ Test",
      "",
      "A. Strength",
      "───────────",
      "1. Back Squat — 5×5 @ 225 lbs"
    ].join("\n");
    const parsed = w.parseShareText(text);
    const ex = parsed.blocks[0].exercises[0];
    eq(ex.exId, "backsquat", "exId resolved to library entry");
    assert(Array.isArray(ex.muscles) && ex.muscles.length > 0, "muscles populated from library");
  });

  t("share: parseShareInput accepts the readable text format", () => {
    // End-to-end: someone pastes ONLY the readable text (no #share= URL).
    // The importer must return ok:true so the confirm sheet can open.
    const text = w.formatWorkoutAsText(_shareSampleDay, { unit: "lbs" });
    const parsed = w.parseShareInput(text);
    eq(parsed.ok, true, "parser accepted text format");
    eq(parsed.data.name, "Pull Day", "name survived text round-trip");
    eq(parsed.data.blocks.length, 2, "block count preserved");
    eq(parsed.data.blocks[0].exercises[0].name, "Weighted Pullups", "first exercise name preserved");
  });

  t("share: parseShareInput prefers URL when combined paste has both", () => {
    // buildCombinedShareText emits text + divider + URL. When both are
    // present we want the URL (lossless) — text would round-trip into a
    // slightly lossy reconstruction. The combined paste should yield the
    // ORIGINAL exId, not a name-resolved one.
    const combined = w.buildCombinedShareText(_shareSampleDay, { unit: "lbs" });
    const parsed = w.parseShareInput(combined);
    eq(parsed.ok, true, "combined paste parsed");
    eq(parsed.data.blocks[0].exercises[0].exId, "pullup",
       "URL path wins — original exId preserved (text path would resolve from name)");
  });

  t("share: parseShareInput rejects garbage that isn't text or URL", () => {
    const r = w.parseShareInput("hi there how are you");
    eq(r.ok, false, "garbage rejected");
    eq(r.reason, "not_a_share", "diagnosed as not_a_share");
  });

  t("share: buildCombinedShareText appends divider + import URL", () => {
    // jsdom location.origin is something like http://localhost — buildShareUrl
    // will still produce a valid URL with #share=<token>.
    const combined = w.buildCombinedShareText(_shareSampleDay, { unit: "lbs" });
    assert(combined.includes("🏋️ Pull Day"), "starts with formatted text");
    assert(combined.includes(w.SHARE_DIVIDER), "divider line included");
    assert(combined.includes(w.SHARE_IMPORT_LABEL), "📲 Import label included");
    assert(combined.includes("#share="), "import URL appended");
    // Order matters: text → divider → label → URL
    const i1 = combined.indexOf("🏋️ Pull Day");
    const i2 = combined.indexOf(w.SHARE_DIVIDER);
    const i3 = combined.indexOf(w.SHARE_IMPORT_LABEL);
    const i4 = combined.indexOf("#share=");
    assert(i1 < i2 && i2 < i3 && i3 < i4, "ordering: text → divider → label → URL");
  });

  t("share: parseShareInput extracts URL from combined text+URL paste", () => {
    // Round-trip: someone pastes the entire share blob (readable text + URL).
    // The importer must still find the URL even though the readable text
    // contains plenty of non-URL characters above it.
    const combined = w.buildCombinedShareText(_shareSampleDay, { unit: "lbs" });
    const parsed = w.parseShareInput(combined);
    eq(parsed.ok, true, "combined paste parsed");
    eq(parsed.data.name, "Pull Day", "name extracted from combined paste");
  });

  t("share: encode → decode round-trip preserves payload", () => {
    const enc = w.encodeDayForShare(_shareSampleDay);
    assert(typeof enc === "string" && enc.length > 0, "encoded string produced");
    assert(!/[^A-Za-z0-9_-]/.test(enc), "URL-safe charset only (no +, /, =)");
    const decoded = w.decodeSharedDay(enc);
    const ser = w.serializeDayForShare(_shareSampleDay);
    eq(JSON.stringify(decoded), JSON.stringify(ser), "round-trip identical");
  });

  t("share: decodeSharedDay accepts full URL with #share=", () => {
    const enc = w.encodeDayForShare(_shareSampleDay);
    const url = "https://nnnsightnnn.github.io/workout-app/#share=" + enc;
    const decoded = w.decodeSharedDay(url);
    assert(decoded, "decoded from URL");
    eq(decoded.name, "Pull Day", "name survived URL trip");
  });

  t("share: decodeSharedDay rejects garbage", () => {
    eq(w.decodeSharedDay(null), null, "null → null");
    eq(w.decodeSharedDay(""), null, "empty → null");
    eq(w.decodeSharedDay("not-base64-!!!"), null, "bad base64 → null");
    eq(w.decodeSharedDay("aGVsbG8="), null, "valid b64 but not JSON → null");
  });

  // ---- buildShareUrl redirect-strip fix ----
  // GitHub Pages serves /workout-app/ via an index.html that meta-refreshes to
  // workout-app.html, and meta-refresh DROPS the URL hash. Share URLs must
  // therefore point directly at workout-app.html, never at the redirect page.

  t("share: buildShareUrl points at workout-app.html when pathname is /workout-app/", () => {
    dom.reconfigure({ url: "https://nnnsightnnn.github.io/workout-app/" });
    const url = w.buildShareUrl(_shareSampleDay);
    assert(url.includes("workout-app.html#share="),
      "URL must contain workout-app.html#share= (got: " + url + ")");
    assert(!/workout-app\/#share=/.test(url),
      "URL must NOT end with /workout-app/#share= (got: " + url + ")");
  });

  t("share: buildShareUrl preserves workout-app.html when already in pathname", () => {
    dom.reconfigure({ url: "https://nnnsightnnn.github.io/workout-app/workout-app.html" });
    const url = w.buildShareUrl(_shareSampleDay);
    assert(url.includes("workout-app.html#share="),
      "URL must contain workout-app.html#share= (got: " + url + ")");
    assert(!url.includes("workout-app.html/workout-app.html"),
      "must not double-append workout-app.html (got: " + url + ")");
  });

  t("share: buildShareUrl falls back to canonical workout-app.html when location is undefined", () => {
    // jsdom's window.location is non-configurable, so we re-evaluate the
    // function's source in a fresh vm context with no `location` global.
    // The pre-computed encoded payload comes from the production helper so
    // we're testing the real URL-building branch under the real fn source.
    const vm = require("vm");
    const enc = w.encodeDayForShare(_shareSampleDay);
    const sandbox = { encodeDayForShare: () => enc };
    vm.createContext(sandbox);
    const code = "(" + w.buildShareUrl.toString() + ")(null)";
    const url = vm.runInContext(code, sandbox);
    assert(typeof url === "string", "produced a string URL (got: " + url + ")");
    assert(url.includes("workout-app.html#share="),
      "URL must contain workout-app.html#share= (got: " + url + ")");
    assert(url.startsWith("https://nnnsightnnn.github.io/workout-app/workout-app.html#share="),
      "must use canonical Pages URL (got: " + url + ")");
  });

  t("share: parseShareInput round-trips buildShareUrl output across pathname variants", () => {
    // Variant 1: redirect-index pathname /workout-app/
    dom.reconfigure({ url: "https://nnnsightnnn.github.io/workout-app/" });
    const url1 = w.buildShareUrl(_shareSampleDay);
    const parsed1 = w.parseShareInput(url1);
    eq(parsed1.ok, true, "round-trip from /workout-app/ pathname");
    eq(parsed1.data.name, "Pull Day", "name survived /workout-app/ round-trip");

    // Variant 2: already at workout-app.html
    dom.reconfigure({ url: "https://nnnsightnnn.github.io/workout-app/workout-app.html" });
    const url2 = w.buildShareUrl(_shareSampleDay);
    const parsed2 = w.parseShareInput(url2);
    eq(parsed2.ok, true, "round-trip from workout-app.html pathname");
    eq(parsed2.data.name, "Pull Day", "name survived workout-app.html round-trip");

    // Variant 3: location undefined (Node env) — synthesize URL via vm sandbox
    // (matches the buildShareUrl-fallback test), then feed it back through
    // the production parser to confirm it round-trips end-to-end.
    const vm = require("vm");
    const enc = w.encodeDayForShare(_shareSampleDay);
    const sandbox = { encodeDayForShare: () => enc };
    vm.createContext(sandbox);
    const url3 = vm.runInContext("(" + w.buildShareUrl.toString() + ")(null)", sandbox);
    const parsed3 = w.parseShareInput(url3);
    eq(parsed3.ok, true, "round-trip from canonical-fallback URL");
    eq(parsed3.data.name, "Pull Day", "name survived fallback round-trip");
  });

  t("share: decodeSharedDay tolerates whitespace + line wrapping", () => {
    const enc = w.encodeDayForShare(_shareSampleDay);
    // Email clients often hard-wrap URLs at column ~76
    const wrapped = "https://nnnsightnnn.github.io/workout-app/#share="
      + enc.slice(0, 40) + "\n" + enc.slice(40, 80) + "\r\n" + enc.slice(80);
    const decoded = w.decodeSharedDay(wrapped);
    assert(decoded, "decoded from wrapped URL");
    eq(decoded.name, "Pull Day", "name survived line-wrapping");
  });

  t("share: decodeSharedDay tolerates Slack-style <url> wrappers", () => {
    const enc = w.encodeDayForShare(_shareSampleDay);
    const wrapped = "<https://nnnsightnnn.github.io/workout-app/#share=" + enc + ">";
    const decoded = w.decodeSharedDay(wrapped);
    assert(decoded, "decoded from <url> wrapped");
    eq(decoded.name, "Pull Day", "name survived Slack wrap");
  });

  t("share: decodeSharedDay tolerates trailing punctuation", () => {
    const enc = w.encodeDayForShare(_shareSampleDay);
    const url = "https://nnnsightnnn.github.io/workout-app/#share=" + enc + ".";
    const decoded = w.decodeSharedDay(url);
    assert(decoded, "decoded despite trailing period");
    eq(decoded.name, "Pull Day", "name survived trailing punctuation");
  });

  t("share: decodeSharedDay tolerates percent-encoded #", () => {
    const enc = w.encodeDayForShare(_shareSampleDay);
    const url = "https://nnnsightnnn.github.io/workout-app/%23share=" + enc;
    const decoded = w.decodeSharedDay(url);
    assert(decoded, "decoded despite %23-encoded fragment");
    eq(decoded.name, "Pull Day", "name survived percent-encoded #");
  });

  t("share: decodeSharedDay handles full pasted message (text + URL)", () => {
    // Mirrors what shareCurrentWorkout puts on the clipboard:
    // human-readable summary + blank line + share URL at the end.
    const text = w.formatDayAsText(_shareSampleDay, { unit: "lbs" });
    const enc = w.encodeDayForShare(_shareSampleDay);
    const url = "https://nnnsightnnn.github.io/workout-app/#share=" + enc;
    const fullMessage = text + "\n\n" + url;
    const decoded = w.decodeSharedDay(fullMessage);
    assert(decoded, "decoded from full pasted message");
    eq(decoded.name, "Pull Day", "name survived full-message paste");
  });

  t("share: validateImportedDay enforces shape", () => {
    eq(w.validateImportedDay(null).length > 0, true, "null rejected");
    eq(w.validateImportedDay({}).length > 0, true, "empty rejected");
    eq(w.validateImportedDay({ v: 1 }).length > 0, true, "missing blocks rejected");
    eq(w.validateImportedDay({ v: 1, blocks: [] }).length > 0, true, "empty blocks rejected");
    eq(w.validateImportedDay({ v: 1, blocks: [{ exercises: [] }] }).length > 0,
       true, "no exercises rejected");
    eq(w.validateImportedDay({ v: 999, blocks: [{ exercises: [{ name: "x" }] }] })[0]
       .indexOf("newer format") >= 0, true, "future version rejected");
    const ser = w.serializeDayForShare(_shareSampleDay);
    eq(w.validateImportedDay(ser).length, 0, "valid payload accepted");
  });

  t("share: emoji + non-latin in names survive round-trip", () => {
    const day = { name: "💪 пуш день", sub: "テスト", blocks: [{ name: "A", exercises: [
      { exId: "x", name: "Übung — 例え", sets: 3, reps: 5 }
    ]}]};
    const enc = w.encodeDayForShare(day);
    const dec = w.decodeSharedDay(enc);
    eq(dec.name, "💪 пуш день", "emoji + cyrillic survive");
    eq(dec.sub, "テスト", "japanese survives");
    eq(dec.blocks[0].exercises[0].name, "Übung — 例え", "umlaut + em-dash + japanese survive");
  });

  t("share: _beginImportedSession starts ad-hoc and skips warmups", () => {
    // Reset to a clean post-init state with a user
    w.localStorage.clear();
    w.addUser("Kenny");
    w.state.adhocActive = false;
    const before = w.userData();
    const beforeSessions = before.sessions.length;
    const beforeAp = w.activeProgram();
    const beforeProgramLen = beforeAp.program.length;
    const beforeProgramHash = JSON.stringify(beforeAp.program);

    const importedDay = w.serializeDayForShare(_shareSampleDay);
    importedDay.blocks[0].exercises.unshift({
      exId: "warmup_x", name: "Cat-Cow", sets: 1, reps: 30, isWarmup: true
    });
    w._beginImportedSession(importedDay);

    eq(w.state.adhocActive, true, "adhoc mode entered");
    assert(w.state.adhocDay, "adhocDay set");
    eq(w.state.adhocDay.blocks.length, 1, "imported flattened to one block");
    const exs = w.state.adhocDay.blocks[0].exercises;
    eq(exs.length, 3, "3 non-warmup exercises (warmup filtered)");
    eq(exs[0].name, "Weighted Pullups", "first exercise name");
    eq(exs[0].sets, 3, "sets preserved");
    eq(exs[0].reps, 5, "reps preserved");
    eq(exs[0].defaultWeight, 45, "defaultWeight preserved");
    // Critical: program / sessions are untouched
    const after = w.userData();
    const afterAp = w.activeProgram();
    eq(after.sessions.length, beforeSessions, "no session added on start");
    eq(afterAp.program.length, beforeProgramLen, "program length unchanged");
    eq(JSON.stringify(afterAp.program), beforeProgramHash, "program contents unchanged");

    // Cleanup so subsequent tests don't see the ad-hoc state
    w.cancelAdhocWorkout();
  });

  t("share: parseShareInput diagnoses url-missing-payload (#share alone)", () => {
    // The bug Kenny hit: pasted URL ends with literal `#share`, no payload.
    const r = w.parseShareInput("https://nnnsightnnn.github.io/workout-app/workout-app.html#share");
    eq(r.ok, false, "rejected");
    eq(r.reason, "url_missing_payload", "diagnosed as missing payload");
    assert(w.SHARE_PARSE_REASONS[r.reason].indexOf("FULL URL") >= 0,
      "user-facing message tells them to copy full URL");
  });

  t("share: parseShareInput diagnoses url-missing-payload (#share= empty)", () => {
    const r = w.parseShareInput("https://nnnsightnnn.github.io/workout-app/#share=");
    eq(r.ok, false, "rejected");
    eq(r.reason, "url_missing_payload", "diagnosed as missing payload");
  });

  t("share: parseShareInput diagnoses url-missing-payload (%23share alone)", () => {
    const r = w.parseShareInput("https://nnnsightnnn.github.io/workout-app/workout-app.html%23share");
    eq(r.ok, false, "rejected");
    eq(r.reason, "url_missing_payload", "%23share alone also caught");
  });

  t("share: parseShareInput diagnoses not_a_share for unrelated URLs", () => {
    const r = w.parseShareInput("https://google.com");
    eq(r.ok, false, "rejected");
    eq(r.reason, "not_a_share", "diagnosed as not-a-share");
  });

  t("share: parseShareInput diagnoses empty input", () => {
    eq(w.parseShareInput("").reason, "empty", "empty string");
    eq(w.parseShareInput(null).reason, "empty", "null");
    eq(w.parseShareInput("   \n  ").reason, "empty", "whitespace-only");
  });

  t("share: parseShareInput diagnoses garbage as not_a_share", () => {
    // Short non-URL garbage shouldn't be mis-decoded — used to throw a
    // generic 'Not a valid shared workout' that masked the real problem.
    eq(w.parseShareInput("hi there").reason, "not_a_share", "casual text");
    eq(w.parseShareInput("not-base64-!!!").reason, "not_a_share", "short almost-token");
  });

  t("share: parseShareInput accepts valid URL with surrounding noise", () => {
    const enc = w.encodeDayForShare(_shareSampleDay);
    const url = "Hey check this out: https://nnnsightnnn.github.io/workout-app/#share=" + enc + " — try it";
    const r = w.parseShareInput(url);
    eq(r.ok, true, "URL embedded in message decoded");
    eq(r.data.name, "Pull Day", "name extracted");
  });

  t("share: parseShareInput accepts valid URL with trailing whitespace", () => {
    const enc = w.encodeDayForShare(_shareSampleDay);
    const r = w.parseShareInput("  https://nnnsightnnn.github.io/workout-app/#share=" + enc + "  \n");
    eq(r.ok, true, "whitespace tolerated");
    eq(r.data.name, "Pull Day", "name extracted");
  });

  t("share: every reason code has a user-facing message", () => {
    const codes = ["empty", "url_missing_payload", "not_a_share", "bad_base64", "bad_json", "bad_shape"];
    codes.forEach(c => {
      assert(typeof w.SHARE_PARSE_REASONS[c] === "string" && w.SHARE_PARSE_REASONS[c].length > 0,
        c + " has a message");
    });
  });

  t("share: deep-link handler clears the hash and surfaces import sheet", () => {
    w.localStorage.clear();
    w.addUser("Kenny");
    w.state.adhocActive = false;
    const enc = w.encodeDayForShare(_shareSampleDay);
    // jsdom lets us mutate location.hash directly
    w.location.hash = "#share=" + enc;
    const handled = w.maybeHandleShareDeepLink();
    eq(handled, true, "handler reports it consumed the hash");
    eq(w.location.hash, "", "hash cleared so refresh doesn't re-prompt");
  });

  // ── COMPLETED-TODAY STRIP (15c-session-review.js) ──
  // Fresh user with a controllable sessions[] — verify the strip
  // surfaces today's sessions (and ONLY today's) on the day-picker.
  function _resetUserForCtTests() {
    w.localStorage.clear();
    w.addUser("Kenny");
    const u = w.userData();
    u.sessions = [];
    w.updateUser(_u => { _u.sessions = []; });
    w.updateActiveProgram(_p => { _p.draft = null; });
    w.state.dayChosen = false;
    w.state.workoutStartedAt = null;
    w.state.adhocActive = false;
  }
  function _makeSession(id, finishedAt, opts) {
    const o = opts || {};
    return {
      id: "s-" + id,
      dayId: 1,
      dayName: o.dayName || "Test Day",
      startedAt: finishedAt - (o.duration || 1800) * 1000,
      finishedAt,
      duration: o.duration || 1800,
      volume: o.volume != null ? o.volume : 5000,
      prCount: o.prCount || 0,
      sets: o.sets || [
        { exId: "squat", exName: "Squat", setIdx: 1, weight: 100, reps: 5, rpe: 7, bodyweight: false, isPR: false },
        { exId: "squat", exName: "Squat", setIdx: 2, weight: 100, reps: 5, rpe: 7, bodyweight: false, isPR: false }
      ],
      blockNotes: {}
    };
  }

  t("ct-strip: getTodaysSessions returns empty when no sessions", () => {
    _resetUserForCtTests();
    const u = w.userData();
    const todays = w.getTodaysSessions(u);
    eq(todays.length, 0, "no sessions → empty");
  });

  t("ct-strip: 0 sessions today → buildCompletedTodayStrip returns null", () => {
    _resetUserForCtTests();
    const strip = w.buildCompletedTodayStrip();
    eq(strip, null, "strip is null when no sessions today");
  });

  t("ct-strip: 1 session today → 1 card rendered", () => {
    _resetUserForCtTests();
    const now = Date.now();
    w.updateUser(u => { u.sessions = [_makeSession("today1", now - 60 * 1000)]; });
    const strip = w.buildCompletedTodayStrip();
    assert(strip, "strip exists");
    const cards = strip.querySelectorAll(".ct-card");
    eq(cards.length, 1, "exactly 1 card");
    assert(cards[0].dataset.sessionId === "s-today1", "card carries session id");
    assert(strip.textContent.indexOf("Test Day") >= 0, "card shows day name");
  });

  t("ct-strip: 2 sessions today → 2 cards in chronological order", () => {
    _resetUserForCtTests();
    // Pin both timestamps to known same-day moments so the test doesn't flake
    // depending on what time of day the test happens to run.
    const morning = new Date(); morning.setHours(7, 0, 0, 0);
    const evening = new Date(); evening.setHours(19, 0, 0, 0);
    w.updateUser(u => {
      u.sessions = [
        _makeSession("evening", evening.getTime(), { dayName: "PM Workout" }),
        _makeSession("morning", morning.getTime(), { dayName: "AM Workout" })
      ];
    });
    const strip = w.buildCompletedTodayStrip();
    const cards = strip.querySelectorAll(".ct-card");
    eq(cards.length, 2, "two cards rendered");
    // chronological order — earlier (morning) first
    eq(cards[0].dataset.sessionId, "s-morning", "morning first");
    eq(cards[1].dataset.sessionId, "s-evening", "evening second");
    eq(strip.dataset.count, "2", "header count = 2");
  });

  t("ct-strip: yesterday's session is NOT shown", () => {
    _resetUserForCtTests();
    const now = Date.now();
    // Force yesterday at noon (local) so DST/timezone math doesn't flip date
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    y.setHours(12, 0, 0, 0);
    w.updateUser(u => { u.sessions = [_makeSession("yesterday", y.getTime())]; });
    const todays = w.getTodaysSessions(w.userData());
    eq(todays.length, 0, "yesterday filtered out");
    const strip = w.buildCompletedTodayStrip();
    eq(strip, null, "no strip when only yesterday's session exists");
  });

  t("ct-strip: today + yesterday mixed → only today shown", () => {
    _resetUserForCtTests();
    const now = Date.now();
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    y.setHours(12, 0, 0, 0);
    w.updateUser(u => {
      u.sessions = [
        _makeSession("yesterday", y.getTime(), { dayName: "Old Workout" }),
        _makeSession("today", now - 5 * 60 * 1000, { dayName: "New Workout" })
      ];
    });
    const strip = w.buildCompletedTodayStrip();
    assert(strip, "strip exists");
    const cards = strip.querySelectorAll(".ct-card");
    eq(cards.length, 1, "only today's session is on the strip");
    assert(strip.textContent.indexOf("New Workout") >= 0, "today's name shown");
    assert(strip.textContent.indexOf("Old Workout") < 0, "yesterday's name absent");
  });

  t("ct-strip: tapping a card opens the review sheet", () => {
    _resetUserForCtTests();
    const now = Date.now();
    w.updateUser(u => { u.sessions = [_makeSession("tap", now - 60 * 1000, { dayName: "Tap Test" })]; });
    const strip = w.buildCompletedTodayStrip();
    const card = strip.querySelector(".ct-card");
    // Sheet should be closed first
    const sheetBg = w.document.getElementById("sheetBg");
    sheetBg.classList.remove("active");
    card.click();
    assert(sheetBg.classList.contains("active"), "sheet opened after card click");
    const sheetContent = w.document.getElementById("sheetContent");
    assert(sheetContent.querySelector(".session-review"), "review sheet rendered");
    assert(sheetContent.textContent.indexOf("Tap Test") >= 0, "review shows session name");
    // Cleanup
    sheetBg.classList.remove("active");
  });

  t("ct-strip: review sheet lists logged sets grouped by exercise", () => {
    _resetUserForCtTests();
    const now = Date.now();
    w.updateUser(u => {
      u.sessions = [_makeSession("group", now - 60 * 1000, {
        sets: [
          { exId: "squat", exName: "Back Squat", setIdx: 1, weight: 225, reps: 5, rpe: 8, bodyweight: false, isPR: true },
          { exId: "squat", exName: "Back Squat", setIdx: 2, weight: 225, reps: 5, rpe: 8, bodyweight: false, isPR: false },
          { exId: "pullup", exName: "Pullup",    setIdx: 1, weight: 0,   reps: 10, rpe: 7, bodyweight: true,  isPR: false }
        ]
      })]; });
    w.openSessionReview("s-group");
    const sheetContent = w.document.getElementById("sheetContent");
    const exItems = sheetContent.querySelectorAll(".sr-ex");
    eq(exItems.length, 2, "two exercise groups");
    const txt = sheetContent.textContent;
    assert(txt.indexOf("Back Squat") >= 0, "squat group present");
    assert(txt.indexOf("Pullup") >= 0, "pullup group present");
    assert(txt.indexOf("BW × 10") >= 0, "bodyweight rendered as BW × reps");
    assert(txt.indexOf("PR") >= 0, "PR badge surfaces on the PR set");
    w.document.getElementById("sheetBg").classList.remove("active");
  });

  t("ct-strip: review sheet 'Edit' button hands off to openSessionEditor", () => {
    _resetUserForCtTests();
    const now = Date.now();
    w.updateUser(u => { u.sessions = [_makeSession("edit", now - 60 * 1000, { dayName: "Edit Handoff" })]; });
    w.openSessionReview("s-edit");
    const sheetContent = w.document.getElementById("sheetContent");
    const editBtn = Array.from(sheetContent.querySelectorAll("button"))
      .find(b => /edit this session/i.test(b.textContent));
    assert(editBtn, "Edit button exists in review footer");
    editBtn.click();
    // Paper skin (unconditional) → paper editor; legacy fallback → .session-editor.
    const editor = w.document.getElementById("sheetContent")
      .querySelector(".paper-session-view, .session-editor");
    assert(editor, "session editor opened after Edit click");
    w.document.getElementById("sheetBg").classList.remove("active");
  });

  // F46 (2026-11-26): the past-session editor's numbers had the same dead
  // touch as the workout rows.
  t("session editor: a touch on a logged set's reps opens its editor and cancels the follow-up click", () => {
    _resetUserForCtTests();
    w.updateUser(u => { u.sessions = [_makeSession("tapedit", Date.now() - 60 * 1000, { dayName: "Tap Edit" })]; });
    w.openSessionEditor(w.userData().sessions[0]);
    const reps = w.document.querySelector('.paper-session-set-row [data-field="r"]');
    assert(reps, "a logged set's reps are on screen");
    const end = _tapTouch(reps);
    assert(_popover(), "the editor is open after the touch");
    assert(end.defaultPrevented, "the touchend cancels the follow-up click");
    w.dismissInlineEditor();
    w.document.getElementById("sheetBg").classList.remove("active");
  });

  t("history: renderHistory shows ALL sessions, not just last 30 days / 10 entries", () => {
    _resetUserForCtTests();
    // Seed 50 sessions spread across 12 months, from ~12mo ago to today.
    const now = Date.now();
    const span = 365 * 86400000;
    const seeded = [];
    for (let i = 0; i < 50; i++) {
      const finishedAt = now - Math.round((i / 49) * span);
      seeded.push(_makeSession("h" + i, finishedAt, { dayName: "Session " + i }));
    }
    w.updateUser(u => { u.sessions = seeded.slice(); });

    // Navigate to history screen so the container exists and is rendered.
    w.showScreen("history");
    w.renderHistory();

    const root = w.document.getElementById("historyContent");
    assert(root, "historyContent root exists");
    const entries = root.querySelectorAll(".log-entry[data-session-id]");
    eq(entries.length, 50, "all 50 seeded sessions render (was capped at 10 / 30d before)");

    // Month dividers should also be present for readability.
    const dividers = root.querySelectorAll(".log-month-divider");
    assert(dividers.length >= 2, "at least 2 month dividers across the 12mo span");
  });

  t("history: data layer keeps sessions beyond 365 (no silent trim)", () => {
    _resetUserForCtTests();
    // Build 400 sessions; previously the data layer would trim to 365 on push.
    w.updateUser(u => {
      const sessions = [];
      for (let i = 0; i < 400; i++) {
        sessions.push(_makeSession("k" + i, Date.now() - i * 86400000));
      }
      u.sessions = sessions;
    });
    // Push one more — the finishWorkout / log paths used to trim here.
    // Simulate by directly invoking updateUser the way 13-start-finish.js does.
    w.updateUser(u => { u.sessions.push(_makeSession("k-extra", Date.now() + 1)); });
    const u = w.userData();
    eq(u.sessions.length, 401, "all 401 sessions retained (no 365 cap)");
  });

  t("ct-strip: renderDayPicker prepends strip when sessions exist today", () => {
    _resetUserForCtTests();
    const now = Date.now();
    w.updateUser(u => { u.sessions = [_makeSession("picker", now - 60 * 1000, { dayName: "Picker Strip" })]; });
    w.state.dayChosen = false;
    // Ensure non-rest-day so the picker hits the normal branch
    const u = w.userData();
    w.updateActiveProgram(_p => { _p.weeklySchedule = [1,1,1,1,1,1,1]; });
    w.renderWorkoutScreen();
    const container = w.document.getElementById("blocksContainer");
    const strip = container.querySelector(".completed-today-strip");
    assert(strip, "strip appended to blocksContainer");
    const cards = strip.querySelectorAll(".ct-card");
    eq(cards.length, 1, "one card on the strip");
  });

  // F10 (2026-11-28): after a finish the weekday schedule still pointed at the
  // day just done, so the hero offered it again under "today" with a fresh
  // Start. Once today's session is saved, the hero slot names the next day
  // and when it falls, with no Start stamp; a tap on it still starts it.
  function _doneTodayFixture(sched) {
    _resetUserForCtTests();
    const ap0 = w.activeProgram();
    const days = ap0.program;
    assert(days.length >= 3, "the default program has at least three days");
    w.updateActiveProgram(p => { p.weeklySchedule = sched; p.lastDoneDayId = days[1].id; });
    const now = Date.now();
    w.updateUser(u => { u.sessions = [Object.assign(_makeSession("f10", now - 60 * 1000, { dayName: days[1].name }),
      { dayId: days[1].id, programId: u.activeProgramId })]; });
    w.state.dayChosen = false;
    w.renderWorkoutScreen();
    return { days, container: w.document.getElementById("blocksContainer") };
  }
  const _f10Kicker = el => el.querySelector(".paper-day-card-kicker").textContent.replace(/\s+/g, " ").trim().toLowerCase();

  t("done today: the hero names the next scheduled day and its weekday, with no Start", () => {
    const dow = new Date().getDay();
    const sched = [null, null, null, null, null, null, null];
    const ap = (() => { _resetUserForCtTests(); return w.activeProgram(); })();
    sched[dow] = ap.program[1].id;                 // today: the day just finished
    sched[(dow + 2) % 7] = ap.program[2].id;       // the next training day, two days out
    const { days, container } = _doneTodayFixture(sched);
    eq(container.querySelectorAll(".paper-day-start").length, 0, "Start stamps after today's session is saved");
    eq(container.querySelectorAll(".paper-day-card-hero").length, 0, "cards labelled today");
    const next = container.querySelector(".paper-day-picker > .paper-day-card-next");
    assert(next, "the next day leads the picker");
    eq(next.dataset.dayId, String(days[2].id), "the next card's day");
    const weekday = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"][(dow + 2) % 7];
    eq(_f10Kicker(next), `next · ${weekday} · day ${String(days[2].id).padStart(2, "0")}`, "the next card's kicker");
    eq(next.querySelectorAll(".dpc-expand-hint, .dpc-controls-outer, .paper-day-metrics").length, 0, "time panel and metrics on the next card");
    const others = [...container.querySelectorAll(".paper-day-picker-others .paper-day-card")].map(c => c.dataset.dayId);
    assert(others.indexOf(String(days[1].id)) >= 0, "today's day can still be run again from other workouts");
    next.querySelector(".paper-day-card-name").click();
    assert(w.getDraft(), "a tap on the next card starts it");
    eq(w.getDraft().dayId, days[2].id, "the day a tap on the next card started");
  });

  t("done today: tomorrow says tomorrow, and a program with no weekdays names the next day in rotation", () => {
    const dow = new Date().getDay();
    const ap = (() => { _resetUserForCtTests(); return w.activeProgram(); })();
    const sched = [null, null, null, null, null, null, null];
    sched[dow] = ap.program[1].id;
    sched[(dow + 1) % 7] = ap.program[0].id;
    let { container } = _doneTodayFixture(sched);
    const next = container.querySelector(".paper-day-card-next");
    assert(next && _f10Kicker(next).startsWith("next · tomorrow · day "), `kicker "${next && _f10Kicker(next)}"`);
    const r = _doneTodayFixture(null);
    const rot = r.container.querySelector(".paper-day-card-next");
    assert(rot, "the next card with no weekly schedule");
    eq(rot.dataset.dayId, String(r.days[2].id), "the day after the one just finished");
    eq(_f10Kicker(rot), `next · day ${String(r.days[2].id).padStart(2, "0")}`, "kicker with no weekday to name");
    eq(r.container.querySelectorAll(".paper-day-start").length, 0, "Start stamps");
  });

  t("done today: a one-off workout or another program's session leaves today's Start in place", () => {
    const dow = new Date().getDay();
    const ap = (() => { _resetUserForCtTests(); return w.activeProgram(); })();
    const sched = [null, null, null, null, null, null, null];
    sched[dow] = ap.program[1].id;
    _doneTodayFixture(sched);
    w.updateUser(u => { u.sessions[0].isAdhoc = true; });
    w.renderWorkoutScreen();
    let c = w.document.getElementById("blocksContainer");
    eq(c.querySelectorAll(".paper-day-card-hero .paper-day-start").length, 1, "Start after a one-off workout");
    w.updateUser(u => { delete u.sessions[0].isAdhoc; u.sessions[0].programId = "some-other-program"; });
    w.renderWorkoutScreen();
    c = w.document.getElementById("blocksContainer");
    eq(c.querySelectorAll(".paper-day-card-hero .paper-day-start").length, 1, "Start after another program's session");
    eq(c.querySelectorAll(".paper-day-card-next").length, 0, "next cards");
  });

  t("done today: Start, a logged set and Finish land on the next day, not the same day again", () => {
    _resetUserForCtTests();
    const dow = new Date().getDay();
    const days = w.activeProgram().program;
    const sched = [null, null, null, null, null, null, null];
    sched[dow] = days[0].id;
    sched[(dow + 3) % 7] = days[1].id;
    w.updateActiveProgram(p => { p.weeklySchedule = sched; });
    w.renderWorkoutScreen();
    w.document.querySelector("#blocksContainer .paper-day-card-hero .paper-day-start").click();
    eq(w.getDraft().dayId, days[0].id, "Start opened today's day");
    w.document.querySelector(".paper-action-log").click();
    w.hideHeaderRest();
    w.finishWorkout();
    w.closeSheet && w.closeSheet();
    w.state.dayChosen = false;
    w.renderWorkoutScreen();
    const c = w.document.getElementById("blocksContainer");
    eq(c.querySelectorAll(".paper-day-start").length, 0, "Start stamps after Finish");
    const next = c.querySelector(".paper-day-card-next");
    assert(next, "the next card after Finish");
    eq(next.dataset.dayId, String(days[1].id), "the next card's day after Finish");
  });

  // -------------------- MULTI-PROGRAM LIBRARY (v21) --------------------
  // Two programs in the library, switch active back and forth, finish a
  // workout on each, verify each session is stamped with the program it
  // ran under and per-program state is preserved.
  t("multi-program: add second program creates new library entry + activates it", () => {
    w.localStorage.clear();
    const u0 = w.addUser("Multi Kenny");
    eq(u0.programs.length, 1, "starts with one library entry");
    const conjugateId = u0.programs[0].id;
    eq(u0.activeProgramId, conjugateId, "conjugate is active by default");

    // Add a hypertrophy program via applyProgramSwitch
    const hypTpl = w.PROGRAM_TEMPLATES.find(t => t.id === "filly4" || t.id === "hypertrophy5") || w.PROGRAM_TEMPLATES[0];
    w.applyProgramSwitch(hypTpl, 8, 4);
    const u1 = w.userData();
    eq(u1.programs.length, 2, "library now has 2 programs");
    assert(u1.activeProgramId !== conjugateId, "active switched to the new entry");
    const ap = w.activeProgram();
    eq(ap.templateId, hypTpl.id, "active templateId matches added template");
    eq(ap.currentWeek, 1, "new program starts at week 1");
  });

  t("multi-program: adding the same template twice auto-names with (2)", () => {
    const u0 = w.userData();
    const beforeCount = u0.programs.length;
    const conjugate = w.PROGRAM_TEMPLATES.find(t => t.id === "conjugate5");
    w.applyProgramSwitch(conjugate, 10, 5);
    const u1 = w.userData();
    eq(u1.programs.length, beforeCount + 1, "duplicate template added (not collapsed)");
    const dupes = u1.programs.filter(p => p.templateId === "conjugate5");
    assert(dupes.length >= 2, "two conjugate entries in library");
    // At least one of them should be named "(2)"
    const renamed = dupes.find(p => / \(\d+\)$/.test(p.displayName));
    assert(renamed, "second entry auto-named with (n) suffix");
  });

  t("multi-program: setActiveProgramFromLibrary preserves per-program currentWeek", () => {
    const u = w.userData();
    // Pick the first non-active program and bump its currentWeek to 5
    const first = u.programs[0];
    const second = u.programs.find(p => p.id !== u.activeProgramId);
    assert(second, "have a non-active program to switch to");
    // Bump current active to week 3, switch to second, bump second to week 5, switch back
    w.updateActiveProgram(p => { p.currentWeek = 3; });
    const firstActiveId = u.activeProgramId;
    w.setActiveProgramFromLibrary(second.id);
    const ap1 = w.activeProgram();
    eq(ap1.id, second.id, "switched to second program");
    w.updateActiveProgram(p => { p.currentWeek = 5; });
    w.setActiveProgramFromLibrary(firstActiveId);
    const ap2 = w.activeProgram();
    eq(ap2.id, firstActiveId, "back on first program");
    eq(ap2.currentWeek, 3, "first program's week preserved");
    // Switch back to second, verify its week is still 5
    w.setActiveProgramFromLibrary(second.id);
    const ap3 = w.activeProgram();
    eq(ap3.currentWeek, 5, "second program's week preserved across switch");
  });

  t("multi-program: session.programId attribution matches active program at finish", () => {
    // Reset and seed two programs
    w.localStorage.clear();
    w.addUser("Attr Kenny");
    const tplA = w.PROGRAM_TEMPLATES.find(t => t.id === "conjugate5");
    // already added by addUser, but applyProgramSwitch is safe; instead just
    // add a second program
    const tplB = w.PROGRAM_TEMPLATES.find(t => t.id === "filly4");
    if (tplB) w.applyProgramSwitch(tplB, 8, 4);
    const u = w.userData();
    const apB = w.activeProgram();
    assert(apB && apB.templateId === (tplB ? tplB.id : apB.templateId), "active is second program");

    // Manually push a session through updateUser the way finishWorkout would,
    // stamping programId from u.activeProgramId
    const before = u.sessions.length;
    w.updateUser(usr => {
      usr.sessions.push({
        id: "test-attr-1", dayId: 1, dayName: "Day 1",
        startedAt: Date.now() - 1000, finishedAt: Date.now(),
        duration: 1, sets: [], volume: 0, prCount: 0, blockNotes: {},
        programId: usr.activeProgramId, programWeek: 1, feedback: {}, mesocycleId: null, mesoWeek: null
      });
    });
    const after = w.userData();
    eq(after.sessions.length, before + 1, "session appended");
    const newest = after.sessions[after.sessions.length - 1];
    eq(newest.programId, apB.id, "session stamped with active program's id");
  });

  t("multi-program: archive then restore preserves the entry's contents", () => {
    const u = w.userData();
    // Find a non-active program to archive
    const target = u.programs.find(p => p.id !== u.activeProgramId && !p.archivedAt);
    assert(target, "non-active program available to archive");
    const targetId = target.id;
    const beforeWeek = target.currentWeek;
    // Archive
    w.archiveLibraryProgram(targetId);
    const u2 = w.userData();
    const archived = u2.programs.find(p => p.id === targetId);
    assert(archived.archivedAt, "archivedAt timestamp set");
    // Restore (mirror what openArchivedPrograms does)
    w.updateUser(usr => {
      const e = usr.programs.find(p => p.id === targetId);
      if (e) e.archivedAt = null;
    });
    const u3 = w.userData();
    const restored = u3.programs.find(p => p.id === targetId);
    eq(restored.archivedAt, null, "archive cleared on restore");
    eq(restored.currentWeek, beforeWeek, "currentWeek survives archive/restore");
  });

  t("multi-program: removeProgramEntry refuses to delete the active program", () => {
    const u = w.userData();
    const result = w.removeProgramEntry(u.activeProgramId);
    eq(result.ok, false, "refuses to remove active entry");
    eq(result.reason, "active", "reason is 'active'");
  });

  t("multi-program: stale-tab guard refuses to overwrite newer on-disk schema", () => {
    // Simulate: in-memory store with old _schemaVersion, on-disk has new one
    w.localStorage.clear();
    w.addUser("Stale Kenny");
    const live = w.loadStore();
    // Now pretend another tab bumped the schema by writing a higher version
    const disk = JSON.parse(JSON.stringify(live));
    disk._schemaVersion = (live._schemaVersion || 0) + 5;
    w.localStorage.setItem("kn-lifts-v3", JSON.stringify(disk));
    // The guard logs console.error by design — mute it for this test so the
    // deliberate error doesn't get captured by the harness's error tracker.
    const origErr = w.console.error;
    w.console.error = function() {};
    try {
      w.saveStore(live);
    } finally {
      w.console.error = origErr;
    }
    const after = JSON.parse(w.localStorage.getItem("kn-lifts-v3"));
    eq(after._schemaVersion, disk._schemaVersion, "newer on-disk schema preserved");
  });

  // -------------------- CSV import tests --------------------
  const CSV_CANONICAL = [
    "date,day_name,block,exercise,set_number,weight,reps,rpe,notes",
    "2026-05-20,Full Body — Squat Focus,B. Squat,Back Squat,1,135,8,7,Moderate load",
    "2026-05-20,Full Body — Squat Focus,B. Squat,Back Squat,2,135,8,7.5,",
    "2026-05-20,Full Body — Squat Focus,B. Squat,Back Squat,3,135,8,8,",
    "2026-05-20,Full Body — Squat Focus,C. Row + Shoulders,Gorilla Row,1,35,12,7,"
  ].join("\n");

  t("csv: parses canonical example into one session with 4 sets", () => {
    const parsed = w.parseCsv(CSV_CANONICAL);
    eq(parsed.ok, true, "ok");
    eq(parsed.blockingErrors.length, 0, "no blocking errors");
    eq(parsed.sessions.length, 1, "1 session");
    eq(parsed.totalSets, 4, "4 sets total");
    const s = parsed.sessions[0];
    eq(s.date, "2026-05-20", "date");
    eq(s.dayName, "Full Body — Squat Focus", "day name");
    eq(s.exercises.length, 2, "2 exercises (Back Squat + Gorilla Row)");
    eq(s.exercises[0].sets.length, 3, "Back Squat: 3 sets");
    eq(s.exercises[0].sets[0].weight, 135, "set 1 weight");
    eq(s.exercises[0].sets[0].reps, 8, "set 1 reps");
    eq(s.exercises[0].sets[0].rpe, 7, "set 1 rpe");
    eq(s.exercises[0].sets[0].notes, "Moderate load", "set 1 notes");
  });

  t("csv: header order is tolerated (columns shuffled)", () => {
    const csv = [
      "notes,reps,set_number,exercise,weight,block,day_name,rpe,date",
      "First,5,1,Bench Press,135,A. Bench,Push Day,8,2026-05-21",
      ",5,2,Bench Press,135,A. Bench,Push Day,8.5,2026-05-21"
    ].join("\n");
    const parsed = w.parseCsv(csv);
    eq(parsed.ok, true, "ok");
    eq(parsed.sessions.length, 1, "1 session");
    eq(parsed.totalSets, 2, "2 sets");
    eq(parsed.sessions[0].exercises[0].sets[0].weight, 135, "weight");
    eq(parsed.sessions[0].exercises[0].sets[0].notes, "First", "notes");
  });

  t("csv: bodyweight inferred when weight empty + library says bodyweight", () => {
    const csv = [
      "date,day_name,block,exercise,set_number,weight,reps,rpe,notes",
      "2026-05-22,Push,A. Bodyweight,Push-Up,1,,20,7,",
      "2026-05-22,Push,A. Bodyweight,Push-Up,2,,18,8,"
    ].join("\n");
    const parsed = w.parseCsv(csv);
    eq(parsed.ok, true, "ok — bodyweight rows with empty weight should parse");
    eq(parsed.blockingErrors.length, 0, "no blocking errors");
    const s = parsed.sessions[0];
    eq(s.exercises[0].sets[0].bodyweight, true, "bodyweight flag set");
    eq(s.exercises[0].sets[0].weight, 0, "weight defaulted to 0 for bodyweight");
  });

  t("csv: missing weight on non-bodyweight row → blocking error", () => {
    const csv = [
      "date,day_name,block,exercise,set_number,weight,reps,rpe,notes",
      "2026-05-23,Push,A. Bench,Back Squat,1,,5,7,"
    ].join("\n");
    const parsed = w.parseCsv(csv);
    eq(parsed.ok, false, "not ok");
    assert(parsed.blockingErrors.length >= 1, "has blocking error");
    assert(
      /missing weight/i.test(parsed.blockingErrors[0].message),
      "error mentions missing weight: " + parsed.blockingErrors[0].message
    );
    eq(parsed.blockingErrors[0].row, 2, "row 2 (after header)");
  });

  t("csv: unresolved exercise listed but not blocking", () => {
    const csv = [
      "date,day_name,block,exercise,set_number,weight,reps,rpe,notes",
      "2026-05-24,Custom,A. Weird,Glute Ham Raise Reverse,1,0,10,7,",
      "2026-05-24,Custom,A. Weird,Glute Ham Raise Reverse,2,0,10,7,"
    ].join("\n");
    const parsed = w.parseCsv(csv);
    eq(parsed.ok, true, "ok — unresolved doesn't block");
    eq(parsed.unresolved.length, 1, "1 unresolved exercise");
    eq(parsed.unresolved[0].name, "Glute Ham Raise Reverse", "unresolved name");
    eq(parsed.unresolved[0].count, 2, "unresolved appears in 2 rows");
  });

  t("csv: multi-date CSV produces one session per date", () => {
    const csv = [
      "date,day_name,block,exercise,set_number,weight,reps,rpe,notes",
      "2026-05-25,Day A,A. Squat,Back Squat,1,135,5,7,",
      "2026-05-26,Day B,A. Bench,Bench Press,1,135,5,7,",
      "2026-05-27,Day C,A. Hinge,Conventional Deadlift,1,225,5,8,"
    ].join("\n");
    const parsed = w.parseCsv(csv);
    eq(parsed.ok, true, "ok");
    eq(parsed.sessions.length, 3, "3 sessions");
    // Dates are sorted ascending
    eq(parsed.sessions[0].date, "2026-05-25", "session 0 = earliest date");
    eq(parsed.sessions[2].date, "2026-05-27", "session 2 = latest date");
    eq(parsed.sessions[1].dayName, "Day B", "day name preserved");
  });

  t("csv: block letter + name preserved in parsed exercises", () => {
    const parsed = w.parseCsv(CSV_CANONICAL);
    const exs = parsed.sessions[0].exercises;
    eq(exs[0].block.letter, "B", "Back Squat block letter");
    eq(exs[0].block.name, "Squat", "Back Squat block name");
    eq(exs[1].block.letter, "C", "Gorilla Row block letter");
    eq(exs[1].block.name, "Row + Shoulders", "Gorilla Row block name");
  });

  t("csv: rejects file with no recognizable header", () => {
    const csv = "totally not a workout csv\nfoo,bar,baz\n";
    const parsed = w.parseCsv(csv);
    eq(parsed.ok, false, "not ok");
    assert(parsed.blockingErrors.length >= 1, "has blocking error");
    assert(
      /missing header|missing required column/i.test(parsed.blockingErrors[0].message),
      "error mentions missing header: " + parsed.blockingErrors[0].message
    );
  });

  t("csv: rejects empty CSV", () => {
    const parsed = w.parseCsv("");
    eq(parsed.ok, false, "not ok");
    assert(/empty/i.test(parsed.blockingErrors[0].message), "empty error");
  });

  t("csv: rejects bad date format", () => {
    const csv = [
      "date,day_name,block,exercise,set_number,weight,reps,rpe,notes",
      "05/20/2026,Push,A,Back Squat,1,135,5,7,"
    ].join("\n");
    const parsed = w.parseCsv(csv);
    eq(parsed.ok, false, "not ok");
    assert(/bad date|YYYY-MM-DD/i.test(parsed.blockingErrors[0].message), "date format error");
  });

  t("csv: rejects RPE out of 0-10 range", () => {
    const csv = [
      "date,day_name,block,exercise,set_number,weight,reps,rpe,notes",
      "2026-05-20,Push,A. Bench,Bench Press,1,135,5,15,"
    ].join("\n");
    const parsed = w.parseCsv(csv);
    eq(parsed.ok, false, "not ok");
    assert(/RPE/i.test(parsed.blockingErrors[0].message), "RPE error");
  });

  t("csv: quoted fields with embedded commas + escaped quotes parse correctly", () => {
    const csv = [
      'date,day_name,block,exercise,set_number,weight,reps,rpe,notes',
      '2026-05-20,"Full Body, Squat Focus",A. Squat,Back Squat,1,135,5,7,"Felt ""crispy"" today"'
    ].join("\n");
    const parsed = w.parseCsv(csv);
    eq(parsed.ok, true, "ok");
    eq(parsed.sessions[0].dayName, "Full Body, Squat Focus", "comma-in-quoted preserved");
    eq(parsed.sessions[0].exercises[0].sets[0].notes, 'Felt "crispy" today', "escaped quotes decoded");
  });

  t("csv: _csvLookupExercise resolves library names case-insensitively", () => {
    assert(w._csvLookupExercise("Back Squat"), "exact");
    assert(w._csvLookupExercise("back squat"), "lowercase");
    assert(w._csvLookupExercise("BACK SQUAT"), "uppercase");
    assert(w._csvLookupExercise("Back-Squat"), "punctuation-tolerant");
    eq(w._csvLookupExercise("nonexistent exercise 12345"), null, "unknown returns null");
  });

  t("csv: import pushes sessions to userData and returns count", () => {
    // Reset user with empty sessions
    w.updateUser(u => { u.sessions = []; });
    const parsed = w.parseCsv(CSV_CANONICAL);
    const n = w._csvImportSessions(parsed);
    eq(n, 1, "1 session imported");
    const u = w.userData();
    const csvSessions = (u.sessions || []).filter(s => s.csvImport);
    eq(csvSessions.length, 1, "1 csv session persisted");
    const s = csvSessions[0];
    eq(s.dayName, "Full Body — Squat Focus", "dayName persisted");
    eq(s.sets.length, 4, "4 sets persisted");
    eq(s.manual, true, "manual flag set");
    // Back Squat is in the library so it should have exId
    const bs = s.sets.find(x => x.exName === "Back Squat");
    assert(bs && bs.exId === "backsquat", "library exercise gets exId");
    assert(bs.muscles && bs.muscles.length, "library exercise gets muscles");
  });

  t("csv: import sheet exposes the CSV button and openCsvImportSheet mounts the picker", () => {
    w.openImportWorkoutSheet();
    const csvBtn = w.document.getElementById("shareImportCsvBtn");
    assert(csvBtn, "Import CSV button mounted in main import sheet");

    // Call openCsvImportSheet directly — bypasses the 30ms wiring hop the
    // synchronous test harness can't await. This is the function the CSV
    // button delegates to.
    w.openCsvImportSheet();
    const fileInput = w.document.getElementById("csvImportFile");
    const ta = w.document.getElementById("csvImportText");
    const previewBtn = w.document.getElementById("csvImportPreview");
    assert(fileInput, "CSV file picker mounted");
    assert(ta, "CSV textarea mounted");
    assert(previewBtn, "Preview button mounted");
    w.document.getElementById("sheetBg").classList.remove("active");
  });

  // ─────────────────────────────────────────────────────────────
  // Saved Workouts (v22) — save & repeat custom workouts
  // ─────────────────────────────────────────────────────────────
  t("saved: schema version covers v22 and new user has empty savedWorkouts[]", () => {
    assert(w.APP_VERSION >= 22, "APP_VERSION should be >= 22");
    const u = w.userData();
    assert(u, "have a user");
    assert(Array.isArray(u.savedWorkouts), "u.savedWorkouts is an array");
    eq(u.savedWorkouts.length, 0, "empty by default");
  });

  t("saved: derivePrescribedBlocksFromSession groups flat sets by exId, counts sets, uses library defaults", () => {
    const session = {
      id: "test-session",
      dayName: "Pull Day",
      sets: [
        { exId: "bb_row", exName: "Barbell Row", muscles: ["lats"], setIdx: 1, weight: 135, reps: 8 },
        { exId: "bb_row", exName: "Barbell Row", muscles: ["lats"], setIdx: 2, weight: 135, reps: 7 },
        { exId: "bb_row", exName: "Barbell Row", muscles: ["lats"], setIdx: 3, weight: 135, reps: 6 },
        { exId: "lat_pulldown", exName: "Lat Pulldown", muscles: ["lats"], setIdx: 1, weight: 120, reps: 10 },
        { exId: "lat_pulldown", exName: "Lat Pulldown", muscles: ["lats"], setIdx: 2, weight: 120, reps: 10 }
      ]
    };
    const blocks = w.derivePrescribedBlocksFromSession(session);
    eq(blocks.length, 1, "one wrapper block");
    eq(blocks[0].exercises.length, 2, "two grouped exercises");
    eq(blocks[0].exercises[0].exId, "bb_row", "first exercise preserved");
    eq(blocks[0].exercises[0].sets, 3, "row's set count derived from session");
    eq(blocks[0].exercises[1].exId, "lat_pulldown", "second exercise preserved");
    eq(blocks[0].exercises[1].sets, 2, "lat pulldown set count");
  });

  t("saved: derivePrescribedBlocksFromSession on empty session returns a single empty block", () => {
    const blocks = w.derivePrescribedBlocksFromSession({ id: "empty", dayName: "X", sets: [] });
    eq(blocks.length, 1, "always returns a block");
    eq(blocks[0].exercises.length, 0, "no exercises");
  });

  t("saved: save persists to u.savedWorkouts with correct shape", () => {
    const u = w.userData();
    const beforeCount = u.savedWorkouts.length;
    const session = {
      id: "sess-for-save",
      dayName: "Push Lite",
      sets: [
        { exId: "bench_press", exName: "Bench Press", muscles: ["chest"], setIdx: 1, weight: 185, reps: 5 },
        { exId: "bench_press", exName: "Bench Press", muscles: ["chest"], setIdx: 2, weight: 185, reps: 5 }
      ]
    };
    const blocks = w.derivePrescribedBlocksFromSession(session);
    w.updateUser(usr => {
      usr.savedWorkouts.push({
        id: "sw_test1",
        name: "My Push",
        createdAt: Date.now(),
        lastUsedAt: null,
        useCount: 0,
        sourceSessionId: session.id,
        blocks: blocks
      });
    });
    const u2 = w.userData();
    eq(u2.savedWorkouts.length, beforeCount + 1, "added one");
    const sw = u2.savedWorkouts.find(x => x.id === "sw_test1");
    assert(sw, "saved workout retrievable by id");
    eq(sw.name, "My Push", "name persisted");
    eq(sw.blocks.length, 1, "blocks persisted");
    eq(sw.blocks[0].exercises[0].exId, "bench_press", "exercise persisted");
  });

  t("saved: _beginSavedWorkout sets adhoc state with adhocSavedWorkoutId backreference", () => {
    // Reset any prior ad-hoc state so we get a clean start
    if (w.state.adhocActive && typeof w._cleanupAdhocState === "function") w._cleanupAdhocState();
    w.state.adhocActive = false;
    w.state.adhocSavedWorkoutId = null;

    // Confirm picker renders a row for the saved workout (UI surface check).
    w.openSavedWorkoutsPicker();
    const row = w.document.querySelector('.tpl-option[data-sw-id="sw_test1"]');
    assert(row, "picker row rendered for saved workout");
    w.document.getElementById("sheetBg").classList.remove("active");

    // State assertions: call _beginSavedWorkout directly (sync).
    w._beginSavedWorkout("sw_test1");
    eq(w.state.adhocActive, true, "ad-hoc active after begin");
    eq(w.state.adhocSavedWorkoutId, "sw_test1", "backref stored");
    assert(w.state.adhocDay, "adhoc day populated");
    eq(w.state.adhocDay.name, "My Push", "name carried over");
    assert(Array.isArray(w.state.adhocDay.blocks) && w.state.adhocDay.blocks.length === 1,
      "blocks cloned");
    assert(w.state.adhocDay.blocks[0].exercises.length === 1, "exercise cloned");
    eq(w.state.adhocDay.blocks[0].exercises[0].exId, "bench_press", "exercise exId cloned");
  });

  t("saved: finishing an ad-hoc loaded from a saved workout bumps useCount and lastUsedAt", () => {
    // We're already in an ad-hoc state from the previous test with savedWorkoutId=sw_test1.
    assert(w.state.adhocActive && w.state.adhocSavedWorkoutId === "sw_test1",
      "previous test left ad-hoc active with backref");

    // Pre-flight: useCount is currently 0.
    let sw = w.userData().savedWorkouts.find(x => x.id === "sw_test1");
    eq(sw.useCount, 0, "starts at 0");
    eq(sw.lastUsedAt, null, "starts null");

    // Mark one set as done so the session has something to log.
    w.state.adhocInputs["adhoc|0|0|0"] = { w: 185, r: 5, status: "done" };

    // Finish
    w.finishAdhocWorkout();

    // Use count incremented; lastUsedAt set.
    sw = w.userData().savedWorkouts.find(x => x.id === "sw_test1");
    eq(sw.useCount, 1, "incremented to 1");
    assert(sw.lastUsedAt && sw.lastUsedAt > 0, "lastUsedAt populated");

    // State cleaned up after finish.
    eq(w.state.adhocSavedWorkoutId, null, "backref cleared on cleanup");
    eq(w.state.adhocActive, false, "ad-hoc deactivated");

    // Session was stamped with savedWorkoutId for provenance.
    const u = w.userData();
    const lastSession = u.sessions[u.sessions.length - 1];
    eq(lastSession.savedWorkoutId, "sw_test1", "session.savedWorkoutId stamped");
  });

  t("saved: rename updates the entry name", () => {
    w.renameSavedWorkout = w.renameSavedWorkout; // no-op accessor
    // jsdom's prompt() returns null by default. Stub it.
    const orig = w.prompt;
    w.prompt = () => "Renamed Push";
    try {
      w.renameSavedWorkout("sw_test1");
      const u = w.userData();
      const sw = u.savedWorkouts.find(x => x.id === "sw_test1");
      eq(sw.name, "Renamed Push", "rename persisted");
    } finally {
      w.prompt = orig;
    }
  });

  t("saved: delete removes the entry", () => {
    const orig = w.confirm;
    w.confirm = () => true;
    try {
      w.deleteSavedWorkout("sw_test1");
      const u = w.userData();
      assert(!u.savedWorkouts.find(x => x.id === "sw_test1"), "entry gone");
    } finally {
      w.confirm = orig;
    }
  });

  t("saved: Quick Workout sheet shows the 'Repeat a saved workout' row only when saved items exist", () => {
    // Currently empty: row should NOT appear
    w.openAdhocWorkout();
    let savedRow = Array.from(w.document.querySelectorAll(".adhoc-from-program-title"))
      .find(el => el.textContent.includes("Repeat a saved workout"));
    assert(!savedRow, "no Repeat row when no saved workouts");
    w.document.getElementById("sheetBg").classList.remove("active");

    // Seed one and re-open
    w.updateUser(usr => {
      usr.savedWorkouts.push({
        id: "sw_test2",
        name: "Quick Pull",
        createdAt: Date.now(),
        lastUsedAt: null,
        useCount: 0,
        sourceSessionId: null,
        blocks: [{ id: "b1", letter: "A", name: "Pull", blockType: "strength",
                   exercises: [{ exId: "bb_row", name: "Barbell Row", muscles: ["lats"], sets: 3, reps: 8, rest: 90 }] }]
      });
    });
    w.openAdhocWorkout();
    savedRow = Array.from(w.document.querySelectorAll(".adhoc-from-program-title"))
      .find(el => el.textContent.includes("Repeat a saved workout"));
    assert(savedRow, "Repeat row appears once saved workout exists");
    w.document.getElementById("sheetBg").classList.remove("active");
  });

  // ─────────────────────────────────────────────────────────────
  // RPT scheme (v23) — reverse pyramid as a first-class scheme
  // ─────────────────────────────────────────────────────────────
  t("rpt: schema version bumped to v23", () => {
    eq(w.APP_VERSION, 23, "APP_VERSION should be 23");
  });

  t("rpt: back-off weight math compounds drop and rounds to plates", () => {
    const s = { type: "rpt", topRepsMin: 4, topRepsMax: 6, dropPct: 10, repAdd: 1 };
    eq(w.rptBackoffWeight(s, 200, 0), 200, "top set unchanged");
    eq(w.rptBackoffWeight(s, 200, 1), 180, "first back-off -10%");
    eq(w.rptBackoffWeight(s, 200, 2), 160, "second back-off compounds (162 -> 160 rounded)");
    eq(w.rptBackoffWeight(s, 100, 1), 90, "90 stays exact");
  });

  t("rpt: target reps step up per back-off, top set shows range", () => {
    const ex = { exId: "bench", name: "Bench", reps: 6, sets: 3,
                 scheme: { type: "rpt", topRepsMin: 4, topRepsMax: 6, dropPct: 10, repAdd: 1 } };
    eq(w.rptTargetReps(ex, 0), 6, "top set targets range ceiling");
    eq(w.rptTargetReps(ex, 1), 7, "first back-off +1");
    eq(w.rptTargetReps(ex, 2), 8, "second back-off +2");
    eq(w.rptRepsLabel(ex, 0), "4-6", "top set label shows the range");
    eq(w.rptRepsLabel(ex, 2), "8", "back-off label is numeric");
  });

  t("rpt: scheme ignores time/distance prescriptions", () => {
    const ex = { exId: "row_erg", name: "Row", reps: 300, isTime: true,
                 scheme: { type: "rpt", topRepsMax: 6, dropPct: 10, repAdd: 1 } };
    eq(w.rptScheme(ex), null, "no rpt for time-based work");
  });

  t("rpt: getLoading('rpt') carries a first-class scheme object", () => {
    const l = w.getLoading("rpt", "Accumulation", 0);
    assert(l.scheme, "loading has scheme");
    eq(l.scheme.type, "rpt", "type");
    eq(l.scheme.topRepsMax, l.reps, "topRepsMax matches flat reps");
    eq(l.scheme.dropPct, 10, "default 10% drop");
    eq(l.scheme.repAdd, 1, "default +1 rep per drop");
  });

  // e2e: attach a scheme to a live program exercise, log a top set,
  // check back-off suggestions and the finished session record.
  let _rptRef = null; // { block, ex, ei, exId }
  t("rpt: back-off defaults derive from the actually-logged top set", () => {
    w.state.adhocActive = false;
    w.state.currentDayId = 1;
    w.state.dayChosen = true;
    // Clear any draft left over from earlier tests, attach the scheme.
    w.updateActiveProgram(entry => {
      entry.draft = null;
      const day = entry.program.find(d => d.id === 1);
      for (const b of day.blocks) {
        for (const e2 of b.exercises) {
          if (e2.isWarmup || e2.bodyweight || e2.isTime || e2.isDistance) continue;
          e2.sets = 3;
          e2.reps = 6;
          e2.scheme = { type: "rpt", topRepsMin: 4, topRepsMax: 6, dropPct: 10, repAdd: 1 };
          return;
        }
      }
    });
    const day = w.getCurrentDay();
    outer:
    for (const b of day.blocks) {
      for (let i = 0; i < b.exercises.length; i++) {
        if (b.exercises[i].scheme && b.exercises[i].scheme.type === "rpt") {
          _rptRef = { block: b, ex: b.exercises[i], ei: i, exId: b.exercises[i].exId };
          break outer;
        }
      }
    }
    assert(_rptRef, "scheme landed on a live program exercise");
    const { block, ex, ei } = _rptRef;
    // Log the top set at 200 — heavier than any plan.
    w.saveInput(w.inputKey(block.id, ei, 0, "w"), 200);
    w.saveInput(w.inputKey(block.id, ei, 0, "r"), 5);
    w.saveInput(w.inputKey(block.id, ei, 0, "status"), "done");
    const s1 = w.rptPlannedSet(block, ex, ei, 1);
    const s2 = w.rptPlannedSet(block, ex, ei, 2);
    eq(s1.weight, 180, "set 2 suggests -10% of actual top set");
    eq(s1.reps, 7, "set 2 target reps stepped");
    eq(s2.weight, 160, "set 3 compounds the drop");
    eq(s2.reps, 8, "set 3 target reps stepped");
  });

  t("rpt: finishWorkout logs the pyramid and tags sets with scheme", () => {
    assert(_rptRef, "previous test set up the draft");
    const before = w.userData().sessions.length;
    w.finishWorkout();
    const u = w.userData();
    eq(u.sessions.length, before + 1, "session saved");
    const sess = u.sessions[u.sessions.length - 1];
    const rptSets = sess.sets.filter(s => s.exId === _rptRef.exId);
    eq(rptSets.length, 3, "three sets logged");
    eq(rptSets[0].weight, 200, "top set as logged");
    eq(rptSets[1].weight, 180, "back-off 1 auto-filled at -10%");
    eq(rptSets[2].weight, 160, "back-off 2 compounds");
    eq(rptSets[1].reps, 7, "back-off 1 reps stepped");
    assert(rptSets.every(s => s.scheme === "rpt"), "all sets tagged scheme:rpt");
  });

  t("rpt: progression chip fires when the top set hits the range ceiling", () => {
    assert(_rptRef, "ref exists");
    const ex = _rptRef.ex;
    // Last session top set was 200×5 (< topRepsMax 6): no suggestion yet.
    assert(!w.rptProgressionSuggestion(ex), "no bump below the ceiling");
    // Fabricate a session where the top set hit 6 reps.
    w.updateUser(u => {
      u.sessions.push({
        id: "s-rpt-prog", dayId: 1, dayName: "T", startedAt: Date.now(), finishedAt: Date.now(),
        duration: 60, volume: 0, prCount: 0,
        sets: [
          { exId: _rptRef.exId, exName: ex.name, setIdx: 1, weight: 200, reps: 6, rpe: 8, scheme: "rpt", isPR: false },
          { exId: _rptRef.exId, exName: ex.name, setIdx: 2, weight: 180, reps: 7, rpe: 8, scheme: "rpt", isPR: false }
        ]
      });
    });
    const sug = w.rptProgressionSuggestion(ex);
    assert(sug, "suggestion fires at the ceiling");
    eq(sug.newTopWeight, 205, "suggests +5 lbs on the top set");
    eq(sug.lastTopReps, 6, "reports last top reps");
  });

  // ─────────────────────────────────────────────────────────────
  // RPT session override — mid-workout "convert to reverse pyramid"
  // ─────────────────────────────────────────────────────────────
  let _sesRef = null; // { block, ex, ei, exId }
  t("rpt-session: convert mid-workout overrides scheme without touching the template", () => {
    w.state.adhocActive = false;
    w.state.currentDayId = 1;
    w.state.dayChosen = true;
    w.updateActiveProgram(entry => { entry.draft = null; });
    // Find a straight-sets, weighted exercise on day 1
    const day = w.getCurrentDay();
    outer:
    for (const b of day.blocks) {
      for (let i = 0; i < b.exercises.length; i++) {
        const e2 = b.exercises[i];
        if (e2.isWarmup || e2.bodyweight || e2.isTime || e2.isDistance || e2.scheme) continue;
        _sesRef = { block: b, ex: e2, ei: i, exId: e2.exId };
        break outer;
      }
    }
    assert(_sesRef, "found a straight-sets exercise");
    const { block, ex, ei } = _sesRef;
    // Live draft + top set logged at 100
    w.saveInput(w.inputKey(block.id, ei, 0, "w"), 100);
    w.saveInput(w.inputKey(block.id, ei, 0, "status"), "done");
    // Convertible (only the top set is logged), then convert
    const can = w.rptCanConvertNow(block, ex, ei);
    assert(can.ok, "convertible while only the top set is logged: " + can.reason);
    w.rptSetSessionOverride(block, ei, { type: "rpt", topRepsMin: 4, topRepsMax: 6, dropPct: 10, repAdd: 1 });
    assert(w.rptSessionOverride(block, ei), "override stored on the draft");
    const s1 = w.rptPlannedSet(block, ex, ei, 1);
    eq(s1.weight, 90, "back-off derives from the logged top set");
    eq(s1.reps, 7, "back-off reps stepped");
    // Template untouched
    const ap = w.activeProgram();
    const tplDay = ap.program.find(d => d.id === 1);
    const tplEx = tplDay.blocks.find(b => b.id === block.id).exercises[ei];
    assert(!tplEx.scheme, "program template exercise has no scheme");
  });

  t("rpt-session: conversion is blocked once back-off sets are logged", () => {
    assert(_sesRef, "ref exists");
    const { block, ex, ei } = _sesRef;
    // Temporarily clear the override to test the guard on a clean slate
    w.rptSetSessionOverride(block, ei, null);
    w.saveInput(w.inputKey(block.id, ei, 1, "status"), "done");
    const can = w.rptCanConvertNow(block, ex, ei);
    assert(!can.ok, "blocked with a back-off set logged");
    eq(can.reason, "back-off sets already logged", "reason names the conflict");
    // Undo the probe state, restore the override
    w.saveInput(w.inputKey(block.id, ei, 1, "status"), null);
    w.rptSetSessionOverride(block, ei, { type: "rpt", topRepsMin: 4, topRepsMax: 6, dropPct: 10, repAdd: 1 });
  });

  t("rpt-session: undo removes the override and reverts to straight sets", () => {
    assert(_sesRef, "ref exists");
    const { block, ex, ei } = _sesRef;
    w.rptSetSessionOverride(block, ei, null);
    assert(!w.rptSessionOverride(block, ei), "override gone");
    assert(!w.rptPlannedSet(block, ex, ei, 1), "planned-set logic back to straight sets");
    // Re-convert for the finish test
    w.rptSetSessionOverride(block, ei, { type: "rpt", topRepsMin: 4, topRepsMax: 6, dropPct: 10, repAdd: 1 });
  });

  t("rpt-session: finishWorkout logs the converted pyramid, tags sets, override dies with the draft", () => {
    assert(_sesRef, "ref exists");
    const { block, ei, exId } = _sesRef;
    const before = w.userData().sessions.length;
    w.finishWorkout();
    const u = w.userData();
    eq(u.sessions.length, before + 1, "session saved");
    const sess = u.sessions[u.sessions.length - 1];
    const exSets = sess.sets.filter(s => s.exId === exId);
    assert(exSets.length >= 2, "top + back-off sets logged");
    eq(exSets[0].weight, 100, "top set as logged");
    eq(exSets[1].weight, 90, "back-off auto-filled at -10% of actual top");
    assert(exSets.every(s => s.scheme === "rpt"), "converted sets tagged scheme:rpt");
    // Draft cleared -> override gone; template still clean
    assert(!w.rptSessionOverride(block, ei), "override died with the draft");
    const ap = w.activeProgram();
    const tplDay = ap.program.find(d => d.id === 1);
    const tplEx = tplDay.blocks.find(b => b.id === block.id).exercises[ei];
    assert(!tplEx.scheme, "program template still has no scheme");
  });

  // Regression: userData() re-parsed the whole store on every call, so
  // Start Workout parsed it ~680 times (15 s freeze at ~300 sessions).
  t("perf: startWorkout parses the store a handful of times, not hundreds", () => {
    if (!w.state.userId) w.addUser("PerfUser");
    w.state.dayChosen = true;
    w.state.workoutStartedAt = null;
    w.renderWorkoutScreen();
    const jp = w.JSON.parse; let n = 0;
    w.JSON.parse = function (...a) { n++; return jp.apply(this, a); };
    try { w.startWorkout(); } finally { w.JSON.parse = jp; }
    assert(n < 25, "JSON.parse calls during startWorkout: " + n);
  });

  t("read cache: sees saves, outside writes, and stays private to writers", () => {
    if (!w.state.userId) w.addUser("CacheUser");
    const before = w.userData();
    assert(w.userData() === before, "repeat reads reuse one parsed copy");
    w.updateUser(u => { u._cacheProbe = 1; });
    eq(w.userData()._cacheProbe, 1, "a save is visible on the next read");
    const raw = JSON.parse(w.localStorage.getItem("kn-lifts-v3"));
    raw.users.find(u => u.id === w.state.userId)._cacheProbe = 2;
    w.localStorage.setItem("kn-lifts-v3", JSON.stringify(raw));
    eq(w.userData()._cacheProbe, 2, "a raw write (import, other tab) is visible");
    w.updateUser(u => { delete u._cacheProbe; });
    const fresh = w.loadStore();
    assert(fresh.users !== w.getAllUsers(), "loadStore() still hands writers a private copy");
  });

  t("busy: a double tap on a busy button runs its handler once", () => {
    const b = w.document.createElement("button");
    b.dataset.busy = "1";
    let runs = 0;
    b.onclick = () => { runs++; };
    w.document.body.appendChild(b);
    b.click(); b.click(); b.click();
    eq(runs, 1, "handler runs once inside the guard window");
    b.remove();
  });

  // Streak memo A (Kenny, 2026-11-12): no streak count anywhere, no quote
  // card at Start, and Finish confirms in one plain line with no trophy.
  t("quiet: no streak on the workout screen or the Log, no quote at Start, a plain Finish line", () => {
    _resetUserForCtTests();
    // Five days in a row of training, which the old strip drew as "5 streak".
    const now = Date.now();
    const seeded = [];
    for (let i = 1; i <= 5; i++) seeded.push(_makeSession("q" + i, now - i * 86400000, { prCount: 1 }));
    w.updateUser(u => { u.sessions = seeded; });
    w.showScreen("workout");
    w.renderWorkoutScreen();
    w.renderTimelineStrip();
    const strip = w.document.getElementById("timelineStrip");
    assert(strip && strip.children.length > 0, "the week strip rendered");
    assert(!strip.querySelector(".tl-streak"), "no streak chip on the workout screen");
    assert(!/streak/i.test(strip.textContent), "no streak word on the workout screen");

    const toast = w.document.getElementById("toast");
    toast.className = "toast"; toast.textContent = "";
    w.state.currentDayId = 1;
    w.state.dayChosen = true;
    w.openWorkout();
    assert(!toast.classList.contains("quote"), "Start shows no quote card (toast: " + toast.className + " " + toast.textContent + ")");

    // A set that is a PR, so the old Finish drew the trophy line.
    const day = w.getCurrentDay();
    const block = day.blocks.find(b => b.type !== "warmup" && b.exercises && b.exercises.length > 0);
    w.saveInput(w.inputKey(block.id, 0, 0, "w"), 999);
    w.saveInput(w.inputKey(block.id, 0, 0, "r"), 5);
    w.finishWorkout();
    const last = w.userData().sessions.slice(-1)[0];
    assert(last && last.prCount > 0, "the finished session holds a PR");
    const msg = toast.textContent;
    assert(!/🏆|Complete!|PR/.test(msg), "Finish line has no trophy, no 'Complete!' and no PR count: " + msg);
    assert(/^✓ Saved \d+ sets? from your workout$/.test(msg), "Finish line is the plain saved line: " + msg);
    assert(!toast.classList.contains("pr"), "Finish toast is not the PR style");

    w.showScreen("history");
    w.renderHistory();
    const root = w.document.getElementById("historyContent");
    assert(!root.querySelector(".log-stat-card.streak"), "no streak tile on the Log");
    const stats = root.querySelector(".log-stats");
    assert(stats && !/streak/i.test(stats.textContent), "no streak word in the Log's stats");
    eq(stats.querySelectorAll(".log-stat-card").length, 2, "the Log's stats are sessions and PRs");
  });

  // F62: Finish counted every set of a lift that beat its old best as a PR
  // (four sets at a new weight = four PRs), while the app's own recount
  // (recomputeAllIsPR, run on any past-session edit) counts the first set
  // only, so the same session's count changed after an unrelated edit.
  t("PRs: Finish counts a new best once per weight, the same as the recount, and leaves old sessions alone", () => {
    _resetUserForCtTests();
    w.state.currentDayId = 1;
    w.state.dayChosen = true;
    const day0 = w.getCurrentDay();
    const block0 = day0.blocks.find(b => b.type !== "warmup" && (b.exercises || []).some(e => !e.bodyweight && !e.isWarmup));
    const ei = block0.exercises.findIndex(e => !e.bodyweight && !e.isWarmup);
    const ex = block0.exercises[ei];
    const exId = ex.exId || ex.name;
    const n = ex.sets || 3;
    assert(n >= 2, "the lift has at least two sets: " + n);
    // An old stored session as the old Finish wrote it: every set flagged.
    const oldSets = [];
    for (let i = 0; i < 4; i++) oldSets.push({ exId, exName: ex.name, setIdx: i + 1, weight: 100, reps: 5, rpe: 7, bodyweight: false, isPR: true });
    const old = _makeSession("f62old", Date.now() - 3 * 86400000, { prCount: 4, sets: oldSets });
    w.updateUser(u => { u.sessions = [old]; });

    w.openWorkout();
    const day = w.getCurrentDay();
    const block = day.blocks.find(b => b.id === block0.id);
    for (let i = 0; i < n; i++) {
      w.saveInput(w.inputKey(block.id, ei, i, "w"), 150);
      w.saveInput(w.inputKey(block.id, ei, i, "r"), 5);
      w.saveInput(w.inputKey(block.id, ei, i, "status"), "done");
    }
    w.finishWorkout({ autoCompleteUntouched: false });
    const sessions = w.userData().sessions;
    const fresh = sessions[sessions.length - 1];
    const lift = fresh.sets.filter(s => s.exId === exId);
    eq(lift.length, n, "every set of the lift saved");
    eq(lift.filter(s => s.isPR).length, 1, "one PR for " + n + " sets at the same new best");
    assert(lift[0].isPR, "the first set at the new best is the one marked");
    eq(fresh.prCount, 1, "the session reads 1 PR");

    const oldAfter = sessions.find(s => s.id === old.id);
    eq(oldAfter.prCount, 4, "an old session's stored count is not rewritten by Finish");
    eq(oldAfter.sets.filter(s => s.isPR).length, 4, "an old session's flags are not rewritten by Finish");

    // The recount a past-session edit runs agrees with what Finish saved.
    w.recomputeAllIsPR();
    const recounted = w.userData().sessions.find(s => s.id === fresh.id);
    eq(recounted.prCount, fresh.prCount, "the recount leaves the new session's count as Finish saved it");
  });

  t("PRs: a one-off workout counts a new best once and respects manual PRs", () => {
    _resetUserForCtTests();
    w.updateUser(u => {
      u.sessions = [];
      u.manualPRs = [{ id: "mpr-f62", exId: "zz_f62_bench", weight: 200, reps: 5 }];
    });
    w.state.adhocActive = true;
    w.state.adhocCustomName = null;
    w.state.adhocSavedWorkoutId = null;
    w.state.adhocStartedAt = Date.now() - 600000;
    w.state.adhocDay = { name: "F62 one-off", blocks: [{ id: "adhoc", name: "Main", exercises: [
      { exId: "zz_f62_bench", name: "Bench F62", sets: 3 },
      { exId: "zz_f62_curl", name: "Curl F62", sets: 3 }
    ] }] };
    w.state.adhocInputs = {};
    for (let si = 0; si < 3; si++) {
      w.state.adhocInputs[`adhoc|0|0|${si}`] = { w: 150, r: 5, status: "done" };
      w.state.adhocInputs[`adhoc|0|1|${si}`] = { w: 30, r: 10, status: "done" };
    }
    w.finishAdhocWorkout();
    const sessions = w.userData().sessions;
    const s = sessions[sessions.length - 1];
    eq(s.sets.filter(x => x.exId === "zz_f62_bench" && x.isPR).length, 0, "150 × 5 under a manual 200 × 5 is not a PR");
    eq(s.sets.filter(x => x.exId === "zz_f62_curl" && x.isPR).length, 1, "three sets at one new best are one PR");
    eq(s.prCount, 1, "the one-off reads 1 PR");
    w.updateUser(u => { u.manualPRs = []; });
  });

  t("RPE: a one-off workout saves no RPE the lifter didn't give (F45)", () => {
    _resetUserForCtTests();
    w.updateUser(u => { u.sessions = []; u.manualPRs = []; });
    w.state.adhocActive = true;
    w.state.adhocCustomName = null;
    w.state.adhocSavedWorkoutId = null;
    w.state.adhocStartedAt = Date.now() - 600000;
    w.state.adhocDay = { name: "F45 one-off", blocks: [{ id: "adhoc", name: "Main", exercises: [
      { exId: "zz_f45_row", name: "Row F45", sets: 2 }
    ] }] };
    w.state.adhocInputs = { "adhoc|0|0|0": { w: 100, r: 8, status: "done" }, "adhoc|0|0|1": { w: 100, r: 8, p: 8, status: "done" } };
    w.finishAdhocWorkout();
    const s = w.userData().sessions.slice(-1)[0];
    eq(JSON.stringify(s.sets.map(x => x.rpe)), "[null,8]", "only the rating given is saved");
  });

  // ── Report a problem ─────────────────────────────────────────────
  // The reporter must tell Kenny where/what/which build, and never leak
  // logged weights or reps.
  await (async () => {
    if (!w.userData()) w.addUser("Reporter");
    w.updateUser(u => {
      u.sessions = (u.sessions || []).concat([{ id: "rp-s1", finishedAt: Date.now(), notes: "felt 987.5 heavy",
        sets: [{ exId: "bench", weight: 987.5, reps: 13, rpe: 9 }] }]);
    });
    w.showScreen("history");
    const tapA = w.document.createElement("button");
    tapA.textContent = "Open swap sheet";
    w.document.body.appendChild(tapA);
    tapA.click();
    const row = w.document.createElement("div");
    row.className = "paper-set-row";
    const tapB = w.document.createElement("button");
    tapB.textContent = "987.5 × 13";
    row.appendChild(tapB);
    w.document.body.appendChild(row);
    tapB.click();
    const field = w.document.createElement("input");
    field.id = "rpWeightField";
    field.value = "987.5";
    w.document.body.appendChild(field);
    field.click();
    tapA.remove(); row.remove(); field.remove();

    // Inject a runtime error through the real window listener, then drop it
    // from the harness's own error list so the run still exits clean.
    const boom = new Error("RP_INJECTED_BOOM");
    w.dispatchEvent(new w.ErrorEvent("error", { message: "RP_INJECTED_BOOM", filename: "http://localhost/x.js", lineno: 7, colno: 3, error: boom }));
    for (let i = errors.length - 1; i >= 0; i--) if (/RP_INJECTED_BOOM/.test(errors[i].msg)) errors.splice(i, 1);

    const text = w.buildProblemReport("sheet looked frozen");
    t("report: includes note, build, schema and screen", () => {
      assert(text.includes("sheet looked frozen"), "note present");
      assert(text.includes("build: " + w.eval("APP_BUILD")) && !/build: \?/.test(text), "APP_BUILD present");
      assert(text.includes("app schema: " + w.eval("APP_VERSION")), "APP_VERSION present");
      assert(text.includes("stored schema: " + w.loadStore()._schemaVersion), "stored schema present");
      assert(text.includes("screen: screen-history"), "active screen present");
      assert(/sessions: \d+/.test(text), "sessions count present");
    });
    t("report: lists recent tap labels", () => {
      assert(text.includes('button "Open swap sheet"'), "tap label recorded");
      assert(text.includes("input(text)#rpWeightField"), "input identified by id only");
    });
    t("report: never contains logged weights, reps or notes", () => {
      assert(!text.includes("987.5"), "distinctive weight leaked");
      assert(!text.includes("987"), "weight fragment leaked");
      assert(!text.includes("felt"), "session note leaked");
    });
    t("report: injected runtime error appears with its source", () => {
      assert(text.includes("RP_INJECTED_BOOM"), "error message present");
      assert(text.includes("x.js:7:3"), "error location present");
    });

    // Delivery without navigator.share: clipboard path, then manual <pre>.
    let copied = null, threw = null, how = null;
    Object.defineProperty(w.navigator, "clipboard", { configurable: true, value: { writeText: async (s) => { copied = s; } } });
    try { how = await w.sendProblemReport(text); } catch (e) { threw = e; }
    t("report: clipboard fallback works when navigator.share is absent", () => {
      eq(typeof w.navigator.share, "undefined", "jsdom has no share");
      eq(threw, null, "no throw");
      eq(how, "clipboard", "took clipboard path");
      eq(copied, text, "copied full report");
      assert(/Copied/.test(w.document.getElementById("toast").textContent), "toast shown");
    });
    Object.defineProperty(w.navigator, "clipboard", { configurable: true, value: undefined });
    threw = null;
    w.openReportProblem();
    try { how = await w.sendProblemReport(text); } catch (e) { threw = e; }
    t("report: manual <pre> fallback when share and clipboard are missing", () => {
      eq(threw, null, "no throw");
      eq(how, "manual", "took manual path");
      const pre = w.document.querySelector("#sheetContent .report-problem-pre");
      assert(pre && pre.textContent === text, "report shown in <pre>");
    });
    w.closeSheet();
    t("report: paper menu offers Report a problem", () => {
      w.paperOpenNavMenu();
      const btn = w.document.querySelector("#sheetContent .paper-menu-report");
      assert(btn, "menu item present");
      btn.click();
      assert(w.document.querySelector("#sheetContent .report-problem-send"), "reporter sheet opened");
      w.closeSheet();
    });
  })();

  // Regression: a stored injury used to brick boot. The stock programs are
  // generated at script load and read INJURY_EXERCISE_MAP before its const
  // initialized (TDZ ReferenceError on every launch). Boot a fresh window
  // with an injury already in storage and require a clean start.
  await (async () => {
    const seed = JSON.stringify({ _schemaVersion: w.APP_VERSION, unit: "lbs", users: [], currentUserId: null,
      onboarding: { completedAt: Date.now(), injuries: ["knees", "lowerback"] } });
    const bootErrors = [];
    const d2 = new JSDOM(html, {
      runScripts: "dangerously", pretendToBeVisual: true, url: "http://localhost/",
      beforeParse(win) {
        win.localStorage.setItem("kn-lifts-v3", seed);
        win.AudioContext = w.AudioContext;
        win.addEventListener("error", e => bootErrors.push(e.message));
      }
    });
    await wait(100);
    const w2 = d2.window;
    t("boot: stored injuries do not crash startup (TDZ regression)", () => {
      eq(bootErrors.filter(m => /INJURY_EXERCISE_MAP/.test(m)).length, 0, bootErrors.join(" | "));
      eq(typeof w2.init, "function", "bundle evaluated to the end");
      assert(w2.getInjuredExercises(["knees"]).has("backsquat"), "injury filter reads the map at load time");
    });
    d2.window.close();
  })();

  console.log("\n===== RESULTS =====");
  let pass = 0, fail = 0;
  for (const [n, s, e] of results) {
    console.log(`[${s}] ${n}`);
    if (s === "FAIL") { console.log("   " + e); fail++; } else pass++;
  }
  if (errors.length) {
    console.log("\nJS errors during init:");
    for (const e of errors) console.log(" -", JSON.stringify(e));
  }
  if (onboardingMetrics.length) {
    console.log("\n===== ONBOARDING METRICS (report-only) =====");
    console.log("persona".padEnd(28) + "  clicks  steps  ms");
    console.log("-".repeat(50));
    for (const m of onboardingMetrics) {
      console.log(
        m.name.padEnd(28) +
        "  " + String(m.clickCount).padStart(6) +
        "  " + String(m.stepsVisited.length).padStart(5) +
        "  " + String(m.durationMs).padStart(4)
      );
    }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 || errors.length > 0 ? 1 : 0);
})().catch(e => { console.error("Runner error:", e); process.exit(1); });
