import type { ChannelId } from "../events/types";
import { runSessions } from "../events/presets";
import { hormonesAt, cycleDay } from "../cycle";
import { BLOOD_FLOW, BODY_TEMPERATURE, CAFFEINE, HEART, RESTING_SYSTOLIC_MMHG } from "../params";
import { POSTURES, type Posture, type Scenario } from "../scenario";
import { type Feelings, stepFeeling } from "./feel";
import { type Contents, stepAlcoholAndFluids, stepContents } from "./fluids";
import { type Energy, stepEnergy, stepFatAndProtein, stepGlucoseInsulin, type SugarFlows } from "./glucose";
import {
  absorbGut,
  type Absorbed,
  type CaffeineLevels,
  caffeineLevels,
  emptyStomach,
  type Emptying,
  ingest,
  substanceCurve,
} from "./gut";
import { bloodKcalOf, gutKcalOf, newIntakeTrack, stomachKcalOf } from "./tracks";
import { type Circulation, stepHeart } from "./heart";
import {
  type BodyConstants,
  bodyConstants,
  type Minute,
  type Pools,
  resetAtMidnight,
  startingPools,
  startMinute,
} from "./pools";
import { DAY_SAMPLES, FLOW_SIZE, LEDGER_SIZE, SERIES, type SeriesName, type Trajectory } from "./trajectory";

const POSTURE_INDEX = Object.fromEntries(POSTURES.map((posture, index) => [posture, index])) as Record<Posture, number>;

interface MinuteResult {
  minute: Minute;
  emptying: Emptying;
  absorbed: Absorbed;
  sugar: SugarFlows;
  caffeine: CaffeineLevels;
  contents: Contents;
  circulation: Circulation;
  energy: Energy;
  feelings: Feelings;
}

function recordSeries(
  series: Record<SeriesName, Float32Array>,
  pools: Pools,
  result: MinuteResult,
  { cycle, channels, muscleWork, alcoholVolumeL }: BodyConstants,
) {
  const { minute, emptying, absorbed, sugar, caffeine, contents, circulation, energy, feelings } = result;
  const { i, t, posture, stress } = minute;
  const hours = t / 60;
  series.glucose[t] = pools.glucose;
  series.insulin[t] = pools.insulin;
  series.tg[t] = pools.tg;
  series.caffeine[t] = caffeine.mgL;
  series.occupancy[t] = caffeine.occupancy;
  series.alcohol[t] = pools.alcoholBodyG / alcoholVolumeL;
  series.hr[t] = circulation.hr;
  series.breaths[t] =
    HEART.breathsByActivity[posture] + pools.digest * HEART.breathsPerDigestion + channels.breathing[i];
  series.cardiacOutput[t] = circulation.cardiacOutput;
  series.flowBrain[t] = BLOOD_FLOW.rest.brain / circulation.flowTotal;
  series.flowKidneys[t] = circulation.flowKidneys / circulation.flowTotal;
  series.flowGut[t] = circulation.flowGut / circulation.flowTotal;
  series.flowMuscle[t] = circulation.flowMuscle / circulation.flowTotal;
  series.stomachMl[t] = contents.stomachMl;
  series.stomachKcal[t] = contents.stomachKcal;
  series.gutKcal[t] = contents.gutKcal;
  series.emptyingKcalPerMin[t] = emptying.energyRate;
  series.glucoseAbsorbMgMin[t] = absorbed.glucoseSystemicMg;
  series.carbAbsorbMgMin[t] = absorbed.carbsG * 1000;
  series.fatAbsorbGMin[t] = absorbed.fatG;
  series.proteinAbsorbGMin[t] = absorbed.proteinG;
  series.insulinSecretion[t] = sugar.secretion;
  series.liverGlycogen[t] = pools.liverGlycogen;
  series.muscleGlycogen[t] = pools.muscleGlycogen;
  series.fatStoredG[t] = pools.fatStored;
  series.bladderMl[t] = pools.bladder;
  series.kcalPerHour[t] = energy.kcalPerHour;
  series.carbFuel[t] = energy.carbFuel;
  series.fullness[t] = feelings.fullness;
  series.alertness[t] = feelings.alertness;
  series.drowsy[t] = feelings.drowsy;
  series.jitter[t] = feelings.jitter;
  series.hunger[t] = feelings.hunger;
  series.crash[t] = feelings.crash;
  series.muscleUptakeGMin[t] = sugar.toMuscleG;
  series.insulinUptakeGMin[t] = sugar.insulinUptakeG;
  series.hepaticOutputGMin[t] = sugar.hepaticOutputG;
  series.liverUptakeGMin[t] = sugar.toLiverG + absorbed.liverDirectG;
  series.posture[t] = POSTURE_INDEX[posture];
  series.digestion[t] = pools.digest;
  series.mealDip[t] = feelings.mealDip;
  series.sleepPressure[t] = pools.sleepPressure;
  series.hoursAwake[t] = pools.hoursAwake;
  series.caffeineFelt[t] = caffeine.felt;
  series.temperature[t] =
    BODY_TEMPERATURE.meanC +
    BODY_TEMPERATURE.swingC * Math.cos((2 * Math.PI * (hours - BODY_TEMPERATURE.peakHour)) / 24) +
    channels.temperature[i];
  series.stressLevel[t] = stress;
  series.inflammation[t] = Math.min(1, channels.inflammation[i]);
  series.immune[t] = Math.min(1, channels.immune[i]);
  series.reward[t] = Math.min(1, channels.reward[i]);
  series.fluidBalance[t] = -pools.fluidDeficitMl;
  series.systolic[t] =
    RESTING_SYSTOLIC_MMHG + channels.bloodPressure[i] + CAFFEINE.bloodPressureGainMmHgPerMgL * caffeine.mgL;
  series.muscleWork[t] = muscleWork[i];
  if (cycle) {
    const hormones = hormonesAt(cycle, t);
    series.cycleDay[t] = cycleDay(cycle, t);
    series.estradiol[t] = hormones.estradiol;
    series.progesterone[t] = hormones.progesterone;
    series.lh[t] = hormones.lh;
  }
}

function recordLedgers({ tracks }: Pools, t: number) {
  const o = t * LEDGER_SIZE;
  const c = t * 4;
  const f = t * FLOW_SIZE;
  for (const k of tracks) {
    k.ledger[o] = stomachKcalOf(k);
    k.ledger[o + 1] = gutKcalOf(k);
    k.ledger[o + 2] = bloodKcalOf(k);
    k.ledger[o + 3] = k.dest.liver;
    k.ledger[o + 4] = k.dest.muscle;
    k.ledger[o + 5] = k.dest.fat;
    k.ledger[o + 6] = k.dest.burned;
    k.ledger[o + 7] = k.dest.colon;
    k.caffeineLedger[c] = k.stomachCaffeine;
    k.caffeineLedger[c + 1] = k.gutCaffeine;
    k.caffeineLedger[c + 2] = k.caffeineBody;
    k.caffeineLedger[c + 3] = k.caffeineCleared;
    k.flows[f] = k.stomachFat;
    k.flows[f + 1] = k.gutFat;
    k.flows[f + 2] = k.bloodFatG;
    k.flows[f + 3] = k.fatCleared;
    k.flows[f + 4] = k.carbsAbsorbedPerMin;
    k.flows[f + 5] = k.fatAbsorbedPerMin;
    k.flows[f + 6] = k.stomachAlcohol;
    k.flows[f + 7] = k.gutAlcohol;
    k.flows[f + 8] = k.alcoholAbsorbed;
  }
}

export function simulate<S extends Scenario>(scenario: S): Trajectory<S> {
  const constants = bodyConstants(scenario);
  const pools = startingPools(constants);
  const tracks = [...scenario.intakes].sort((a, b) => a.at - b.at).map(newIntakeTrack);
  const { leadIn, minutes, channels, events, anthro, activities, cycle } = constants;
  const series = Object.fromEntries(SERIES.map((name) => [name, new Float32Array(DAY_SAMPLES)])) as Record<
    SeriesName,
    Float32Array
  >;

  for (let i = 0; i < minutes; i++) {
    const t = i - leadIn;
    if (t === 0 && leadIn > 0) resetAtMidnight(pools, constants);
    const minute = startMinute(pools, constants, i);
    ingest(pools, tracks, t);
    const emptying = emptyStomach(pools, minute);
    const absorbed = absorbGut(pools, emptying, constants);
    stepAlcoholAndFluids(pools, absorbed, minute, constants);
    const sugar = stepGlucoseInsulin(pools, absorbed, minute, constants);
    stepFatAndProtein(pools, absorbed, sugar, constants);
    const caffeine = caffeineLevels(pools, constants);
    const contents = stepContents(pools, emptying, minute);
    const circulation = stepHeart(pools, minute, caffeine, constants);
    const energy = stepEnergy(pools, absorbed, sugar, minute, constants);
    const feelings = stepFeeling(pools, minute, caffeine, contents, constants);
    // Yesterday changes the pools we start with. Only today and the forecast need readings.
    if (t < 0) continue;
    recordSeries(
      series,
      pools,
      { minute, emptying, absorbed, sugar, caffeine, contents, circulation, energy, feelings },
      constants,
    );
    recordLedgers(pools, t);
  }

  return {
    scenario,
    anthro,
    series,
    intakeLedgers: new Map(
      tracks.map(({ intake, ledger, caffeineLedger, flows }) => [
        intake.id,
        { ledger, caffeineMg: intake.caffeineMg, caffeineLedger, flows, alcoholG: intake.alcoholG },
      ]),
    ),
    substances: new Map(scenario.substances.map((substance) => [substance.id, substanceCurve(substance, constants)])),
    events,
    channels: Object.fromEntries(
      (Object.keys(channels) as ChannelId[]).map((id) => [id, channels[id].subarray(leadIn)]),
    ) as Record<ChannelId, Float32Array>,
    muscleEvents: [...(scenario.events ?? []), ...runSessions(activities)],
    cycle,
  };
}
