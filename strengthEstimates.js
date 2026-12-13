// Model inputs at P5, P20, P50, P80 and P95, for women and men respectively.
// Reference groups are modelled separately. The optional mixed estimate is retained for existing integrations.
// The research used to calibrate them and its limitations are recorded in README.md.
export const comparisonGroups = { women: "Kvinder", men: "Mænd" };
const referencePercentiles = [0, 5, 20, 50, 80, 95, 100];
export const estimateAgeMin = 18;
export const estimateAgeMax = 100;
export const percentileMin = 5;
export const percentileMax = 95;
export const percentileStep = 5;

const barbellAgeCurve = [[18, 0.945], [25, 1], [32, 1.015], [40, 0.95], [50, 0.86],
  [60, 0.76], [70, 0.65], [80, 0.53], [90, 0.40], [100, 0.27]];
const enduranceAgeCurve = [[18, 0.98], [24, 1], [30, 0.94], [40, 0.80], [50, 0.66],
  [60, 0.52], [70, 0.40], [80, 0.28], [90, 0.16], [100, 0.07]];
const barbellMethod = "Anslået maksimal vægt for én gentagelse med stang. Stangens vægt er medregnet.";
const liftUncertainty = "Ekstra usikkert for stangløft: kropsvægt, teknik og træningserfaring har stor betydning.";

function scaledRows(women, men, ageCurve) {
  return ageCurve.map(([age, scale]) => [age, women.map((value) => value * scale), men.map((value) => value * scale)]);
}

export const referenceExercises = {
  pushup: {
    label: "Armbøjninger", unit: "gentagelser", rounding: 1,
    method: "Standardarmbøjninger på tæerne i ét sammenhængende sæt.",
    rows: scaledRows([0, 0, 4, 12, 24], [0, 5, 18, 31, 45], enduranceAgeCurve),
  },
  situp: {
    label: "Sit-ups", unit: "gentagelser", rounding: 1,
    method: "Anslået antal sit-ups på ét minut.",
    rows: scaledRows([2, 9, 20, 32, 43], [4, 15, 29, 42, 55], enduranceAgeCurve),
  },
  grip: {
    label: "Grebsstyrke", unit: "kg", rounding: 1,
    method: "Med et grebsdynamometer. Brug bedste resultat fra én hånd.",
    rows: [
      [18, [19, 23, 27, 32, 38], [31, 38, 45, 54, 61]],
      [22, [19.7, 24, 28.6, 33.6, 39.1], [33.9, 40.5, 48, 56, 63.6]],
      [27, [20, 24.5, 29.4, 34.6, 39.7], [35.5, 42.1, 49.3, 56.7, 64]],
      [32, [19.6, 24.4, 29.7, 35.2, 40.4], [35, 42.2, 49.7, 57.4, 64.9]],
      [42, [18.3, 23.7, 29.4, 35.2, 40.8], [32.3, 40.4, 48.8, 57.1, 65.1]],
      [52, [16.9, 22.4, 28.2, 34, 39.7], [28.9, 37.4, 46.2, 54.8, 63.1]],
      [62, [15.2, 20.6, 26.2, 31.8, 37.4], [25.5, 33.6, 42.4, 51.1, 59.3]],
      [72, [13.2, 18.3, 23.6, 28.9, 34.1], [21.9, 29.3, 37.7, 46.3, 54.1]],
      [82, [10.7, 15.5, 20.4, 25.3, 30.2], [18, 24.5, 32.3, 40.5, 48]],
      [92, [7.8, 12.2, 16.7, 21.2, 25.7], [13.7, 19.2, 26.3, 34.2, 41.2]],
      [100, [4.2, 8.3, 12.4, 16.5, 20.6], [8.8, 13.5, 19.8, 27.2, 33.8]],
    ],
  },
  jump: {
    label: "Lodret hop", unit: "cm", rounding: 1,
    method: "Hop fra stående med to ben og frit armsving.",
    uncertainty: "Estimater over 69 år er særligt usikre.",
    rows: [
      [18, [23.6, 28, 32.8, 37.6, 42.4], [32.6, 40.7, 48.7, 56.3, 63.2]],
      [22, [22.8, 27.1, 31.8, 36.7, 41.4], [32.6, 41.2, 49.4, 56.9, 63.8]],
      [32, [21.7, 26.1, 30.9, 35.8, 40.7], [30.1, 38.2, 45.8, 52.8, 59.1]],
      [42, [20.1, 24.4, 29.1, 34, 38.7], [27.5, 34.4, 41.1, 47.5, 53.3]],
      [52, [17.7, 21.7, 26.1, 30.5, 34.9], [24.8, 30.6, 36.4, 42.2, 47.6]],
      [62, [15.2, 18.8, 22.7, 26.7, 30.6], [21.7, 26.4, 31.3, 36.3, 41.2]],
      [67, [14.1, 17.4, 21.1, 24.9, 28.5], [19.9, 24, 28.5, 33.1, 37.6]],
      [80, [8, 11, 15, 19, 23], [12, 16, 20, 26, 31]],
      [90, [4, 7, 10, 14, 18], [6, 9, 14, 20, 25]],
      [100, [0, 3, 6, 9, 13], [1, 4, 8, 13, 19]],
    ],
  },
  squat: {
    label: "Squat", unit: "kg", rounding: 5, method: barbellMethod, uncertainty: liftUncertainty,
    rows: scaledRows([5, 20, 38, 62, 92], [10, 38, 65, 100, 145], barbellAgeCurve),
  },
  bench: {
    label: "Bænkpres", unit: "kg", rounding: 5, method: barbellMethod, uncertainty: liftUncertainty,
    rows: scaledRows([5, 22, 36, 49, 65], [12, 42, 63, 85, 115], barbellAgeCurve),
  },
  deadlift: {
    label: "Dødløft", unit: "kg", rounding: 5, method: barbellMethod, uncertainty: liftUncertainty,
    rows: scaledRows([8, 29, 52, 79, 112], [15, 52, 82, 122, 175], barbellAgeCurve),
  },
};

export function snapPercentile(value) {
  return Math.max(percentileMin, Math.min(percentileMax, Math.round(value / percentileStep) * percentileStep));
}

function percentAt(score, cutoffs) {
  const index = cutoffs.findIndex((cutoff) => cutoff > score);
  if (index < 0) return 100;
  if (index === 0) return 0;
  const fraction = (score - cutoffs[index - 1]) / (cutoffs[index] - cutoffs[index - 1]);
  return referencePercentiles[index - 1] + fraction * (referencePercentiles[index] - referencePercentiles[index - 1]);
}

function withTails(cutoffs) {
  const [p5, p20, , p80, p95] = cutoffs;
  return [Math.max(0, p5 - (p20 - p5) / 3), ...cutoffs, p95 + (p95 - p80) / 3];
}

function ageCutoffs(exercise, age) {
  const details = referenceExercises[exercise];
  if (!details || !Number.isInteger(age) || age < estimateAgeMin || age > estimateAgeMax) return null;
  const index = details.rows.findIndex(([referenceAge]) => referenceAge >= age);
  const [lowerAge, ...lower] = details.rows[Math.max(0, index - 1)];
  const [upperAge, ...upper] = details.rows[index];
  const fraction = upperAge === lowerAge ? 0 : (age - lowerAge) / (upperAge - lowerAge);
  return lower.map((row, group) => withTails(row.map((value, i) => value + (upper[group][i] - value) * fraction)));
}

export function estimatedPerformance(exercise, age, percentile, group) {
  const distributions = ageCutoffs(exercise, age);
  if (!distributions || !Number.isFinite(percentile) || percentile < percentileMin || percentile > percentileMax) return null;
  const details = referenceExercises[exercise];
  const [women, men] = distributions;
  if (group === "women" || group === "men") {
    const cutoffs = group === "women" ? women : men;
    const index = referencePercentiles.findIndex((mark) => mark >= percentile);
    const fraction = (percentile - referencePercentiles[index - 1]) / (referencePercentiles[index] - referencePercentiles[index - 1]);
    const value = cutoffs[index - 1] + fraction * (cutoffs[index] - cutoffs[index - 1]);
    return Math.round(value / details.rounding) * details.rounding;
  }

  // Invert the average cumulative distribution to estimate a mixed-population percentile.
  let low = 0;
  let high = Math.max(women.at(-1), men.at(-1));
  while (high - low > 0.001) {
    const midpoint = (high + low) / 2;
    if ((percentAt(midpoint, women) + percentAt(midpoint, men)) / 2 < percentile) low = midpoint;
    else high = midpoint;
  }
  const estimate = (high + low) / 2;
  return Math.round(estimate / details.rounding) * details.rounding;
}

export function estimatePercentile(exercise, age, group, result) {
  const rows = ageCutoffs(exercise, age);
  if (!rows || !Object.hasOwn(comparisonGroups, group) || !Number.isFinite(result) || result < 0) return null;
  const position = percentAt(result, rows[group === "women" ? 0 : 1]);
  return position < percentileMin ? "<5" : position > percentileMax ? ">95" : String(snapPercentile(position));
}

const liftAliases = {
  bench: ["bænkpres", "barbell bench press", "barbell bench press - medium grip", "bench press", "bænkpres med stang", "flat barbell bench press"],
  squat: ["squat", "barbell squat", "back squat", "barbell back squat", "squat med stang"],
  deadlift: ["dødløft", "barbell deadlift", "deadlift", "dødløft med stang", "conventional deadlift"],
  pushup: ["armbøjninger", "pushups", "push-ups", "push ups", "armbøjning"],
};

export const manualBenchmarkExercises = new Set(["situp", "grip", "jump"]);

export function bestComparisonResult(exercise, workouts, measurements = {}) {
  let best = null;
  let heaviest = null;
  function keep(candidate) {
    if (!best || candidate.value > best.value ||
        (candidate.value === best.value && (candidate.estimated ? 1 : 0) < (best.estimated ? 1 : 0))) best = candidate;
  }
  if (manualBenchmarkExercises.has(exercise)) {
    const measurement = measurements[exercise];
    if (Number.isFinite(measurement?.value)) keep(measurement);
    return best;
  }
  const aliases = liftAliases[exercise];
  if (!aliases) return null;
  for (const workout of workouts) {
    for (const set of workout.sets) {
      const name = set.exercise.trim().toLowerCase().replace(/\s+/g, " ");
      if (!aliases.includes(name) || !Number.isSafeInteger(set.reps) || set.reps < 1 || set.seconds != null) continue;
      if (exercise === "pushup") {
        if (set.weight === 0) keep({ value: set.reps, date: workout.completedAt });
      } else if (Number.isFinite(set.weight) && set.weight > 0) {
        if (!heaviest || set.weight > heaviest.weight || (set.weight === heaviest.weight && set.reps > heaviest.reps)) {
          heaviest = { weight: set.weight, reps: set.reps };
        }
        const estimated = set.reps > 1;
        if (set.reps <= 10) keep({
          value: estimated ? Math.round(set.weight * (1 + set.reps / 30) * 10) / 10 : set.weight,
          estimated, reps: set.reps, weight: set.weight, date: workout.completedAt,
        });
      }
    }
  }
  return best ? { ...best, ...(heaviest && { heaviest }) } : heaviest ? { heaviest } : null;
}
