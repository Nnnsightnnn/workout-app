// @ts-check
// ============================================================
// PERSONA SUITE — WebKit, iPhone-sized, lived-in stores
// ============================================================
// Boots the built workout-app.html from realistic stored data (see
// e2e/fixtures/personas.js) and drives the core loop for each persona:
// start today's workout → tick sets → finish → history → switch program →
// reload and confirm everything persisted. Fails on any page error or
// console.error, on the boot rescue screen, or (long-history persona) on
// a blown time budget.
//
// Build first:  node mockups/download-fonts.js   (once; fonts are gitignored)
//               node build.js
// Run:          npx playwright test --project=webkit

const { test, expect } = require("@playwright/test");
const P = require("./fixtures/personas");

// Templates are enumerated from the built app so new ones are covered
// automatically. Read once in Node from the bundle so each template gets
// its own test (parallel workers, isolated failures).
const fs = require("fs");
const TEMPLATE_IDS = (() => {
  const html = fs.readFileSync(P.APP_URL.replace("file://", ""), "utf8");
  const start = html.indexOf("const PROGRAM_TEMPLATES = [");
  const end = html.indexOf("\n];", start);
  if (start < 0 || end < 0) throw new Error("PROGRAM_TEMPLATES not found in workout-app.html — run node build.js");
  return [...html.slice(start, end).matchAll(/\bid:\s*"([^"]+)"/g)].map(m => m[1]);
})();

// Core loop shared by every persona. opts:
//   switchTo     template id to switch to at the end
//   budgets      { bootMs, startMs, finishMs } — enforced when present
//   expectDraft  persona boots mid-workout (no Start button expected)
async function coreLoop(page, errors, opts) {
  // ── Boot health ──
  const health = await P.bootHealth(page);
  expect(health.booted, "app booted").toBe(true);
  expect(health.rescue, "rescue screen shown").toBe(false);
  expect(health.workoutActive, "workout screen active").toBe(true);
  expect(health.blocksRendered, "workout screen rendered content").toBe(true);
  if (opts.budgets) {
    expect(health.bootMs, `boot ${Math.round(health.bootMs)}ms > ${opts.budgets.bootMs}ms`).toBeLessThan(opts.budgets.bootMs);
  }

  await P.ensureTrainingToday(page);
  const before = await page.evaluate(() => ({
    sessions: userData().sessions.length,
    programs: userData().programs.length,
    hadDraft: !!getDraft()
  }));
  expect(before.hadDraft, "draft present at boot").toBe(!!opts.expectDraft);

  // ── Start today's workout ──
  const startMs = await P.startToday(page);
  if (!opts.expectDraft) expect(startMs, "Start button handled").not.toBeNull();
  expect(await page.evaluate(() => !!getDraft()), "draft exists after start").toBe(true);
  if (opts.budgets && startMs != null) {
    expect(startMs, `start ${Math.round(startMs)}ms > ${opts.budgets.startMs}ms`).toBeLessThan(opts.budgets.startMs);
  }

  // ── Tick a few sets ──
  const done = await P.markSetsDone(page, 3);
  expect(done, "sets marked done in draft").toBeGreaterThanOrEqual(3);

  // ── Finish ──
  const fin = await P.finishToday(page);
  expect(fin.sessions, "session saved").toBe(before.sessions + 1);
  expect(await page.evaluate(() => !!getDraft()), "draft cleared after finish").toBe(false);
  const last = await page.evaluate(() => { const s = userData().sessions; const x = s[s.length - 1]; return { sets: x.sets.length, finishedAt: x.finishedAt }; });
  expect(last.sets, "saved session has sets").toBeGreaterThan(0);
  if (opts.budgets) {
    expect(fin.ms, `finish ${Math.round(fin.ms)}ms > ${opts.budgets.finishMs}ms`).toBeLessThan(opts.budgets.finishMs);
  }

  // ── History ──
  await page.evaluate(() => showScreen("history"));
  await expect(page.locator("#screen-history")).toHaveClass(/active/);
  expect(await page.evaluate(() => (document.getElementById("screen-history").textContent || "").trim().length),
    "history rendered").toBeGreaterThan(0);

  // ── Switch program ──
  const switched = await page.evaluate(id => {
    const tpl = PROGRAM_TEMPLATES.find(t => t.id === id);
    applyProgramSwitch(tpl, tpl.minWeeks || 8, tpl.daysPerWeek || 3);
    return { templateId: activeProgram().templateId, programs: userData().programs.length };
  }, opts.switchTo);
  expect(switched.templateId).toBe(opts.switchTo);
  expect(switched.programs).toBe(before.programs + 1);

  // ── Reload: everything persisted ──
  await page.reload();
  await P.waitForBoot(page);
  const after = await page.evaluate(() => ({
    sessions: userData().sessions.length,
    programs: userData().programs.length,
    templateId: activeProgram().templateId,
    rescue: !!document.getElementById("knRescue")
  }));
  expect(after).toEqual({
    sessions: before.sessions + 1,
    programs: before.programs + 1,
    templateId: opts.switchTo,
    rescue: false
  });

  expect(errors, "page errors / console.error").toEqual([]);
  return { startMs, finishMs: fin.ms, bootMs: health.bootMs, finishVia: fin.via };
}

// Independent tests: let both workers share the file.
test.describe.configure({ mode: "parallel" });

// Contrast of every visible text line inside a root element against the
// colours composited behind it (WCAG: 3:1 for large text, else 4.5:1).
// Animations are finished first so a fade-in isn't read as faint ink.
// Background images (gradients) are not composited: text on one is measured
// against the colour beneath it, so keep paper surfaces flat.
// Lines inside `skipSel` are not checked.
const unreadableIn = (page, rootSel, skipSel) => page.evaluate(([rootSel, skipSel]) => {
  document.getAnimations().forEach(a => { try { a.finish(); } catch (e) {} });
  const parse = s => {
    const m = /rgba?\(([^)]+)\)/.exec(s || "");
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const over = (t, b) => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 });
  const lum = c => {
    const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const out = [];
  const root = document.querySelector(rootSel);
  if (!root) return ["no " + rootSel];
  for (const el of root.querySelectorAll("*")) {
    const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("").trim();
    if (!own || !/[A-Za-z0-9]/.test(own)) continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (!r.width || !r.height || cs.visibility === "hidden") continue;
    if (skipSel && el.closest(skipSel)) continue;
    const chain = [];
    for (let e = el; e; e = e.parentElement) chain.push(e);
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    let opacity = 1;
    for (let i = chain.length - 1; i >= 0; i--) {
      const s = getComputedStyle(chain[i]);
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) bg = over(c, bg);
      opacity *= parseFloat(s.opacity);
    }
    const fg = parse(cs.color);
    fg.a *= opacity;
    const ink = over(fg, bg);
    const L1 = lum(ink), L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
    if (ratio < (large ? 3 : 4.5)) out.push(`${own.slice(0, 40)} (${ratio.toFixed(2)}:1)`);
  }
  return out;
}, [rootSel, skipSel || null]);
// "Don't show me this again" is deliberately quiet; it is not a step.
const obUnreadable = page => unreadableIn(page, "#onboardingOverlay", ".ob-dismiss-btn");

test.describe("personas", () => {
  test("fresh first-run: onboarding shows, then the core loop works", async ({ page }) => {
    const errors = await P.instrument(page);
    await P.openFresh(page);
    const h = await page.evaluate(() => ({ booted: window.__knBooted === true, rescue: !!document.getElementById("knRescue") }));
    expect(h).toEqual({ booted: true, rescue: false });
    await expect(page.locator("#onboardingOverlay")).toHaveClass(/active/);
    expect(errors).toEqual([]);

    // Skip onboarding → first-run "who's training?" sheet → create a user.
    await page.evaluate(() => document.getElementById("obDismissBtn").click());
    await expect(page.locator("#onboardingOverlay")).not.toHaveClass(/active/);
    await page.locator("#newUserName").fill("Fresh");
    await page.evaluate(() => {
      document.querySelector('.tpl-option[data-tpl="ss3"]').click();
      document.getElementById("saveAddBtn").click();
    });
    await expect(page.locator("#userChipName")).toHaveText("Fresh");
    await page.evaluate(() => { const s = loadStore(); s.tutorialState.completedAt = Date.now(); saveStore(s); });

    await coreLoop(page, errors, { switchTo: "ppl3" });
  });

  for (const persona of P.PERSONAS) {
    test(persona.title, async ({ page }) => {
      test.setTimeout(90_000);
      const errors = await P.instrument(page);
      await persona.build(page);
      if (persona.darkMode) {
        await expect(page.locator("body")).toHaveAttribute("data-paper-mode", "dark");
      }
      if (persona.sessionsAtBoot) {
        expect(await page.evaluate(() => userData().sessions.length)).toBe(persona.sessionsAtBoot);
      }
      if (persona.id === "injured") {
        expect(await page.evaluate(() => loadStore().onboarding.injuries)).toEqual(["knees", "lowerback", "shoulders"]);
      }
      const r = await coreLoop(page, errors, {
        switchTo: "beginner3",
        budgets: persona.budgets,
        expectDraft: !!persona.draftAtBoot
      });
      if (persona.budgets) {
        const line = `boot ${Math.round(r.bootMs)}ms · start ${Math.round(r.startMs)}ms · finish ${Math.round(r.finishMs)}ms (via ${r.finishVia})`;
        test.info().annotations.push({ type: "timing", description: line });
        console.log(`[${persona.id}] ${line}`);
      }
    });
  }

  // Regression (2026-11-12): in focus view, logging the last set of one
  // block turned the stamp into Finish ("workout complete · 4/28"), and that
  // Finish saved every untouched set of the day as lifted. Real taps only:
  // the stamp must lead on to the next block with sets left, and nothing is
  // saved until the whole day is done or the lifter chooses Save & exit.
  test("focus view: finishing one block leads on to the next and saves nothing", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "Focus", templateId: "upperlower4" });
    await P.startToday(page);
    const plan = await page.evaluate(() => {
      const day = getCurrentDay();
      const open = day.blocks.map((b, i) => i).filter(i => calcBlockProgress(day.blocks[i]).total > 0);
      state.workoutView = "focus";
      state.focusBlockIdx = open[0];
      state.focusExIdx = 0;
      renderWorkoutScreen();
      return { open, sets: calcBlockProgress(day.blocks[open[0]]).total, sessions: userData().sessions.length };
    });
    expect(plan.open.length, "day has at least two blocks with sets").toBeGreaterThan(1);

    const stamp = page.locator(".paper-focus-view .paper-action-log");
    for (let i = 1; i <= plan.sets; i++) {
      await expect(stamp).toBeEnabled();
      await stamp.tap();
      await page.waitForFunction(a => calcBlockProgress(getCurrentDay().blocks[a.bi]).done >= a.want,
        { bi: plan.open[0], want: i });
    }

    await expect(stamp).toBeEnabled();
    await expect(stamp, "Finish offered with one block done").not.toHaveClass(/paper-action-finish/);
    await expect(page.locator(".paper-focus-view .paper-action-edit-label")).not.toContainText(/workout complete/i);
    await stamp.tap();
    await page.waitForFunction(bi => state.focusBlockIdx === bi, plan.open[1]);
    const after = await page.evaluate(() => ({ sessions: userData().sessions.length, draft: !!getDraft(), view: state.workoutView }));
    expect(after, "no session saved; still in the workout, on the next block").toEqual({ sessions: plan.sessions, draft: true, view: "focus" });
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-12-27, F84): the plan ("4 × 6 · 2-0-1-0") sat beside the
  // lift's name and was printed through it on every working lift, in both
  // views, and the tempo was a bare code. Reads where the letters fall, not
  // the layout boxes: a hand font's line box is far taller than its letters.
  test("working lifts: the plan never runs into the name or the icons, and the tempo is in words", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "Tempo", templateId: "upperlower4" });
    await P.startToday(page);
    const read = (exSel, cls) => page.evaluate(([exSel, cls]) => {
      const letters = el => {
        const r = document.createRange(); r.selectNodeContents(el);
        const h = parseFloat(getComputedStyle(el).fontSize) * 0.4;
        return [...r.getClientRects()].map(q => { const m = (q.top + q.bottom) / 2; return { l: q.left, r: q.right, t: m - h, b: m + h }; });
      };
      return [...document.querySelectorAll(exSel)].map(e => {
        const name = e.querySelector(`.${cls}-name`), plan = e.querySelector(`.${cls}-target`);
        const icon = e.querySelector(".paper-ex-edit").getBoundingClientRect();
        const a = letters(name), b = letters(plan), pencil = icon.left + 12; // the glyph sits inside a 52px touch area
        return { name: name.textContent, plan: plan.textContent.trim(), tempo: (e.querySelector(".paper-ex-tempo") || {}).textContent || null,
          crosses: a.some(x => b.some(y => x.l < y.r - 1 && y.l < x.r - 1 && x.t < y.b && y.t < x.b)),
          underIcon: [...a, ...b].some(x => x.r > pencil + 1) };
      });
    }, [exSel, cls]);
    const check = (lifts, where) => {
      expect(lifts.length, `${where}: lifts drawn`).toBeGreaterThan(0);
      expect(lifts.filter(l => l.crosses).map(l => l.name), `${where}: plan printed through the name`).toEqual([]);
      expect(lifts.filter(l => l.underIcon).map(l => l.name), `${where}: name or plan under the pencil`).toEqual([]);
      expect(lifts.filter(l => /\d-\d-[\dX]-\d|X-0-X/.test(l.plan)).map(l => l.plan), `${where}: a bare tempo code`).toEqual([]);
    };
    const list = await read(".paper-chapters-view .paper-exercise", "paper-ex");
    check(list, "list");
    expect(list.filter(l => /^(lower|every rep)/.test(l.tempo || "")).length, "list: lifts that say their tempo").toBeGreaterThan(0);
    // Every block in focus view.
    const blocks = await page.evaluate(() => getCurrentDay().blocks.map((b, i) => i).filter(i => calcBlockProgress(getCurrentDay().blocks[i]).total > 0));
    for (const bi of blocks) {
      await page.evaluate(i => { state.workoutView = "focus"; state.focusBlockIdx = i; state.focusExIdx = 0; renderWorkoutScreen(); }, bi);
      await expect(page.locator(".paper-focus-view .paper-focus-exercise").first()).toBeVisible();
      check(await read(".paper-focus-view .paper-focus-exercise", "paper-focus-ex"), `focus, block ${bi}`);
    }
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-11-17): with a block done in focus view, the bar kept a
  // live weight stepper and Swap aimed at that block's first set, already
  // logged. A "+" meant for the next lift rewrote it (walked: Back Squat
  // lifted at 135 saved as 140 and flagged a PR). Real taps: log a block led
  // by a weighted lift; then nothing on the bar can change those sets, and
  // the stamp still holds the bar's right edge.
  test("focus view: a finished block's logged sets can't be changed from the bar", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "Stepper", templateId: "upperlower4" });
    await P.startToday(page);
    const plan = await page.evaluate(() => {
      const day = getCurrentDay();
      const bwLed = b => { const e = b.exercises[0]; return !!((LIB_BY_ID[e.exId] || e).bodyweight); };
      const bi = day.blocks.findIndex(b => calcBlockProgress(b).total > 0 && !bwLed(b));
      state.workoutView = "focus";
      state.focusBlockIdx = bi;
      state.focusExIdx = 0;
      renderWorkoutScreen();
      const b = day.blocks[bi];
      return { bi, id: b && b.id, sets: b ? calcBlockProgress(b).total : 0 };
    });
    expect(plan.bi, "day has a block led by a weighted lift").toBeGreaterThan(-1);

    const bar = page.locator(".paper-focus-view .paper-action-bar");
    await expect(bar.locator(".pa-weight-plus"), "stepper while the block has a set to log").toBeVisible();
    const stamp = bar.locator(".paper-action-log");
    for (let i = 1; i <= plan.sets; i++) {
      await expect(stamp).toBeEnabled();
      await stamp.tap();
      await page.waitForFunction(a => calcBlockProgress(getCurrentDay().blocks[a.bi]).done >= a.want,
        { bi: plan.bi, want: i });
    }
    await expect(stamp, "the stamp leads on to the next block").toHaveClass(/paper-action-next/);

    // What a lifter would press for the next lift's weight, if it were there.
    const plus = bar.locator(".pa-weight-plus");
    if (await plus.count()) await plus.tap();
    const w = await page.evaluate(id => getInput(inputKey(id, 0, 0, "w"), null), plan.id);
    expect(w, "a + on the finished block rewrote its logged set 1").toBeNull();
    await expect(bar.locator(".paper-action-weight"), "weight cell on a finished block").toHaveCount(0);
    await expect(bar.locator(".paper-action-swap"), "Swap on a finished block").toHaveCount(0);

    const s = await stamp.boundingBox();
    const b = await bar.boundingBox();
    expect(s && b && (b.x + b.width) - (s.x + s.width) < 30, "stamp holds the bar's right edge").toBe(true);
    expect(s.y + s.height <= 844, "stamp wholly in view").toBe(true);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-11-22): in list view the bar said only "set 1 of 4" and
  // the list never moved, so after Start and after every log the set being
  // logged sat under the bar or below the fold (walked: 0 of 10 on screen;
  // Back Squat logged with the finished Row warm-up showing). Real taps: after
  // each log the active set is wholly in view above the bar and the bar names
  // its lift; a "+" on the weight leaves the page where it was.
  test("list view: the set being logged is on screen and the bar names its lift", async ({ page }) => {
    test.setTimeout(90_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "Follow", templateId: "upperlower4" });
    await P.startToday(page);
    const bar = page.locator(".paper-chapters-view .paper-action-bar");
    const stamp = bar.locator(".paper-action-log");
    const inView = () => page.evaluate(() => {
      const row = document.querySelector(".paper-chapters-view .paper-focus-active-set");
      const b = document.querySelector(".paper-chapters-view .paper-action-bar");
      if (!row || !b) return { ok: false, why: "no active row or bar" };
      // The list redraws about 320ms after Log set (L-017), and until then the
      // old highlight stands. Wait for the row the data says is active, so a
      // + tapped inside that gap isn't blamed for the follow the redraw makes.
      const a = paperFindDayActiveSet(getCurrentDay());
      const exEl = row.closest(".paper-exercise"), blEl = row.closest(".paper-block");
      if (+blEl.dataset.bi !== a.bi || +exEl.dataset.ei !== a.exIdx || +row.dataset.setIdx !== a.setIdx) return { ok: false, why: "redraw pending" };
      const r = row.getBoundingClientRect();
      const ex = exEl.querySelector(".paper-ex-name").textContent.trim();
      const lift = (b.querySelector(".pa-label-lift") || {}).textContent || "";
      return { ok: r.top >= 0 && r.bottom <= b.getBoundingClientRect().top, named: lift === ex, ex, lift };
    });
    const settledScrollY = async () => {
      let prev = null, y = await page.evaluate(() => scrollY);
      for (let i = 0; i < 20 && y !== prev; i++) {
        prev = y;
        await page.waitForTimeout(150);
        y = await page.evaluate(() => scrollY);
      }
      return y;
    };

    let weighted = false;
    const misnamed = [];
    for (let i = 0; i < 10; i++) {
      await expect.poll(async () => (await inView()).ok, { message: `set ${i + 1} on screen above the bar` }).toBe(true);
      const v = await inView();
      if (!v.named) misnamed.push(`set ${i + 1}: row ${v.ex}, bar "${v.lift}"`);
      if (!weighted && await bar.locator(".pa-weight-plus").count()) {
        weighted = true;
        // The follow scrolls smoothly, and the row reads as in view before
        // the scroll ends; on a loaded runner it was still moving when y was
        // read (1145, then 1195). Measure only a page at rest.
        const y = await settledScrollY();
        await bar.locator(".pa-weight-plus").tap();
        await page.waitForTimeout(400);
        expect(await settledScrollY(), "a + on the weight moved the page").toBe(y);
      }
      const done = await page.evaluate(() => Object.values(getDraft().inputs).filter(x => x === "done").length);
      await expect(stamp).toBeEnabled();
      await stamp.tap();
      await page.waitForFunction(n => Object.values(getDraft().inputs).filter(x => x === "done").length > n, done);
    }
    expect(weighted, "walk reached a weighted lift").toBe(true);
    expect(misnamed, "the bar didn't name the lift being logged").toEqual([]);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-11-24, Director F5): sets prefilled last session's reps
  // whatever the plan said, so in a week where the plan moved a lift's reps,
  // following the lead logged last week's number (walked: plan 4 x 6, every
  // row and the bar 135 x 8, saved 135 x 8). And the heavier weight the app
  // computes after a clean session was never drawn in paper. Real taps: the
  // first working lift reads the plan's reps in its rows and the bar, Apply on
  // the progression line takes the next weight, and the saved set is
  // that weight at the plan's reps.
  test("list view: the first working set starts at the plan's reps, and Apply takes the next weight", async ({ page }) => {
    test.setTimeout(90_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "PlanReps", templateId: "upperlower4" });
    // One clean past session of today's first weighted lift, at the plan's
    // reps + 2. Its dayId matches no program day, so today's day doesn't move.
    const target = await page.evaluate(() => {
      const day = getCurrentDay();
      const blk = day.blocks.find(b => b.exercises.length && !b.exercises[0].isWarmup
        && !(LIB_BY_ID[b.exercises[0].exId] || b.exercises[0]).bodyweight && Number(b.exercises[0].reps) > 0);
      const ex = blk.exercises[0];
      const t0 = Date.now() - 2 * 86400000;
      updateUser(u => {
        u.sessions.push({ id: "s-" + t0, dayId: "e2e-history", dayName: "History", startedAt: t0, finishedAt: t0 + 3600000,
          duration: 3600, volume: 0, prCount: 0, feedback: {},
          sets: Array.from({ length: ex.sets }, (_, i) => ({ exId: ex.exId || ex.name, exName: ex.name, muscles: [],
            setIdx: i + 1, weight: 135, reps: Number(ex.reps) + 2, rpe: 7, bodyweight: false, isPR: false })) });
      });
      return { name: ex.name, exId: ex.exId || ex.name, plan: Number(ex.reps), dayId: day.id };
    });
    await page.reload();
    await P.waitForBoot(page);
    expect(await page.evaluate(() => getCurrentDay().id), "today's day after planting history").toBe(target.dayId);
    await P.startToday(page);

    const bar = page.locator(".paper-chapters-view .paper-action-bar");
    const stamp = bar.locator(".paper-action-log");
    // The highlighted set, as "lift#set". Log set records the set at once and
    // redraws the list about 320ms later; the new list gets its highlight on
    // the next animation frame, so for a moment no row is highlighted (12ms
    // on a Mac, far longer on a cold CI runner). The first version of this
    // test took that gap for "the highlight moved", tapped again with a log
    // still pending, and ran one set ahead (deploy run 45357657889). Wait for
    // exactly one more logged set, then for a highlight that is there and new.
    const activeKey = () => page.evaluate(() => {
      const row = document.querySelector(".paper-chapters-view .paper-focus-active-set");
      return row ? row.closest(".paper-exercise").querySelector(".paper-ex-name").textContent.trim() + "#" + row.dataset.setIdx : null;
    });
    const doneCount = () => page.evaluate(() => Object.values(getDraft().inputs).filter(x => x === "done").length);
    const activeLift = async () => ((await activeKey()) || "").split("#")[0];
    let taps = 0;
    const logAndSettle = async () => {
      const k = await activeKey();
      const n = await doneCount();
      await stamp.tap();
      taps++;
      await expect.poll(doneCount, { message: `the tap after ${k} logged one set` }).toBe(n + 1);
      await expect.poll(async () => { const x = await activeKey(); return x !== null && x !== k; },
        { message: `the highlight moved on from ${k}` }).toBe(true);
    };
    await expect.poll(activeKey, { message: "a set is highlighted after Start" }).not.toBeNull();
    for (let i = 0; i < 20 && (await activeLift()) !== target.name; i++) await logAndSettle();
    expect(await activeLift(), "the lead reached the first working lift").toBe(target.name);
    expect(await activeKey(), "the lift's first set is the one up").toBe(`${target.name}#0`);
    await page.waitForTimeout(400); // a stray second log would land by now
    expect(await doneCount(), `${taps} taps on Log set, one set each`).toBe(taps);

    const lift = page.locator(".paper-chapters-view .paper-exercise").filter({ has: page.locator(".paper-focus-active-set") });
    const activeRow = lift.locator(".paper-focus-active-set");
    await expect(activeRow.locator(".paper-set-reps")).toHaveText(`${target.plan} reps`);
    await expect(bar.locator(".pa-label-reps")).toHaveText(`${target.plan} reps`);
    const line = lift.locator(".lp-hint-chip");
    await expect(line).toBeVisible();
    await expect(line).toContainText("140 lb");
    await expect(line).toContainText("last time");
    // The rows keep their place when the offer goes, on Apply and on the log
    // after it (F87): they used to jump up 49px, putting set 2 under a thumb
    // still on set 1.
    const target0 = page.locator(".paper-chapters-view .paper-exercise").filter({ has: page.locator(".lp-hint-chip") }).first();
    const firstRowOffset = () => target0.evaluate(el =>
      Math.round(el.querySelector(".paper-set-row").getBoundingClientRect().top - el.getBoundingClientRect().top));
    const offset = await firstRowOffset();
    await line.locator(".lp-hint-apply").tap();
    await expect(activeRow.locator(".paper-set-weight")).toHaveText("140 lb");
    await expect(line).toBeHidden();
    expect(await firstRowOffset(), "set 1's place after Apply").toBe(offset);

    await logAndSettle();
    expect(await firstRowOffset(), "set 1's place after logging it").toBe(offset);
    await bar.locator(".paper-action-exit").tap();
    await page.locator("#exitWorkoutConfirm").tap();
    await page.waitForFunction(() => !getDraft());
    const saved = await page.evaluate(id => userData().sessions.slice(-1)[0].sets
      .filter(x => x.exId === id).map(x => x.weight + " x " + x.reps), target.exId);
    expect(saved, "the saved set").toEqual([`140 x ${target.plan}`]);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-11-26, Director F46): on a phone a tap on a set's weight,
  // reps or RPE opened the inline editor on touchend, and the browser's
  // follow-up click landed on the editor's own backdrop and closed it about
  // 4ms later. Mouse clicks worked, so no check saw it, and the next tap on
  // Log set recorded the planned reps. Real touches: the editor opens and
  // stays open, a pick closes it and keeps the value, the + stepper keeps it
  // open until a tap beside it.
  test("list view: a touch on a set's reps or weight opens its editor, and the pick is kept", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "RowTap", templateId: "upperlower4" });
    await P.startToday(page);
    const target = await page.evaluate(() => {
      const day = getCurrentDay();
      const blk = day.blocks.find(b => b.exercises.length && !b.exercises[0].isWarmup
        && !(LIB_BY_ID[b.exercises[0].exId] || b.exercises[0]).bodyweight && Number(b.exercises[0].reps) > 0);
      return { name: blk.exercises[0].name, blockId: blk.id, plan: Number(blk.exercises[0].reps) };
    });
    const pick = target.plan - 1;
    const input = field => page.evaluate(([b, f]) => getInput(inputKey(b, 0, 0, f), null), [target.blockId, field]);
    const row = () => page.locator(".paper-chapters-view .paper-exercise")
      .filter({ has: page.locator(".paper-ex-name", { hasText: target.name }) }).locator(".paper-set-row").first();
    const popover = page.locator(".inline-edit-popover");

    await row().locator('[data-field="r"]').scrollIntoViewIfNeeded();
    await row().locator('[data-field="r"]').tap();
    await expect(popover, "the reps editor opens on a touch").toBeVisible();
    await page.waitForTimeout(300); // the old follow-up click closed it within ~4ms
    await expect(popover, "and is still open").toBeVisible();
    await popover.locator(".inline-edit-pill", { hasText: new RegExp(`^${pick}$`) }).tap();
    await expect(popover, "a pick closes the editor").toHaveCount(0);
    await expect(row().locator(".paper-set-reps")).toHaveText(`${pick} reps`);
    expect(await input("r"), "set 1's reps").toBe(pick);

    const w0 = parseFloat(await row().locator(".paper-set-weight").textContent());
    await row().locator('[data-field="w"]').tap();
    await page.waitForTimeout(300);
    await expect(popover, "the weight editor is open 300ms after the touch").toBeVisible();
    await popover.locator(".inline-edit-stepper").last().tap();
    await expect(popover, "the + stepper leaves it open").toBeVisible();
    // A thumb beside the editor closes it: the top or bottom edge, whichever
    // the popover isn't on.
    const box = await popover.boundingBox();
    await page.touchscreen.tap(20, box.y > 120 ? 40 : 800);
    await expect(popover, "a touch beside the editor closes it").toHaveCount(0);
    await expect(row().locator(".paper-set-weight")).toHaveText(`${w0 + 5} lb`);
    expect(await input("w"), "set 1's weight").toBe(w0 + 5);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-12-24, Director F51): the bar had no way to change reps.
  // Real touches: miss the plan by two, say so from the bar, log, and the set
  // is saved at the reps lifted. The picker opens clear of the bar, which
  // names the set, and the control is big enough for a thumb. Then (2027-01-02,
  // F90) the plan's "Heavier. Fewer reps." is off the page, since the set just
  // missed, and the rows haven't moved under the thumb.
  test("list view: a missed set's reps are changed from the bar in one pick", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "BarReps", templateId: "upperlower4" });
    // The note a beginner's week 3 carries, on today's loaded lifts.
    await page.evaluate(() => {
      const id = getCurrentDay().id;
      updateActiveProgram(p => p.program.find(d => d.id === id).blocks.forEach(b => {
        if (b.type !== "warmup") b.exercises.forEach(ex => { ex.notes = "Heavier. Fewer reps. Focus on form."; });
      }));
    });
    await page.reload();
    await P.waitForBoot(page);
    await P.startToday(page);
    // Log set through the warm-up until a loaded lift done for reps is up.
    const active = () => page.evaluate(() => {
      const day = getCurrentDay(), a = paperFindDayActiveSet(day);
      const blk = day.blocks[a.bi], ex = blk.exercises[a.exIdx], lib = LIB_BY_ID[ex.exId] || ex;
      const row = document.querySelector(".paper-focus-active-set");
      const up = !!row && row.closest(".paper-exercise").querySelector(".paper-ex-name").textContent.trim() === ex.name
        && Number(row.dataset.setIdx) === a.setIdx && !document.querySelector(".paper-action-log").disabled;
      return { up, ready: !lib.bodyweight && !ex.isTime && !ex.isDistance, key: [blk.id, a.exIdx, a.setIdx].join("|"),
        plan: Number(ex.reps), exId: ex.exId || ex.name };
    });
    await expect.poll(async () => (await active()).up, { message: "a set is up after Start" }).toBe(true);
    let a = await active();
    for (let i = 0; i < 20 && !a.ready; i++) {
      const was = a.key;
      await page.locator(".paper-action-log").tap();
      await expect.poll(async () => { const x = await active(); return x.up && x.key !== was; },
        { message: `the set after ${was} is up` }).toBe(true);
      a = await active();
    }
    expect(a.ready, "a loaded lift is up").toBe(true);
    let y = -1;
    await expect.poll(async () => { const was = y; y = await page.evaluate(() => scrollY); return was === y; },
      { message: "the page is at rest", intervals: [150] }).toBe(true);

    const btn = page.locator(".paper-action-bar .pa-reps-btn");
    await expect(btn).toHaveText(`${a.plan} reps`);
    // The touch area, box and all, is 44px tall and stays off the weight's − and +.
    const reach = await btn.evaluate(el => {
      const r = el.getBoundingClientRect(), x = r.left + r.width / 2, c = r.top + r.height / 2;
      const hits = dy => document.elementFromPoint(x, c + dy) === el;
      return { up: hits(-21), down: hits(21), plus: document.querySelector(".pa-weight-plus").getBoundingClientRect().top - (c + 22) };
    });
    expect(reach.up && reach.down, "a thumb 21px above or below the middle still lands on it").toBe(true);
    expect(reach.plus, "and it ends above the weight's +").toBeGreaterThan(0);

    await btn.tap();
    const popover = page.locator(".inline-edit-popover");
    await page.waitForTimeout(300);
    await expect(popover, "the picker is open 300ms after the touch").toBeVisible();
    const pop = await popover.boundingBox();
    const label = await page.locator(".paper-action-bar .pa-label-lift").boundingBox();
    expect(pop.y, "the picker is on screen").toBeGreaterThanOrEqual(0);
    expect(pop.y + pop.height, "and leaves the bar's lift, reps and set in view").toBeLessThan(label.y);
    const lift = page.locator(".paper-chapters-view .paper-exercise").filter({ has: page.locator(".paper-focus-active-set") });
    const look = () => lift.evaluate(el => {
      const w = document.createTreeWalker(el.querySelector(".paper-ex-note-wrap"), NodeFilter.SHOW_TEXT);
      let note = "";
      while (w.nextNode()) if (getComputedStyle(w.currentNode.parentElement).visibility !== "hidden") note += w.currentNode.data;
      return { note: note.replace(/\s+/g, " ").trim(),
        row1: Math.round(el.querySelector(".paper-set-row").getBoundingClientRect().top - el.getBoundingClientRect().top) };
    });
    const before = await look();
    expect(before.note, "the plan's note before the set").toBe("Heavier. Fewer reps. Focus on form.");
    const pick = a.plan - 2;
    await popover.locator(".inline-edit-pill", { hasText: new RegExp(`^${pick}$`) }).tap();
    await expect(popover, "one pick closes it").toHaveCount(0);
    await expect(btn).toHaveText(`${pick} reps`);
    await page.locator(".paper-action-log").tap();
    await expect.poll(async () => { const x = await active(); return x.up && x.key !== a.key; },
      { message: "the next set is up" }).toBe(true);
    expect(await look(), "after a short set: the form cue only, and set 1 where it was")
      .toEqual({ note: "Focus on form.", row1: before.row1 });
    await page.locator(".paper-action-exit").tap();
    await page.locator("#exitWorkoutConfirm").tap();
    await page.waitForFunction(() => !getDraft());
    const saved = await page.evaluate(id => userData().sessions.slice(-1)[0].sets
      .filter(x => x.exId === id).map(x => x.reps), a.exId);
    expect(saved, "the saved set").toEqual([pick]);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-12-17, Director F45): every row read "RPE 7" before a
  // set was lifted, a touch on the 7 opened the reps editor ("Reps", 8) with
  // the MENU note drawn over its +, and Save and end stored 7 on every set
  // though the lifter never chose one. Real touches: the row reads "—", a
  // touch opens an RPE picker with nothing on top of it, a pick of 8 is kept,
  // and only that set is saved with an RPE.
  test("list view: RPE reads — until the lifter rates a set, and only their rating is saved", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "RpeTouch", templateId: "upperlower4" });
    await P.startToday(page);
    const target = await page.evaluate(() => {
      const day = getCurrentDay();
      const blk = day.blocks.find(b => b.exercises.length && !b.exercises[0].isWarmup
        && !(LIB_BY_ID[b.exercises[0].exId] || b.exercises[0]).bodyweight && Number(b.exercises[0].reps) > 0);
      return { name: blk.exercises[0].name, exId: blk.exercises[0].exId, blockId: blk.id };
    });
    const row = () => page.locator(".paper-chapters-view .paper-exercise")
      .filter({ has: page.locator(".paper-ex-name", { hasText: target.name }) }).locator(".paper-set-row").first();
    const rpe = () => row().locator('[data-field="p"]');
    const popover = page.locator(".inline-edit-popover");

    expect(await page.locator(".paper-chapters-view .paper-set-rpe-val").filter({ hasText: /^7$/ }).count(),
      "rows reading RPE 7 before anything was rated").toBe(0);
    // Put the set where a lifter meets it after the warm-up, near the top, so
    // the editor opens under the MENU note's corner.
    await page.evaluate(n => {
      const el = [...document.querySelectorAll(".paper-chapters-view .paper-exercise")]
        .find(e => e.querySelector(".paper-ex-name").textContent.trim() === n).querySelector(".paper-set-row");
      window.scrollBy({ top: el.getBoundingClientRect().top - 260, behavior: "instant" });
    }, target.name);
    await expect.poll(() => row().evaluate(el => Math.round(el.getBoundingClientRect().top)), "set 1 near the top").toBeLessThan(330);
    await expect(rpe(), "an unrated set").toHaveText("—");
    await rpe().tap();
    await expect(popover, "a touch on the RPE opens an editor").toBeVisible();
    await expect(popover.locator(".inline-edit-label"), "for RPE, not reps").toHaveText("RPE");
    await expect(popover.locator(".inline-edit-value"), "blank until the lifter picks").toHaveText("—");
    await page.waitForTimeout(250); // the popover scales in
    // Sample a 6 x 6 grid across the editor: every point must land on it.
    const covered = await page.evaluate(() => {
      const pop = document.querySelector(".inline-edit-popover");
      const b = pop.getBoundingClientRect();
      const out = [];
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
        const x = b.x + 4 + (b.width - 8) * i / 5, y = b.y + 4 + (b.height - 8) * j / 5;
        const hit = document.elementFromPoint(x, y);
        if (!hit || !pop.contains(hit)) out.push(`${Math.round(x)},${Math.round(y)} ${hit ? String(hit.className || hit.tagName).slice(0, 30) : "none"}`);
      }
      return out;
    });
    expect(covered, "points on the editor with something drawn on top").toEqual([]);
    await popover.locator(".inline-edit-pill", { hasText: /^8$/ }).tap();
    await expect(popover, "a pick closes the editor").toHaveCount(0);
    await expect(rpe()).toHaveText("8");
    expect(await page.evaluate(b => getInput(inputKey(b, 0, 0, "p"), null), target.blockId), "set 1's RPE").toBe(8);

    // Follow the lead with Log set (warm-ups, nothing rated) until that set
    // is logged, one log per tap, then end the session.
    const doneCount = () => page.evaluate(() => Object.entries(getDraft().inputs)
      .filter(([k, v]) => k.endsWith("|status") && v === "done").length);
    const targetDone = () => page.evaluate(b => getInput(inputKey(b, 0, 0, "status"), null) === "done", target.blockId);
    let logs = 0;
    while (!(await targetDone()) && logs < 15) {
      const n = await doneCount();
      await page.locator(".paper-action-bar .paper-action-log").tap();
      await page.waitForFunction(m => Object.entries(getDraft().inputs)
        .filter(([k, v]) => k.endsWith("|status") && v === "done").length === m + 1, n);
      logs++;
    }
    expect(await targetDone(), "the rated set is logged").toBe(true);
    await page.locator(".paper-action-bar .paper-action-exit").tap();
    await page.locator("#exitWorkoutConfirm").tap();
    await page.waitForFunction(() => !getDraft());
    const saved = await page.evaluate(() => userData().sessions.slice(-1)[0].sets.map(x => ({ exId: x.exId, rpe: x.rpe })));
    expect(saved.length, "one set saved per Log set").toBe(logs);
    expect(saved.filter(x => x.exId === target.exId).map(x => x.rpe), "the rated set").toEqual([8]);
    expect(saved.filter(x => x.exId !== target.exId).every(x => x.rpe == null), "every unrated set saved with no RPE").toBe(true);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-12-20, Director F82): a set's box ticked on a passive
  // touchend that couldn't cancel the browser's follow-up click. The tick
  // redrew the list and the click landed on whatever box was then under the
  // finger: the same set's fresh box (tick, then untick, so the touch looked
  // dead) or, once the rows had moved up, the next set's (a set not yet
  // lifted). Four real touches on a lift's four boxes left two ticked, and
  // Save and end saved two. Each touch must tick exactly its own set.
  test("list view: a touch on each set's box ticks exactly that set, and every one is saved", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "BoxTouch", templateId: "upperlower4" });
    await P.startToday(page);
    const target = await page.evaluate(() => {
      const day = getCurrentDay();
      const blk = day.blocks.find(b => b.exercises.length && !b.exercises[0].isWarmup
        && !(LIB_BY_ID[b.exercises[0].exId] || b.exercises[0]).bodyweight && Number(b.exercises[0].reps) > 0);
      return { name: blk.exercises[0].name, exId: blk.exercises[0].exId, blockId: blk.id, sets: blk.exercises[0].sets };
    });
    expect(target.sets, "the lift has sets to tick").toBeGreaterThan(1);
    const boxes = () => page.locator(".paper-chapters-view .paper-exercise")
      .filter({ has: page.locator(".paper-ex-name", { hasText: target.name }) }).locator(".paper-set-row .paper-set-box");
    const ticked = () => page.evaluate(([b, n]) => Array.from({ length: n }, (_, i) => i)
      .filter(i => getInput(inputKey(b, 0, i, "status"), null) === "done").map(i => i + 1), [target.blockId, target.sets]);
    // The page holds still across 150ms before a box is read or touched, so
    // a follow scroll can't move it mid-touch (LESSONS L-016).
    const settle = () => expect.poll(async () => {
      const a = await page.evaluate(() => scrollY);
      await page.waitForTimeout(150);
      return a === await page.evaluate(() => scrollY);
    }, "the page at rest").toBe(true);

    for (let n = 1; n <= target.sets; n++) {
      // Bring the box above the bar, as a lifter's scroll would.
      await page.evaluate(([name, i]) => {
        const ex = [...document.querySelectorAll(".paper-chapters-view .paper-exercise")]
          .find(e => e.querySelector(".paper-ex-name").textContent.trim() === name);
        const r = ex.querySelectorAll(".paper-set-row .paper-set-box")[i].getBoundingClientRect();
        const barTop = document.querySelector(".paper-action-bar").getBoundingClientRect().top;
        if (r.top < 140 || r.bottom > barTop - 12) window.scrollBy({ top: r.top - 300, behavior: "instant" });
      }, [target.name, n - 1]);
      await settle();
      await boxes().nth(n - 1).tap();
      const want = Array.from({ length: n }, (_, i) => i + 1);
      await expect.poll(ticked, `touch ${n}: the sets ticked`).toEqual(want);
      await page.waitForTimeout(400); // the old follow-up click landed within a few ms
      expect(await ticked(), `touch ${n}: still exactly these once the touch is over`).toEqual(want);
    }

    await page.locator(".paper-action-bar .paper-action-exit").tap();
    await page.locator("#exitWorkoutConfirm").tap();
    await page.waitForFunction(() => !getDraft());
    const saved = await page.evaluate(id => userData().sessions.slice(-1)[0].sets.filter(x => x.exId === id).length, target.exId);
    expect(saved, "one saved set per box touched").toBe(target.sets);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-11-14): from 2026-05-12 the returning lifter's only
  // Start sat inside the collapsed "adjust time" panel, which never opens in
  // paper. The gate missed it because startToday() used a JS click. A lifter
  // with history opens the app: Start is wholly on the first screen at
  // 390x844, a real tap starts today's workout, and the plan is untouched.
  test("returning open: Start is on the first screen and starts the plan as written", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "Returning", templateId: "upperlower4" });
    await P.ensureTrainingToday(page);
    await P.startToday(page);
    await P.markSetsDone(page, 4);
    await P.finishToday(page);
    // Move that session two days back, so today opens like a normal returning day.
    await page.evaluate(key => {
      const s = JSON.parse(localStorage.getItem(key));
      const u = s.users.find(x => x.id === s.currentUserId);
      u.sessions.forEach(x => {
        x.startedAt -= 2 * 86400000; x.finishedAt -= 2 * 86400000;
        x.date = new Date(x.startedAt).toISOString();
      });
      localStorage.setItem(key, JSON.stringify(s));
    }, P.STORE_KEY);
    await page.reload();
    await P.waitForBoot(page);
    await P.ensureTrainingToday(page);

    const start = P.leadStart(page);
    await expect(start, "Start is wholly on the first screen").toBeInViewport({ ratio: 1 });
    const programBefore = await page.evaluate(() => JSON.stringify(activeProgram().program));
    await start.tap();
    await page.waitForFunction(() => !!getDraft());
    expect(await page.evaluate(() => JSON.stringify(activeProgram().program)), "Start rewrote the stored program").toBe(programBefore);
    // F77 (2026-12-13): a how-to line shows for a move with a written cue
    // only while this lifter has no logged set of it; a move in their log
    // stays as quiet as before.
    const howto = await page.evaluate(() => {
      const day = getCurrentDay();
      const logged = new Set(userData().sessions.flatMap(s => s.sets.map(x => x.exId)));
      const wrong = [], firstOnLogged = [];
      const els = document.querySelectorAll(".paper-chapters-view .paper-exercise");
      els.forEach(el => {
        const ex = day.blocks[+el.dataset.bi].exercises[+el.dataset.ei];
        const want = !!(LIB_BY_ID[ex.exId] || {}).cue && !logged.has(ex.exId);
        if (want !== !!el.querySelector(".paper-ex-howto")) wrong.push(`${ex.name} (logged: ${logged.has(ex.exId)})`);
        // F8 (2026-12-15): the first-time weight line never shows on a lift in the log.
        if (logged.has(ex.exId) && el.querySelector(".paper-first-weight")) firstOnLogged.push(ex.name);
      });
      return { wrong, firstOnLogged, checked: els.length };
    });
    expect(howto.checked, "the list's moves were checked").toBeGreaterThan(0);
    expect(howto.wrong, "how-to lines only on moves never logged").toEqual([]);
    expect(howto.firstOnLogged, "no first-time weight line on a lift in the log").toEqual([]);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-11-28): after Finish the weekday schedule still pointed
  // at the day just done, so today's card offered that same day again with a
  // red Start, after Finish and on every open that day. Real taps: Start,
  // Log set, Save & exit, Save and end. The picker leads with the next day and no Start,
  // the same on reopening, and a tap on that card starts the next day.
  // Regression (2026-11-29, director F7a): onboarding and the tour kept the
  // old dark theme's near-white text on the paper skin's cream, so every
  // question's heading was unreadable and the selected equipment chips
  // were the only ones a newcomer couldn't read; then "Let's Go" started a
  // 16-step tour over the first workout. Real taps from a cold open: every
  // line of text on three screens must read against what is behind it,
  // and Let's Go must land on Log set with no tour.
  test("cold open: every onboarding line reads, and Let's Go lands on the first set with no tour", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.openFresh(page);
    await expect(page.locator("#onboardingOverlay")).toHaveClass(/active/);
    const title = page.locator(".ob-title");

    const unreadable = () => obUnreadable(page);

    // Since F7b (2026-12-06) a first run asks four questions (experience,
    // days per week, session length, equipment), then the name; the rest is
    // asked from Settings. Before: 13 question screens.
    const label = page.locator(".ob-step-label");
    await expect(title).toContainText("How long have you been training");
    await expect(label).toHaveText("Step 1 of 4");
    await expect(page.locator("#obBackBtn"), "no Back on the first question").toHaveCount(0);
    expect(await unreadable(), "first question").toEqual([]);
    await page.locator('.ob-option[data-value="beginner"]').tap();
    await expect(title).toContainText("days per week");
    await page.locator('.ob-option[data-value="3"]').tap();
    await expect(title).toContainText("per session");
    await page.locator('.ob-option[data-value="60"]').tap();
    await expect(title).toContainText("equipment");
    await expect(label).toHaveText("Step 4 of 4");
    expect(await unreadable(), "equipment screen").toEqual([]);
    await page.locator('.ob-option[data-value="full"]').tap();
    await expect(page.locator(".ob-program-name")).toBeVisible();
    await expect(page.locator(".ob-program-name")).toContainText("Novice Linear Progression");
    await expect(page.locator(".ob-handoff"), "no claim about a goal nobody picked").not.toContainText("Matches your goal");
    expect(await unreadable(), "handoff screen").toEqual([]);

    await page.locator("#obNameInput").fill("Sam");
    await page.locator("#obStartBtn").tap();
    await expect(page.locator("#onboardingOverlay")).not.toHaveClass(/active/);
    await page.waitForFunction(() => !!getDraft());
    // The tour used to start 600ms after Let's Go; give it well past that.
    await page.waitForTimeout(1500);
    await expect(page.locator("#tutorialOverlay"), "no tour over the first workout").not.toHaveClass(/active/);
    // Regression (2026-12-10, director F68): the first workout runs the
    // session clock, whose pace line pushed the first set a few pixels into
    // the bar's clearance, so the follow scrolled the day's name off screen
    // and a newcomer landed on an untitled warm-up list. The MENU note also
    // sat over the name's first line. Once the page holds still, the name
    // must be on screen, whole, and clear of the note, and the first set
    // clear of the bar.
    let lastY = -1;
    await expect.poll(async () => {
      const y = await page.evaluate(() => scrollY);
      const still = y === lastY; lastY = y; return still;
    }, { intervals: [150], timeout: 10000 }).toBe(true);
    const landing = await page.evaluate(() => {
      const name = document.getElementById("dayName");
      const nr = name.getBoundingClientRect();
      const note = document.getElementById("paperMenuBtn").getBoundingClientRect();
      const range = document.createRange(); range.selectNodeContents(name);
      const under = [...range.getClientRects()].filter(r => r.width && r.right > note.left && r.left < note.right && r.bottom > note.top && r.top < note.bottom).length;
      const bar = document.querySelector(".paper-action-bar").getBoundingClientRect();
      const row = document.querySelector(".paper-set-row.paper-focus-active-set");
      const rr = row && row.getBoundingClientRect();
      return { text: name.textContent.trim(), top: Math.round(nr.top), bottom: Math.round(nr.bottom), under, rowClear: rr ? rr.bottom <= bar.top : null };
    });
    expect(landing.text, "the first workout has a name").not.toBe("");
    expect(landing.top, `"${landing.text}" scrolled off the top`).toBeGreaterThanOrEqual(0);
    expect(landing.under, `"${landing.text}" runs under the MENU note`).toBe(0);
    expect(landing.rowClear, "the first set sits clear of the bar").toBe(true);
    // Regression (2026-12-12, director F75): a newcomer's first set, a timed
    // bike, read "300 s" with "WEIGHT BW" in the bar and no way to time it;
    // three cold reads asked whether Log set starts the ride or records it.
    // A bodyweight timed set reads in minutes and the bar's cell times it:
    // a real tap starts the count, and Log set still logs the set.
    const first = await page.evaluate(() => {
      const day = getCurrentDay();
      const a = paperFindDayActiveSet(day);
      const ex = day.blocks[a.bi].exercises[a.exIdx];
      const lib = LIB_BY_ID[ex.exId] || ex;
      const q = s => (document.querySelector(".paper-action-bar " + s) || {}).textContent || "";
      return { name: ex.name, timed: !!(lib.bodyweight && ex.isTime), secs: ex.isTime ? ex.reps : null,
               reps: q(".pa-label-reps").trim(), timer: q(".pa-timer-val").trim(), weight: q(".pa-weight-bw").trim() };
    });
    if (first.timed) {
      expect(first.weight, `${first.name}: no weight box`).toBe("");
      if (first.secs >= 60) expect(first.reps, `${first.name}: in minutes`).toMatch(/min$/);
      expect(first.timer, `${first.name}: the bar's timer`).toMatch(/^start \d+:\d\d$/);
      const inputs = await page.evaluate(() => JSON.stringify(getDraft().inputs));
      await page.locator(".paper-action-timer").tap({ timeout: 15000 });
      await expect(page.locator(".paper-action-timer")).toHaveClass(/is-timing/);
      await expect(page.locator(".paper-action-timer .pa-timer-val")).not.toHaveText(/start/);
      expect(await page.evaluate(() => JSON.stringify(getDraft().inputs)), "the timer wrote nothing").toBe(inputs);
    }
    await page.locator(".paper-action-log").first().tap({ timeout: 15000 });
    await page.waitForFunction(() => Object.values(getDraft().inputs).filter(v => v === "done").length === 1);
    if (first.timed) {
      await page.waitForFunction(() => !_paperSetTimerForTest(), null, { timeout: 5000 });
    }
    // Regression (2026-12-13, director F77): the warm-up's moves ("Knee-to-Wall
    // Ankle Mob", "Fire Hydrant") said nothing about how to do them, and the
    // cold read would have texted a friend "what's a knee-to-wall ankle mob,
    // and is it 5 each leg?". A newcomer has no log, so every warm-up move
    // carries its written line, per-side moves say "each side", and it reads.
    const warm = await page.evaluate(() => {
      const day = getCurrentDay();
      return [...document.querySelectorAll('.paper-chapters-view .paper-block[data-bi="0"] .paper-exercise')].map(el => {
        const ex = day.blocks[0].exercises[+el.dataset.ei];
        const lib = LIB_BY_ID[ex.exId] || {};
        const l = el.querySelector(".paper-ex-howto");
        return { name: ex.name, perSide: !!lib.perSide, line: l ? l.textContent.replace(/\s+/g, " ").trim() : "" };
      });
    });
    expect(warm.length, "the warm-up has moves").toBeGreaterThan(0);
    for (const m of warm) {
      expect(m.line, `${m.name}: says how`).toMatch(/^how \S/i);
      if (m.perSide) expect(m.line, `${m.name}: per side`).toMatch(/each side\.$/);
    }
    expect(await unreadableIn(page, ".paper-chapters-view .paper-ex-howto"), "the how line reads").toEqual([]);
    // Regression (2026-12-15, director F8): the first working lift read
    // "115 lb × 10" with nothing saying where 115 came from, and the cold
    // read asked "is 115 with the bar or plates only". A newcomer has no log,
    // so every barbell lift calls its weight a starting guess and splits it
    // onto the bar, every dumbbell lift says each hand, and the line reads.
    const loaded = await page.evaluate(() => {
      const day = getCurrentDay();
      return [...document.querySelectorAll(".paper-chapters-view .paper-exercise")].map(el => {
        const ex = day.blocks[+el.dataset.bi].exercises[+el.dataset.ei];
        const lib = LIB_BY_ID[ex.exId] || {};
        const l = el.querySelector(".paper-first-weight");
        return { name: ex.name, eq: lib.equipment || [], load: lib.load || "", loaded: !lib.bodyweight && !ex.isTime && (ex.defaultWeight || 0) > 0,
                 line: l ? l.textContent.replace(/\s+/g, " ").trim() : "" };
      }).filter(m => m.loaded);
    });
    expect(loaded.some(m => m.eq.includes("barbell")), "the first workout has a barbell lift").toBe(true);
    for (const m of loaded) {
      expect(m.line, `${m.name}: a starting guess`).toMatch(/^first time The app's starting guess is \d+ lb/);
      if (m.load === "one") expect(m.line, `${m.name}: one dumbbell`).toMatch(/, one dumbbell\.$/);
      else if (m.load === "total") expect(m.line, `${m.name}: just the number`).toMatch(/ lb\.$/);
      else if (m.eq.includes("barbell")) expect(m.line, `${m.name}: onto the bar`).toMatch(/the 45 lb bar and [\d.]+ on each side|just the empty bar/);
      else if (m.eq.includes("dumbbell")) expect(m.line, `${m.name}: each hand`).toMatch(/in each hand/);
    }
    expect(await unreadableIn(page, ".paper-chapters-view .paper-first-weight"), "the first-time line reads").toEqual([]);
    // Regression (2026-12-29, director F80): only warm-up moves said how. The
    // first working lift ("how do you hold the bar for a front squat?") and
    // every later one is new to this lifter, so each says what it is unless
    // the library leaves it out because the name already does.
    const silent = await page.evaluate(() => {
      const day = getCurrentDay();
      return [...document.querySelectorAll('.paper-chapters-view .paper-exercise')].filter(el => +el.dataset.bi > 0)
        .map(el => ({ ex: day.blocks[+el.dataset.bi].exercises[+el.dataset.ei], line: el.querySelector(".paper-ex-howto") }))
        .map(m => ({ name: m.ex.name, how: !!m.line }));
    });
    expect(silent.length, "the first workout has working lifts").toBeGreaterThan(0);
    expect(silent.filter(m => m.how).length, "working lifts say what they are").toBeGreaterThan(0);
    expect(silent.filter(m => !m.how).map(m => m.name).filter(n => !/^(Bench Press|Push-Up|Pull-Up|Barbell Curl|DB Curl|Plank|Box Jump|Burpee|Leg Press|Jump Squat|Bodyweight Squat|Rope Climb)$/.test(n)),
      "a lift whose name doesn't say it").toEqual([]);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  test("settings: Update Training Profile still asks every question, and the goal and equipment screens read", async ({ page }) => {
    // The questions a first run no longer asks (F7b) live here; keep the
    // F7a contrast check on the screens only this path shows now.
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "Profile", templateId: "upperlower4" });
    const title = page.locator(".ob-title");
    await page.locator("#paperMenuBtn").tap({ timeout: 15000 });
    await page.locator('[data-paper-menu-screen="settings"]').tap({ timeout: 15000 });
    await page.getByText("Update Training Profile").tap({ timeout: 15000 });
    await expect(page.locator("#onboardingOverlay")).toHaveClass(/active/);
    await expect(title).toContainText("training goals");
    await page.locator('.ob-option[data-value="strength"]').tap();
    await expect(page.locator('.ob-option[data-value="strength"]')).toHaveClass(/selected/);
    expect(await obUnreadable(page), "goals screen, Strength selected").toEqual([]);
    await page.locator("#obContinueBtn").tap();
    await expect(title).toContainText("physique");
    await page.locator("#obSkipBtn").tap();
    await expect(title).toContainText("body composition");
    await page.locator('.ob-option[data-value="muscle"]').tap();
    await expect(title).toContainText("How long have you been training");
    await page.locator('.ob-option[data-value="beginner"]').tap();
    await expect(title).toContainText("days per week");
    await page.locator('.ob-option[data-value="3"]').tap();
    await expect(title).toContainText("Which days");
    await page.locator("#obSkipBtn").tap();
    await expect(title).toContainText("per session");
    await page.locator('.ob-option[data-value="60"]').tap();
    await expect(page.locator('.ob-option[data-value="male"]')).toBeVisible();
    await page.locator('.ob-option[data-value="male"]').tap();
    await expect(page.locator('.ob-option[data-value="full"]')).toBeVisible();
    await page.locator('.ob-option[data-value="full"]').tap();
    await expect(title).toContainText("Fine-tune");
    await expect(page.locator(".ob-eq-chip.selected").first()).toBeVisible();
    expect(await obUnreadable(page), "equipment fine-tune, the gym's kit selected").toEqual([]);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  test("after Finish: the next day leads, with no Start for the day just done", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "Finished", templateId: "upperlower4" });
    // Today runs day 1 and the next training day is two days out, day 2, as
    // a lifter would set it in the schedule editor.
    const expected = await page.evaluate(() => {
      const dow = new Date().getDay();
      const sched = [null, null, null, null, null, null, null];
      sched[dow] = 1; sched[(dow + 2) % 7] = 2;
      updateActiveProgram(e => { e.weeklySchedule = sched; });
      state.dayChosen = false;
      renderWorkoutScreen();
      return { day: 2, weekday: ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"][(dow + 2) % 7] };
    });
    await P.startToday(page);
    expect(await page.evaluate(() => getDraft().dayId), "Start opened today's day").toBe(1);
    await page.locator(".paper-action-log").first().tap({ timeout: 15000 });
    await page.waitForFunction(() => Object.values(getDraft().inputs).indexOf("done") >= 0);
    // Save & exit, then Save and end: real taps, as a lifter ends early.
    await page.locator(".paper-action-exit").first().tap({ timeout: 15000 });
    await page.locator("#exitWorkoutConfirm").tap({ timeout: 15000 });
    await page.waitForFunction(() => !getDraft() && userData().sessions.length === 1);

    const check = async (when) => {
      const next = page.locator(".paper-day-picker > .paper-day-card-next");
      await expect(next, `${when}: the next day leads the picker`).toBeVisible({ timeout: 15000 });
      await expect(next.locator(".paper-day-card-kicker"), `${when}: the kicker`)
        .toHaveText(new RegExp(`^next · ${expected.weekday} · day 02$`, "i"));
      const nextDay = Number(await next.getAttribute("data-day-id"));
      expect(nextDay, `${when}: the next card's day`).toBe(expected.day);
      const starts = page.locator("#blocksContainer").getByRole("button", { name: /^start/i }).filter({ visible: true });
      await expect(starts, `${when}: visible Start buttons`).toHaveCount(0);
      return { next, nextDay };
    };
    await check("after Finish");
    await page.reload();
    await P.waitForBoot(page);
    const { next, nextDay } = await check("reopened later today");

    await next.locator(".paper-day-card-name").tap({ timeout: 15000 });
    await page.waitForFunction(() => !!getDraft());
    expect(await page.evaluate(() => getDraft().dayId), "a tap on the next card starts that day").toBe(nextDay);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-12-08, F63): in the sheet a "Completed today" card opens,
  // each set's weight x reps used the old dark theme's near-white --text, so
  // on cream paper the numbers a lifter opens it to check read at 1.04:1, and
  // the session's notes had no paper rules at all. Real taps: Start, Log set,
  // Save & exit, Save and end, the card. The typewriter labels (set index,
  // RPE, date, stat labels) use the paper's faint ink on purpose and are not
  // checked here.
  test("review sheet: a finished session's sets and notes read on cream paper", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "Review", templateId: "upperlower4" });
    await P.startToday(page);
    await page.locator(".paper-action-log").first().tap({ timeout: 15000 });
    await page.waitForFunction(() => Object.values(getDraft().inputs).filter(v => v === "done").length === 1);
    // A block note, as the block's "add a note..." field saves it on change.
    // The list redraws a beat after Log set; a redraw mid-fill swaps in an
    // empty field, so wait on the note's value in the draft, retyping if a
    // redraw ate it (L-017: wait on the data, not on the screen).
    const note = page.locator(".paper-block-note input").first();
    await expect.poll(async () => {
      await note.fill("left knee a bit tight");
      await note.dispatchEvent("change");
      return page.evaluate(() => {
        const e = Object.entries(getDraft().inputs).find(([k]) => /\|__note$/.test(k));
        return e ? e[1] : null;
      });
    }, { timeout: 15000 }).toBe("left knee a bit tight");
    await page.locator(".paper-action-exit").first().tap({ timeout: 15000 });
    await page.locator("#exitWorkoutConfirm").tap({ timeout: 15000 });
    await page.waitForFunction(() => !getDraft() && userData().sessions.length === 1);
    await page.locator(".ct-card").first().tap({ timeout: 15000 });
    const sheet = page.locator(".session-review");
    await expect(sheet.locator(".sr-set-val").first()).toBeVisible({ timeout: 15000 });
    await expect(sheet.locator(".sr-note")).toContainText("left knee a bit tight");
    const labels = ".sr-set-idx, .sr-set-rpe, .sr-meta, .sr-stat-label, .sr-notes-label, .sr-note-block, .sr-close-btn, .sr-footer";
    expect(await unreadableIn(page, ".session-review", labels), "sets and notes in cream").toEqual([]);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-11-19): from 2026-05-12 "adjust time" opened to zero
  // height in paper, and behind it "Start adjusted" wrote the cut day over
  // the stored program, so the cut stayed every week after. Real taps:
  // adjust time, 30, the card's Start; the cut day runs, and a logged set
  // and Finish leave the stored program as written.
  test("adjust time: three real taps start a 30-minute day for this session only", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "Adjust", templateId: "upperlower4" });
    await P.ensureTrainingToday(page);
    const hero = page.locator(".paper-day-card-hero");
    const before = await page.evaluate(() => {
      const id = Number(document.querySelector(".paper-day-card-hero").dataset.dayId);
      const d = activeProgram().program.find(x => x.id === id);
      return { program: JSON.stringify(activeProgram().program), sets: d.blocks.reduce((n, b) => n + b.exercises.reduce((s, e) => s + (e.sets || 0), 0), 0) };
    });

    await hero.locator(".dpc-expand-hint").tap({ timeout: 15000 });
    const pick = hero.locator('.paper-tb-pick[data-min="30"]');
    await expect(pick, "30 is on screen once adjust time is tapped").toBeInViewport({ ratio: 1 });
    await pick.tap({ timeout: 15000 });
    await expect(hero.locator(".tb-adj-item").first(), "the cuts are listed").toBeInViewport();
    const start = P.leadStart(page);
    await expect(start).toHaveText(/start ~\d+ min/i);
    await expect(start, "the card's Start stays on screen beside the cuts").toBeInViewport({ ratio: 1 });
    await start.tap({ timeout: 15000 });
    await page.waitForFunction(() => !!getDraft());

    const cut = await page.evaluate(() => getCurrentDay().blocks.reduce((n, b) => n + b.exercises.reduce((s, e) => s + (e.sets || 0), 0), 0));
    expect(cut, "the session runs the cut day").toBeLessThan(before.sets);
    await page.locator(".paper-action-log").first().tap({ timeout: 15000 });
    await page.waitForFunction(() => Object.values(getDraft().inputs).indexOf("done") >= 0);
    await P.finishToday(page);
    const after = await page.evaluate(() => ({ program: JSON.stringify(activeProgram().program), draft: activeProgram().draft }));
    expect(after.program, "the stored program after a cut session").toBe(before.program);
    expect(after.draft, "the cut day went with the draft").toBeNull();
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-11-21): "Trim session" removed the last untouched block
  // through mutateDay into the stored program, so a block trimmed on one
  // late day was gone from that day every week after. A lifter with Auto
  // timer on runs long; a real tap on Trim cuts this session only, and a
  // logged set and Finish leave the stored program as written.
  test("pace trim: a real tap on Trim cuts today's session only", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "Trim", templateId: "upperlower4" });
    await P.ensureTrainingToday(page);
    const before = await page.evaluate(() => {
      const s = loadStore(); s.autoTimer = true; saveStore(s); state.autoTimer = true;
      return JSON.stringify(activeProgram().program);
    });
    await P.startToday(page);
    const blocks = await page.evaluate(() => getCurrentDay().blocks.length);
    // Setup: the session began 25 minutes ago, so the pace check reads long.
    await page.evaluate(() => {
      updateActiveProgram(e => { if (e.draft) e.draft.startedAt -= 25 * 60000; });
      state.workoutStartedAt = getDraft().startedAt;
      updatePaceChip();
    });
    const trim = page.locator("#trimBtn");
    await expect(trim, "Trim is offered once the session runs long").toBeVisible();
    await trim.tap({ timeout: 15000 });
    await page.waitForFunction(n => getCurrentDay().blocks.length === n - 1, blocks);
    expect(await page.evaluate(() => JSON.stringify(activeProgram().program)), "the stored program after a trim").toBe(before);
    await page.locator(".paper-action-log").first().tap({ timeout: 15000 });
    await page.waitForFunction(() => Object.values(getDraft().inputs).indexOf("done") >= 0);
    await P.finishToday(page);
    const after = await page.evaluate(() => ({ program: JSON.stringify(activeProgram().program), draft: activeProgram().draft }));
    expect(after.program, "the stored program after a trimmed session").toBe(before);
    expect(after.draft, "the trimmed day went with the draft").toBeNull();
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-12-01): with the session clock running (Auto timer on,
  // or a newcomer's first workout), the VOL / SETS / PRS / ELAPSED box was
  // sticky at bottom: 68px, sized for the old 68px nav, and printed across
  // the paper bar's Rest, Weight, Swap and Log set on every set ("SETS 7"
  // read as "- 7 lb" beside the stepper). Real taps through Start, three
  // logs and into the focus view: nothing may sit on the bar's controls,
  // and the box must still be in the page, below the bar.
  test("session clock on: the stats box never draws over the bottom bar", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "Clock", templateId: "upperlower4" });
    await P.ensureTrainingToday(page);
    await page.evaluate(() => { const s = loadStore(); s.autoTimer = true; saveStore(s); state.autoTimer = true; });
    await P.startToday(page);
    await expect(page.locator(".stats-bar"), "the clock is running, so the stats box is drawn").toHaveCount(1);
    const coverage = () => page.evaluate(() => {
      const bar = document.querySelector(".paper-action-bar");
      const stats = document.querySelector(".stats-bar");
      const b = bar.getBoundingClientRect(), s = stats.getBoundingClientRect();
      const covered = [".paper-action-edit-label", ".paper-action-rest", ".paper-action-weight", ".paper-action-swap", ".paper-action-log"]
        .map(sel => bar.querySelector(sel)).filter(el => el && el.getBoundingClientRect().height > 0)
        .filter(el => { const r = el.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(h && (h === el || el.contains(h))); })
        .map(el => el.className);
      return { covered, overlap: Math.max(0, Math.min(s.bottom, b.bottom) - Math.max(s.top, b.top)), statsBelowBar: s.top >= b.bottom - 1 || stats.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_PRECEDING };
    });
    const check = async where => {
      const c = await coverage();
      expect(c.covered, `bar controls covered ${where}`).toEqual([]);
      expect(c.overlap, `stats box over the bar ${where}`).toBe(0);
      expect(c.statsBelowBar, `stats box follows the bar in the page ${where}`).toBeTruthy();
    };
    await check("after Start");
    const stamp = page.locator(".paper-action-bar .paper-action-log");
    const doneCount = () => page.evaluate(() => Object.values(getDraft().inputs).filter(v => v === "done").length);
    for (let i = 1; i <= 3; i++) {
      const n = await doneCount();
      await stamp.tap({ timeout: 15000 });
      await page.waitForFunction(want => Object.values(getDraft().inputs).filter(v => v === "done").length === want, n + 1);
      await page.waitForTimeout(400);
      await check(`after log ${i}`);
    }
    await page.locator(".paper-superset-cue").first().tap({ timeout: 15000 });
    await expect(page.locator(".paper-focus-view .paper-action-bar"), "the focus view is up").toBeVisible();
    await page.waitForTimeout(400);
    await check("in the focus view");
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-11-15): the rest countdown lived only in a header pill
  // the paper skin hides, so the bar's rest cell sat still through every
  // rest, and the 0s warm-up's pending hide cancelled the first working
  // rest outright. Real taps through the warm-up, then the first working
  // set: its rest must count down in the bar and still be running after
  // the old 2s cancel window.
  test("rest: the first working set's rest counts down in the bar", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "Rest", templateId: "upperlower4" });
    await P.ensureTrainingToday(page);
    await P.startToday(page);
    const stamp = page.locator(".paper-action-bar .paper-action-log");
    const restVal = page.locator(".paper-action-bar .paper-action-rest .pa-rest-val");
    const doneCount = () => page.evaluate(() => Object.values(getDraft().inputs).filter(v => v === "done").length);
    // Follow the lead through the no-rest warm-up sets.
    let taps = 0;
    while (/^(none|0s)$/.test((await restVal.textContent() || "").trim()) && taps < 15) {
      const n = await doneCount();
      await expect(stamp).toBeEnabled();
      await stamp.tap();
      await page.waitForFunction(want => Object.values(getDraft().inputs).filter(v => v === "done").length >= want, n + 1);
      await expect(stamp).toBeEnabled();
      taps++;
    }
    const planned = (await restVal.textContent() || "").trim();
    const toSec = s => { const m = /^(\d+):(\d\d)$/.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
    expect(toSec(planned), `working set shows its rest length, got "${planned}"`).toBeGreaterThan(0);
    await stamp.tap();
    await page.waitForTimeout(2600);
    const t1 = toSec((await restVal.textContent() || "").trim());
    await expect(page.locator(".paper-action-bar .paper-action-rest"), "running rest is marked").toHaveClass(/is-resting/);
    expect(t1, "rest still running 2.6s in, and counting down").toBeLessThan(toSec(planned));
    await page.waitForTimeout(1100);
    const t2 = toSec((await restVal.textContent() || "").trim());
    expect(t2, "the countdown keeps moving").toBeLessThan(t1);
    expect(errors, "page errors / console.error").toEqual([]);
  });

  // Regression (2026-12-22, Director F86): Log set started a set's rest, but
  // ticking the set's box started one only with the session clock on, which
  // is off by default, so a lifter who ticks boxes watched a still
  // "Rest 2:30". A real touch on the box must start the countdown, and a
  // second touch (a mistaken tick taken back) must end it.
  test("rest: ticking a set's box starts its rest in the bar, and unticking it ends it", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await P.instrument(page);
    await P.seedUser(page, { name: "BoxRest", templateId: "upperlower4" });
    await P.startToday(page);
    const target = await page.evaluate(() => {
      const blk = getCurrentDay().blocks.find(b => b.exercises.length && !b.exercises[0].isWarmup
        && !(LIB_BY_ID[b.exercises[0].exId] || b.exercises[0]).bodyweight && paperRestSecFor(b, b.exercises[0]) > 0);
      return { name: blk.exercises[0].name, blockId: blk.id, rest: paperRestSecFor(blk, blk.exercises[0]) };
    });
    expect(await page.evaluate(() => state.workoutStartedAt), "the session clock is off, as it is by default").toBeNull();
    const box = page.locator(".paper-chapters-view .paper-exercise")
      .filter({ has: page.locator(".paper-ex-name", { hasText: target.name }) }).locator(".paper-set-row .paper-set-box").first();
    const status = () => page.evaluate(b => getInput(inputKey(b, 0, 0, "status"), null), target.blockId);
    const cell = page.locator(".paper-action-bar .paper-action-rest");
    const shown = async () => {
      const m = /^(\d+):(\d\d)$/.exec((await cell.locator(".pa-rest-val").textContent() || "").trim());
      return m ? Number(m[1]) * 60 + Number(m[2]) : null;
    };
    // The box clear of the bar and the page at rest before a touch (L-016).
    const touchBox = async () => {
      await box.evaluate(el => {
        const r = el.getBoundingClientRect();
        const barTop = document.querySelector(".paper-action-bar").getBoundingClientRect().top;
        if (r.top < 140 || r.bottom > barTop - 12) window.scrollBy({ top: r.top - 300, behavior: "instant" });
      });
      await expect.poll(async () => {
        const a = await page.evaluate(() => scrollY);
        await page.waitForTimeout(150);
        return a === await page.evaluate(() => scrollY);
      }, "the page at rest").toBe(true);
      await box.tap();
    };

    await touchBox();
    await expect.poll(status, "set 1 ticked").toBe("done");
    await expect(cell, "the rest is running").toHaveClass(/is-resting/);
    expect(await page.evaluate(() => state.restTotal), "for the set's planned length").toBe(target.rest);
    const first = await shown();
    await expect.poll(shown, "and counts down").toBeLessThan(first);

    await touchBox();
    await expect.poll(status, "set 1 unticked").toBeNull();
    await expect(cell, "the rest it started is over").not.toHaveClass(/is-resting/);
    expect(await page.evaluate(() => state.restEndsAt), "no timer left to beep").toBeNull();
    expect(errors, "page errors / console.error").toEqual([]);
  });

  test.describe("program templates", () => {
    // "custom" has no stock program — the picker routes it to the program
    // builder, so it isn't a switchable/seedable template. "rp-hypertrophy"
    // is generative: its program only exists once startMesocycle() runs,
    // which the real app does inside applyProgramSwitch().
    const LOOP_IDS = TEMPLATE_IDS.filter(id => id !== "custom");
    const GENERATIVE = new Set(["rp-hypertrophy"]);
    const SEED_BASE = "ppl3"; // seed template for generative ones

    let stores = {};
    test.beforeAll(async ({ browser }) => {
      const ids = new Set(LOOP_IDS.map(id => (GENERATIVE.has(id) ? SEED_BASE : id)));
      stores = await P.buildStores(browser, [...ids].map(id => ({ name: "Tpl " + id, templateId: id })));
    });

    LOOP_IDS.forEach((id, i) => {
      // Switch to the next template so every template is also exercised as
      // a switch target.
      const switchTo = LOOP_IDS[(i + 1) % LOOP_IDS.length];
      test(`template ${id} → switch to ${switchTo}`, async ({ page }) => {
        const errors = await P.instrument(page);
        await P.openWithStore(page, stores[GENERATIVE.has(id) ? SEED_BASE : id]);
        if (GENERATIVE.has(id)) {
          await page.evaluate(tid => {
            const tpl = PROGRAM_TEMPLATES.find(t => t.id === tid);
            applyProgramSwitch(tpl, tpl.totalWeeks || tpl.minWeeks, tpl.daysPerWeek);
          }, id);
          await page.reload();
          await P.waitForBoot(page);
        }
        expect(await page.evaluate(() => activeProgram().templateId)).toBe(id);
        expect(await page.evaluate(() => activeProgram().program.length), "program has days").toBeGreaterThan(0);
        await coreLoop(page, errors, { switchTo });
      });
    });
  });

  // Regression (2026-10-09): the first-run "who's training?" sheet
  // (openAddUserDialog, src/js/22-init.js) lists every template. "custom"
  // and "rp-hypertrophy" have no stock program, so Create must start the
  // mesocycle (rp) or open the builder (custom) — otherwise the new user
  // lands on a rest-day card every day with no Start button.
  test("add-user sheet: every offered template yields a startable program", async ({ page }) => {
    await P.openFresh(page);
    const results = await page.evaluate(() => {
      // Skip onboarding; drive the real "Add a new user" sheet + Create.
      try { closeOnboarding(); } catch (e) {}
      const out = {};
      for (const t of PROGRAM_TEMPLATES) {
        openAddUserDialog(false);
        document.getElementById("newUserName").value = "T-" + t.id;
        const opt = document.querySelector('.tpl-option[data-tpl="' + t.id + '"]');
        selectNewUserTpl(opt, t.id);
        document.getElementById("saveAddBtn").click();
        const ap = activeProgram();
        const days = ap && Array.isArray(ap.program) ? ap.program.length : 0;
        const builderOpen = document.getElementById("sheetBg").classList.contains("active")
          && typeof _builderStep !== "undefined" && _builderStep === 1;
        out[t.id] = days > 0 ? "program" : (builderOpen ? "builder" : "EMPTY");
        try { closeSheet(); } catch (e) {}
      }
      return out;
    });
    const empty = Object.entries(results).filter(([, v]) => v === "EMPTY").map(([k]) => k);
    expect(empty, JSON.stringify(results)).toEqual([]);
    expect(results.custom).toBe("builder");
  });
});
