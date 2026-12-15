import { describe, expect, it } from "vitest";
import { DAY, GUT, HEART } from "../params";
import { processesAt } from "../processes/processes";
import { foodKcalOf, POSTURES } from "../scenario";
import { hm, NO_NUTRIENTS } from "../testKit";
import { coffee, day, ibuprofen, pizza, SCENARIOS } from "../testScenarios";
import { maxHeartRate } from "../events/muscles";
import { heartFromCaffeine, heartFromDigestion } from "./heart";
import { simulate } from "./simulate";
import { caffeineLedgerAt, intakeFlowsAt, LEDGER_KEYS, ledgerAt, SERIES, substanceLedgerAt, value } from "./trajectory";

const EVERY_DAY = Object.entries(SCENARIOS).map(([name, scenario]) => [name, simulate(scenario)] as const);
const SAMPLES = Array.from({ length: 60 }, (_, i) => i * 30);

describe.each(EVERY_DAY)("%s", (_name, tr) => {
  it("explains its heart rate by the parts the engine added up", () => {
    const { restingBpm } = tr.anthro;
    const most = maxHeartRate(tr.scenario.body.age);
    for (const t of SAMPLES) {
      const posture = POSTURES[Math.round(tr.series.posture[t])];
      const parts =
        restingBpm +
        HEART.byActivity[posture] +
        heartFromDigestion(tr.series.digestion[t]) +
        heartFromCaffeine(tr.series.caffeine[t]) +
        tr.channels.heartRate[t];
      expect(value(tr, "hr", t)).toBeCloseTo(Math.min(most, parts), 2);
    }
  });

  it("loses no food: all of it stays somewhere", () => {
    for (const intake of tr.scenario.intakes) {
      const eaten = foodKcalOf(intake);
      const fiberKcal = intake.fiberG * GUT.fiberKcalPerG;
      for (const t of SAMPLES) {
        if (t <= intake.at) continue;
        const ledger = ledgerAt(tr, intake.id, t);
        if (!ledger) throw new Error(intake.id);
        const total = LEDGER_KEYS.reduce((sum, key) => sum + ledger[key], 0);
        expect(total).toBeGreaterThanOrEqual(eaten * 0.98);
        expect(total).toBeLessThanOrEqual((eaten + fiberKcal) * 1.02 + 1);
      }
    }
  });
});

describe("recording a day", () => {
  const midnightSnack = (at: number) => {
    const intakes = [coffee, pizza].map((item) => ({ ...item, at }));
    return simulate(day(intakes, { substances: [{ ...ibuprofen, at }] }));
  };
  const late = midnightSnack(-30);

  it("keeps the first and last minutes without retaining yesterday's output buffers", () => {
    const food = late.intakeLedgers.get(coffee.id)!;
    const pill = late.substances.get(ibuprofen.id)!;
    for (const curve of [
      ...Object.values(late.series),
      food.ledger,
      food.caffeineLedger,
      food.flows,
      pill.series,
      pill.ledger,
    ]) {
      expect(curve.byteLength).toBe(curve.buffer.byteLength);
    }
    expect(late.series.hr).toHaveLength(DAY.minutes + 1);
    expect(late.series.hr[DAY.minutes]).toBeGreaterThan(0);
    expect(pill.series).toHaveLength(DAY.minutes + 1);
    expect(pill.series[DAY.minutes]).toBeGreaterThan(0);
  });

  it("keeps a late meal and dose in sync across midnight", () => {
    const yesterday = midnightSnack(hm(23, 30));
    for (const t of [0, 1, 60, 360]) {
      const then = hm(24) + t;
      expect(caffeineLedgerAt(late, coffee.id, t)).toEqual(caffeineLedgerAt(yesterday, coffee.id, then));
      expect(intakeFlowsAt(late, pizza.id, t)!.stomachFat).toBe(intakeFlowsAt(yesterday, pizza.id, then)!.stomachFat);
      expect(substanceLedgerAt(late, ibuprofen.id, t)).toEqual(substanceLedgerAt(yesterday, ibuprofen.id, then));
      expect(late.substances.get(ibuprofen.id)!.series[t]).toBe(yesterday.substances.get(ibuprofen.id)!.series[then]);
    }
  });

  it("keeps today's events on time when a dose starts the simulation two days earlier", () => {
    const cold = SCENARIOS["a cold"];
    const tr = simulate({ ...cold, substances: [{ ...ibuprofen, at: -hm(25) }] });
    expect(tr.substances.get(ibuprofen.id)!.series[0]).toBeGreaterThan(0);
    expect(tr.series.immune[hm(12)]).toBeGreaterThan(0);
    expect(tr.series.immune).toEqual(simulate(cold).series.immune);
  });

  it("leaves future meals empty until their minute, even when logged out of order", () => {
    const tr = simulate(day([{ ...pizza, at: DAY.minutes }, coffee]));
    expect(caffeineLedgerAt(tr, coffee.id, coffee.at - 1)!.stomach).toBe(0);
    expect(caffeineLedgerAt(tr, coffee.id, coffee.at)!.stomach).toBeGreaterThan(0);
    expect(ledgerAt(tr, pizza.id, DAY.minutes - 1)!.stomach).toBe(0);
    expect(ledgerAt(tr, pizza.id, DAY.minutes)!.stomach).toBeGreaterThan(0);
  });
});

describe("who gets the credit for sugar leaving the blood", () => {
  const body = { sex: "male", age: 30, heightCm: 180, weightKg: 80 } as const;
  const activities = [
    { from: 0, posture: "sleeping" },
    { from: hm(7), posture: "sitting" },
  ] as const;
  const workout = {
    id: "gym",
    label: "Gym",
    preset: "training",
    from: hm(10),
    until: hm(11),
    intensity: 0.8,
    muscles: [{ group: "quads", load: 1 }],
    symptoms: [],
    custom: null,
    source: "",
  } as const;
  const line = (day: Parameters<typeof simulate>[0], t: number) =>
    processesAt(simulate(day), t).find((process) => process.id === "insulin");

  it("gives a fasted workout to working muscle, with insulin at rest", () => {
    const process = line(
      {
        body,
        activities: [...activities],
        intakes: [],
        substances: [],
        events: [{ ...workout, muscles: [...workout.muscles], symptoms: [] }],
      },
      hm(10, 40),
    );
    expect(process?.active).toBe(false);
    expect(process?.headline).toMatch(/at rest/);
    expect(process?.stops.find((stop) => stop.id === "muscle")?.say).toMatch(/Moving muscles/);
  });

  it("gives a meal at rest to insulin", () => {
    const rice = {
      ...NO_NUTRIENTS,
      id: "rice",
      label: "Rice",
      at: hm(12),
      grams: 250,
      waterMl: 170,
      carbsG: 70,
      proteinG: 7,
    };
    const process = line({ body, activities: [...activities], intakes: [rice], substances: [], events: [] }, hm(13));
    expect(process?.active).toBe(true);
    expect(process?.stops.find((stop) => stop.id === "muscle")?.say).toMatch(/Insulin opens/);
  });
});

describe("the curves", () => {
  it("are all written by the loop, because a name in SERIES with no line in recordSeries stays at zero", () => {
    const moved = (name: (typeof SERIES)[number]) => EVERY_DAY.some(([, tr]) => tr.series[name].some((v) => v !== 0));
    expect(SERIES.filter((name) => !moved(name))).toEqual([]);
  });
});
