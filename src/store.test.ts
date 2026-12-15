import { beforeEach, describe, expect, it } from "vitest";
import { firstDay } from "./model/day";
import {
  applyWhatIf,
  clearWhatIf,
  dayDocOf,
  dispatch,
  enterAsk,
  getState,
  leaveAsk,
  restoreDay,
  setClock,
  setUi,
} from "./store";

const body = { sex: "female", age: 41, heightCm: 170, weightKg: 62 } as const;
const walk = { name: "what_if", args: { label: "Walk", posture: "walking", from: 720, until: 735 } } as const;
const coffee = {
  id: "coffee",
  label: "Coffee",
  at: 500,
  grams: 240,
  water_ml: 238,
  carbs_g: 0,
  sugar_g: 0,
  fat_g: 0,
  protein_g: 0,
  fiber_g: 0,
  caffeine_mg: 96,
  alcohol_g: 0,
  liquid: true,
  assumption: "One cup",
};

describe("your day and the store", () => {
  beforeEach(() => {
    leaveAsk();
    restoreDay(firstDay("2026-11-05", body), 12 * 60);
    setUi({ t: 12 * 60, playing: false });
  });

  it("puts a saved day in place at the real time", () => {
    const s = getState();
    expect(s.date).toBe("2026-11-05");
    expect(s.now).toBe(12 * 60);
    expect(s.day.body).toEqual(body);
  });

  it("turns back into the same file", () => {
    dispatch({ name: "log_intake", args: coffee });
    const doc = dayDocOf(getState());
    expect(doc?.intakes.map((i) => i.id)).toEqual(["coffee"]);
    expect(doc?.assumptions.coffee).toBe("One cup");
    expect(doc?.date).toBe("2026-11-05");
  });

  it("moves a view resting on now along with the clock", () => {
    setClock(12 * 60 + 1);
    expect(getState().now).toBe(12 * 60 + 1);
    expect(getState().t).toBe(12 * 60 + 1);
  });

  it("leaves a view you scrubbed away where you put it", () => {
    setUi({ t: 9 * 60 });
    setClock(12 * 60 + 1);
    expect(getState().now).toBe(12 * 60 + 1);
    expect(getState().t).toBe(9 * 60);
  });

  it("recalculates nothing when only the clock moves", () => {
    const before = getState().trajectory;
    setClock(12 * 60 + 5);
    expect(getState().trajectory).toBe(before);
  });

  it("keeps the day's curves while previewing, replacing and dismissing a walk", () => {
    const { trajectory } = getState();
    dispatch(walk);
    const preview = getState().whatIf;
    expect(preview?.series.hr[725]).toBeGreaterThan(trajectory.series.hr[725]);
    expect(getState().trajectory).toBe(trajectory);
    setClock(721);
    expect(getState().whatIf).toBe(preview);
    dispatch({ ...walk, args: { ...walk.args, from: 730 } });
    expect(getState().whatIf?.series.hr[725]).toBe(trajectory.series.hr[725]);
    clearWhatIf();
    expect(getState().trajectory).toBe(trajectory);
    expect(getState().whatIf).toBeNull();
  });

  it("updates both days after a log and uses the latest preview when applied", () => {
    dispatch(walk);
    const before = getState();
    dispatch({ name: "log_intake", args: coffee });
    const { trajectory, whatIf } = getState();
    expect(trajectory).not.toBe(before.trajectory);
    expect(whatIf).not.toBe(before.whatIf);
    expect(whatIf?.series.caffeine[725]).toBeGreaterThan(0);
    applyWhatIf();
    const after = getState();
    expect(after.trajectory).toBe(whatIf);
    expect(after.day).toBe(whatIf?.scenario);
    expect(after.whatIf).toBeNull();
    expect(after.view.whatIf).toBeNull();
    expect(dayDocOf(after)?.assumptions.coffee).toBe("One cup");
  });

  it("restores the real preview after applying a different one in Ask", () => {
    dispatch(walk);
    const before = getState();
    enterAsk();
    expect(getState().whatIf).toBeNull();
    dispatch({ ...walk, args: { ...walk.args, posture: "running" } });
    applyWhatIf();
    expect(dayDocOf(getState())).toBeNull();
    leaveAsk();
    expect(getState().day).toBe(before.day);
    expect(getState().trajectory).toBe(before.trajectory);
    expect(getState().whatIf).toBe(before.whatIf);
  });

  it("has nothing to save while you explore", () => {
    dispatch({ name: "log_intake", args: coffee });
    const saved = dayDocOf(getState());
    enterAsk();
    dispatch({ name: "log_intake", args: { ...coffee, id: "imagined" } });
    expect(dayDocOf(getState())).toBeNull();
    leaveAsk();
    const after = dayDocOf(getState());
    expect(after?.intakes).toBe(saved?.intakes);
    expect(after?.intakes.map((i) => i.id)).toEqual(["coffee"]);
  });
});
