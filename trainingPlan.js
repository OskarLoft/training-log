export const weekdays = ["Man", "Tir", "Ons", "Tor", "Fre", "Lør", "Søn"];
export const planGoals = { general: "Generel form", strength: "Styrke", muscle: "Muskelmasse" };
export const planEquipment = { gym: "Fitnesscenter", home: "Håndvægte", bodyweight: "Kropsvægt" };
export const defaultPreferences = { days: [0, 2, 4], goal: "general", equipment: "gym", minutes: 35 };
export const durationMin = 15;
export const durationMax = 75;
export const durationStep = 5;

const setsForDuration = [
  [1, 1, 1],       // 15 min
  [2, 2, 2],       // 20 min
  [2, 2, 2, 1],
  [2, 2, 2, 2],
  [2, 2, 2, 2],    // 35 min, the previous default
  [3, 2, 2, 2],
  [3, 2, 2, 2, 2],
  [3, 3, 3, 2, 2], // 50 min, same workload as existing plans
  [3, 3, 3, 3, 2],
  [3, 3, 3, 3, 3],
  [4, 3, 3, 3, 3],
  [4, 4, 3, 3, 3],
  [4, 4, 4, 3, 3], // 75 min
];

export function snapDuration(value) {
  return Math.max(durationMin, Math.min(durationMax, Math.round(value / durationStep) * durationStep));
}

// Each movement includes an equipment option for the same training focus.
const exerciseOptions = {
  knee: ["Squat", "Goblet squat", "Squat med kropsvægt"],
  horizontalPush: ["Bænkpres", "Gulvpres med håndvægte", "Armbøjninger"],
  horizontalPull: ["Siddende kabelroning", "Roning med håndvægt", "Maveliggende W-løft"],
  trunkFront: ["Dead bug", "Dead bug", "Dead bug"],
  calves: ["Læghævninger", "Læghævninger med håndvægte", "Læghævninger"],
  hinge: ["Rumænsk dødløft", "Rumænsk dødløft med håndvægte", "Etbens hofteløft"],
  verticalPush: ["Skulderpres", "Skulderpres med håndvægte", "Pike-armbøjninger"],
  upperBack: ["Lat pulldown", "Omvendt flyes med håndvægte", "Maveliggende Y-løft"],
  trunkSide: ["Sideplanke", "Sideplanke", "Sideplanke"],
  lunge: ["Baglæns udfald", "Baglæns udfald med håndvægte", "Baglæns udfald med kropsvægt"],
};

const alternativesByEquipment = {
  knee: [
    ["Goblet squat", "Squat med kropsvægt", "Rejs dig fra en stol"],
    ["Split squat med håndvægte", "Squat med kropsvægt", "Rejs dig fra en stol"],
    ["Rejs dig fra en stol", "Split squat med kropsvægt"],
  ],
  horizontalPush: [
    ["Brystpres i maskine", "Gulvpres med håndvægte", "Armbøjninger på knæ"],
    ["Armbøjninger", "Armbøjninger på knæ"],
    ["Armbøjninger på knæ", "Armbøjninger mod væg"],
  ],
  horizontalPull: [
    ["Roning med bryststøtte", "Roning med håndvægt"],
    ["Maveliggende W-løft", "Omvendt flyes med håndvægte"],
    ["Omvendt sneengel", "Maveliggende Y-løft"],
  ],
  trunkFront: [["Bird dog"], ["Bird dog"], ["Bird dog"]],
  calves: [["Etbens læghævninger"], ["Læghævninger", "Etbens læghævninger"], ["Etbens læghævninger"]],
  hinge: [
    ["Rumænsk dødløft med håndvægte", "Hofteløft"],
    ["Etbens hofteløft", "Hofteløft"],
    ["Hofteløft"],
  ],
  verticalPush: [
    ["Skulderpres i maskine", "Skulderpres med håndvægte"],
    ["Siddende skulderpres med håndvægte", "Pike-armbøjninger"],
    ["Pike-armbøjninger med hævede hænder"],
  ],
  upperBack: [
    ["Face pull", "Omvendt flyes med håndvægte"],
    ["Maveliggende Y-løft", "Maveliggende W-løft"],
    ["Maveliggende W-løft", "Omvendt sneengel"],
  ],
  trunkSide: [["Sideplanke på knæ"], ["Sideplanke på knæ"], ["Sideplanke på knæ"]],
  lunge: [
    ["Baglæns udfald med håndvægte", "Split squat med kropsvægt"],
    ["Split squat med håndvægte", "Baglæns udfald med kropsvægt"],
    ["Split squat med kropsvægt"],
  ],
};

function optionNames(slot, equipment) {
  const index = Object.keys(planEquipment).indexOf(equipment);
  if (index < 0 || !Object.hasOwn(exerciseOptions, slot)) return [];
  return [exerciseOptions[slot][index], ...alternativesByEquipment[slot][index]];
}

export function replacementsFor(session, exercise, equipment = session.equipment) {
  const otherNames = new Set(session.exercises.filter(({ slot }) => slot !== exercise.slot).map(({ name }) => name));
  return optionNames(exercise.slot, equipment).filter((name) => name !== exercise.name && !otherNames.has(name));
}

export function originalExerciseName(slot, equipment) {
  return optionNames(slot, equipment)[0];
}

function withExerciseChoices(session, choices) {
  if (!choices) return session;
  const exercises = [...session.exercises];
  for (const [index, exercise] of exercises.entries()) {
    const name = choices[exercise.slot];
    if (replacementsFor({ ...session, exercises }, exercise).includes(name)) exercises[index] = { ...exercise, name };
  }
  return { ...session, exercises };
}

const templates = [
  { name: "Helkrop A", focus: "Ben, bryst og ryg", slots: ["knee", "horizontalPush", "horizontalPull", "trunkFront", "calves"] },
  { name: "Helkrop B", focus: "Bagkæde, skuldre og øvre ryg", slots: ["hinge", "verticalPush", "upperBack", "trunkSide", "lunge"] },
];

export function dayKey(date) {
  const [year, month, day] = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  return year + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
}

export function dateFromKey(key) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

export function shiftDay(key, amount) {
  const date = dateFromKey(key);
  date.setDate(date.getDate() + amount);
  return dayKey(date);
}

function weekday(key) {
  return (dateFromKey(key).getDay() + 6) % 7;
}

export function weekOf(key) {
  return shiftDay(key, -weekday(key));
}

function baseSession(plan, date, preferredMinutes) {
  if (!plan || date < plan.start || !plan.days.includes(weekday(date))) return null;
  const daysBetween = Math.round((dateFromKey(date) - dateFromKey(plan.start)) / 86400000);
  const fullWeeks = Math.floor(daysBetween / 7);
  const remainder = daysBetween % 7;
  const elapsed = fullWeeks * plan.days.length + Array.from({ length: remainder }, (_, i) =>
    plan.days.includes((weekday(plan.start) + i) % 7)).filter(Boolean).length;
  const template = templates[elapsed % templates.length];
  const variant = Object.keys(planEquipment).indexOf(plan.equipment);
  const minutes = snapDuration(preferredMinutes ?? plan.sessionMinutes?.[date] ?? plan.minutes);
  const setCounts = setsForDuration[(minutes - durationMin) / durationStep];
  return {
    date, planId: plan.id, name: template.name, focus: template.focus, minutes, equipment: plan.equipment,
    exercises: setCounts.map((sets, index) => {
      const slot = template.slots[index];
      const target = slot === "trunkSide" ? "15–25 sek. pr. side"
        : plan.goal === "strength" && index < 2 && variant !== 2 ? "5–8 reps"
          : plan.goal === "muscle" ? "8–12 reps" : "8–15 reps";
      return { slot, name: exerciseOptions[slot][variant], sets, target };
    }),
  };
}

export function scheduledSession(plan, events, date, today, activeSession, manualSessions = {}) {
  const event = events[date];
  const manual = manualSessions[date];
  if (event && (event.status === "completed" || event.status === "moved" || event.session.manual ||
    (plan && !manual && date >= (plan.enabledFrom ?? plan.start)))) {
    return { ...event.session, status: event.status, workoutId: event.workoutId, ...(event.destination && { destination: event.destination }) };
  }
  if (activeSession?.date === date) return { ...activeSession, status: "active" };
  if (manual) return { ...manual, status: date < today ? "missed" : "planned" };
  if (plan?.enabledFrom && date < plan.enabledFrom) return null;
  const session = baseSession(plan, date);
  if (!session) return null;
  const choices = { ...plan.preferredExercises, ...plan.exerciseChoices?.[date] };
  const selectedSession = withExerciseChoices(session, choices);
  if (date < today) return { ...selectedSession, status: "missed" };
  const scheduled = { ...selectedSession, status: "planned" };
  const skipped = Object.values(events)
    .filter((entry) => entry.status === "skipped" && entry.session.planId === plan.id &&
      entry.session.date < date && entry.session.date >= shiftDay(date, -7) &&
      entry.session.date >= (plan.enabledFrom ?? plan.start))
    .sort((a, b) => b.session.date.localeCompare(a.session.date))[0];
  if (!skipped || activeSession?.date > skipped.session.date) return scheduled;

  // Carry at most one movement into the next available slot. A completed slot
  // consumes the adjustment; earlier unlogged dates are not treated as completed.
  for (let day = shiftDay(skipped.session.date, 1); day < date; day = shiftDay(day, 1)) {
    if (events[day]?.status === "completed" ||
      (day >= today && !events[day] && (manualSessions[day] || baseSession(plan, day)))) return scheduled;
  }
  const missed = baseSession(plan, skipped.session.date, skipped.session.minutes);
  const replacement = missed?.exercises.find((item) => !scheduled.exercises.some(({ slot, name }) => slot === item.slot || name === item.name));
  // Keep the user's exercise choice ahead of an automatic adjustment from a missed pass.
  const index = scheduled.exercises.findLastIndex(({ slot, name }, i) => {
    const eligible = scheduled.exercises.length <= 3 ? i === 0 : i >= 3;
    return eligible && choices?.[slot] !== name;
  });
  if (!replacement || index < 0) {
    return { ...scheduled, adjustment: "Efter det sprangne pas fortsætter du med det planlagte helkropspas i samme omfang." };
  }
  const replaced = scheduled.exercises[index];
  const adjusted = withExerciseChoices({
    ...scheduled,
    exercises: scheduled.exercises.map((item, i) => i === index ? { ...replacement, sets: Math.min(replaced.sets, replacement.sets) } : item),
  }, choices);
  return {
    ...adjusted,
    focus: "Tilpasset helkrop",
    adjustment: adjusted.exercises[index].name + " erstatter " + replaced.name + " for at få noget af det sprangne pas med. Antallet af sæt stiger ikke.",
  };
}

export function nextPlannedDate(plan, events, from, activeSession, manualSessions = {}) {
  const nextManual = Object.keys(manualSessions).sort().find((date) =>
    date >= from && scheduledSession(null, events, date, from, activeSession, manualSessions)?.status === "planned");
  if (!plan?.days.length) return nextManual ?? null;
  const start = plan.enabledFrom ?? plan.start;
  const first = from < start ? start : from;
  // Every full week has a planned slot. Events and one active pass can block slots.
  const searchDays = (Object.keys(events).length + 2) * 7;
  for (let offset = 0; offset < searchDays; offset += 1) {
    const date = shiftDay(first, offset);
    if (nextManual && date >= nextManual) return nextManual;
    if (date !== activeSession?.date && !events[date] && !manualSessions[date] && baseSession(plan, date)) return date;
  }
  return nextManual ?? null;
}

export function shorterSession(session, requestedMinutes) {
  const minutes = snapDuration(requestedMinutes);
  if (minutes >= session.minutes) return session;
  const total = session.exercises.reduce((sum, exercise) => sum + exercise.sets, 0);
  let budget = Math.max(1, Math.min(total, Math.floor(total * minutes / session.minutes)));
  const exercises = session.exercises.slice(0, Math.max(1, Math.min(budget, Math.ceil(session.exercises.length * minutes / session.minutes))))
    .map((exercise) => ({ ...exercise, sets: 1 }));
  budget -= exercises.length;
  for (const [index, exercise] of exercises.entries()) {
    const extra = Math.min(budget, session.exercises[index].sets - 1);
    exercise.sets += extra;
    budget -= extra;
  }
  return { ...session, minutes, exercises, shortVersion: true };
}

export function rescheduleWorkouts(data, source, target, from, to) {
  const manualSessions = { ...data.manualSessions };
  const planEvents = { ...data.planEvents };

  function put(date, previous, next) {
    delete manualSessions[date];
    delete planEvents[date];
    if (next) {
      const { status, workoutId, adjustment, ...session } = next;
      // A moved occurrence is explicit and retains its exact exercises and duration.
      manualSessions[date] = { ...session, date, manual: true };
    } else if (previous) {
      const { status, workoutId, adjustment, ...session } = previous;
      planEvents[date] = { status: "moved", session, destination: to };
    }
  }

  put(from, source, target);
  put(to, target, source);
  return { ...data, manualSessions, planEvents };
}
