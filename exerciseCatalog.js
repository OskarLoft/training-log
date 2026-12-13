import rows from "./exercises.json";

export const exerciseGroups = {
  chest: "Bryst", shoulders: "Skuldre", arms: "Arme", back: "Ryg",
  legs: "Ben og baller", core: "Mave og core", other: "Øvrige",
};

const muscleGroups = {
  chest: "chest", shoulders: "shoulders", biceps: "arms", triceps: "arms", forearms: "arms",
  lats: "back", "middle back": "back", "lower back": "back", traps: "back",
  quadriceps: "legs", hamstrings: "legs", glutes: "legs", calves: "legs", adductors: "legs", abductors: "legs",
  abdominals: "core",
};

export function searchKey(name) {
  return String(name ?? "").normalize("NFD").toLowerCase().replace(/\p{Diacritic}/gu, "")
    .replace(/æ/g, "ae").replace(/ø/g, "o").replace(/[^a-z0-9]+/g, " ").trim();
}

const catalog = rows.map(([id, name, equipment, muscle, english]) => ({
  id, name, equipment, group: muscleGroups[muscle] ?? "other",
  search: searchKey([name, english, equipment, muscle, exerciseGroups[muscleGroups[muscle]]].filter(Boolean).join(" ")),
})).sort((a, b) => a.name.localeCompare(b.name, "da"));

export const catalogSize = catalog.length;
export const starterExercises = ["Bænkpres", "Squat", "Roning", "Mavebøjninger"];

export function favoriteExercises(journal) {
  if (journal.exerciseFavorites == null) return starterExercises;
  return Object.values(journal.exerciseFavorites).filter((value) => typeof value === "string")
    .sort((a, b) => a.localeCompare(b, "da"));
}

export function searchExercises(query, group, extras = []) {
  const matchers = searchKey(query).split(" ").filter(Boolean);
  const known = new Set(catalog.map(({ name }) => searchKey(name)));
  const extraRows = [...new Set(extras)].filter((name) => name && !known.has(searchKey(name))).map((name) =>
    ({ id: "custom:" + name, name, equipment: "", group: "other", search: searchKey(name) }));
  const items = [...extraRows, ...catalog].filter((entry) => (!group || entry.group === group)
    && matchers.every((part) => entry.search.includes(part)));
  const prefix = searchKey(query);
  return prefix ? items.sort((a, b) => Number(searchKey(b.name).startsWith(prefix)) - Number(searchKey(a.name).startsWith(prefix))) : items;
}
