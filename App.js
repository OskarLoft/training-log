import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import {
  dayKey, dateFromKey, shiftDay, weekOf, weekdays, defaultPreferences,
  planGoals, planEquipment, scheduledSession, nextPlannedDate, durationMin, durationMax, durationStep, snapDuration,
  replacementsFor, originalExerciseName, shorterSession, rescheduleWorkouts,
} from "./trainingPlan";
import {
  referenceExercises, estimatedPerformance, estimateAgeMin, estimateAgeMax, comparisonGroups, estimatePercentile, bestComparisonResult, manualBenchmarkExercises,
  percentileMin, percentileMax, percentileStep, snapPercentile,
} from "./strengthEstimates";
import { videoForExercise } from "./exerciseVideos";
import { fontFamily, Text, TextInput } from "./typography";
import { catalogSize, exerciseGroups, favoriteExercises, searchExercises, searchKey, starterExercises } from "./exerciseCatalog";
import { Social } from "./Social";
import { forgetLocalProfile, restoreLocalProfile, unlockLocalProfile } from "./localProfiles";
import { createCloudJournal } from "./cloudJournal";
import { createBrowserAuth } from "./cloudAuth";
import { LanguageContext, supportedLanguages, isSupportedLanguage, useLanguage } from "./language";

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const selfServiceAccounts = process.env.EXPO_PUBLIC_ENABLE_SELF_SERVICE === "true";
const cloudAuth = Platform.OS === "web" && supabaseUrl && supabaseKey?.startsWith("sb_publishable_")
  ? createBrowserAuth(supabaseUrl, supabaseKey) : null;

const STORAGE = "min-traeningslog-v2";
const LEGACY_STORAGE = "min-traeningslog-v1";
const fullDateFormats = Object.fromEntries(supportedLanguages.map(({ code, locale }) => [code,
  new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }),
]));
const dateShort = new Intl.DateTimeFormat("da-DK", { day: "numeric", month: "short" });
const dateNumeric = new Intl.DateTimeFormat("da-DK", { day: "2-digit", month: "2-digit" });
const timeFormat = new Intl.DateTimeFormat("da-DK", { hour: "2-digit", minute: "2-digit" });
const numbers = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 10 });
const tabs = [
  { id: "home", label: "Overblik", icon: "home" },
  { id: "workout", label: "Træn", icon: "train" },
  { id: "calendar", label: "Kalender", icon: "calendar" },
  { id: "history", label: "Historik", icon: "history" },
  { id: "progress", label: "Fremskridt", icon: "progress" },
  { id: "social", label: "Social", icon: "social" },
];
const ratings = ["Tungt", "OK", "Godt", "Rigtig godt", "Stærkt"];

const palette = {
  background: "#232323",
  card: "#2D2D2D",
  raised: "#383838",
  border: "#4A4A4A",
  text: "#F5F5F5",
  muted: "#C2C2C2",
  faint: "#AAAAAA",
  accent: "#50E0D0",
  accentInk: "#07221F",
  accentSoft: "#353535",
  accentText: "#9EE9E2",
  accentBorder: "#559E97",
  controlBorder: "#848484",
  hero: "#363636",
  heroRing: "#515151",
  chartBar: "#66B7B0",
  danger: "#FFB9BD",
  errorBackground: "#3D272D",
};

const comparisonModes = [
  { id: "personal", label: "Mine løft" },
  { id: "age", label: "Min aldersgruppe" },
];
const normalProfile = { age: null, group: null, deferred: false };

function parseProfile(form) {
  const ageText = form.age.trim();
  const age = Number(ageText);
  if (!/^\d+$/.test(ageText) || !Number.isInteger(age) || age < 1 || age > 120) {
    throw new Error("Indtast din alder i hele år, fra 1 til 120.");
  }
  return { age, comparisonGroup: Object.hasOwn(comparisonGroups, form.comparisonGroup) ? form.comparisonGroup : null, deferred: false };
}

function initialData() {
  return { workouts: [], active: null };
}

function localDay(iso) {
  const date = new Date(iso);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
}

function exerciseKey(name) {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase("da-DK");
}

function makeId() {
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

function migrateSets(legacy) {
  if (!Array.isArray(legacy)) throw new Error("Ugyldig historik");
  const groups = new Map();
  const ordered = [...legacy].reverse();
  ordered.forEach((set, index) => {
    if (
      typeof set?.exercise !== "string" ||
      !set.exercise.trim() ||
      !Number.isSafeInteger(set.reps) ||
      set.reps < 1 ||
      !Number.isFinite(set.weight) ||
      set.weight < 0 ||
      typeof set.savedAt !== "string" ||
      !Number.isFinite(Date.parse(set.savedAt))
    ) {
      throw new Error("Ugyldigt træningssæt");
    }
    const day = localDay(set.savedAt);
    if (!groups.has(day)) {
      groups.set(day, {
        id: "legacy-" + day,
        name: "Tidligere træning",
        startedAt: set.savedAt,
        completedAt: set.savedAt,
        sets: [],
        rating: null,
        note: "",
        legacy: true,
      });
    }
    const workout = groups.get(day);
    workout.completedAt = set.savedAt;
    workout.sets.push({ ...set, id: "legacy-set-" + index });
  });
  return { workouts: [...groups.values()].reverse(), active: null };
}

async function loadData() {
  const stored = await AsyncStorage.getItem(STORAGE);
  if (stored !== null) {
    const data = JSON.parse(stored);
    if (
      !Array.isArray(data?.workouts) ||
      data.workouts.some((workout) => !Array.isArray(workout?.sets)) ||
      (data.active !== null && !Array.isArray(data.active?.sets))
    ) throw new Error("Ugyldig træningslog");
    return data;
  }
  const legacy = await AsyncStorage.getItem(LEGACY_STORAGE);
  return legacy === null ? initialData() : migrateSets(JSON.parse(legacy));
}

const nativeJournal = {
  load: loadData,
  save: (data) => AsyncStorage.setItem(STORAGE, JSON.stringify(data)),
};

function readSet(exercise, reps, weight, timed = false) {
  const name = exercise.trim().replace(/\s+/g, " ");
  const repetitions = Number(reps);
  const weightText = weight.trim();
  if (!name) throw new Error("Skriv navnet på øvelsen.");
  if (!/^\d+$/.test(reps.trim()) || !Number.isSafeInteger(repetitions) || repetitions < 1) {
    throw new Error(timed ? "Skriv et helt antal sekunder på mindst 1." : "Skriv et helt antal gentagelser på mindst 1.");
  }
  if (timed) return { exercise: name, seconds: repetitions, weight: 0 };
  if (!/^\d+(?:[,.]\d{1,10})?$/.test(weightText)) {
    throw new Error("Skriv en vægt som 0, 7,5 eller 15. Brug 0 ved kropsvægt.");
  }
  const load = Number(weightText.replace(",", "."));
  if (!Number.isFinite(load)) throw new Error("Skriv en gyldig vægt.");
  return { exercise: name, reps: repetitions, weight: load };
}

function timedExercise(name) {
  return ["sideplanke", "sideplanke på knæ"].includes(exerciseKey(name));
}

function isTimedEntry(form) {
  // Keep the unit of existing sets if the exercise name is unchanged.
  return form.originalExercise === exerciseKey(form.exercise) ? form.originalTimed : timedExercise(form.exercise);
}

function setFormValues(set) {
  return {
    exercise: set.exercise, reps: String(set.seconds ?? set.reps), weight: String(set.weight).replace(".", ","),
    editId: set.id, originalExercise: exerciseKey(set.exercise), originalTimed: set.seconds != null,
  };
}

function replaceSetValues(set, values) {
  const { seconds, reps, ...rest } = set;
  return { ...rest, ...values };
}

function startOfWeek(date) {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  result.setDate(result.getDate() - ((result.getDay() + 6) % 7));
  return result;
}

function uniqueExercises(sets) {
  const names = new Map();
  for (const set of sets) {
    const key = exerciseKey(set.exercise);
    if (!names.has(key)) names.set(key, set.exercise);
  }
  return [...names.entries()];
}

function progressFor(workouts, key) {
  if (!key) return { points: [], metric: "weight", best: null };
  const matches = workouts
    .map((workout) => ({
      workout,
      sets: workout.sets.filter((set) => exerciseKey(set.exercise) === key),
    }))
    .filter((entry) => entry.sets.length > 0)
    .reverse();
  const metric = matches.some(({ sets }) => sets.some((set) => set.seconds != null)) ? "seconds"
    : matches.some(({ sets }) => sets.some((set) => set.weight > 0)) ? "weight" : "reps";
  const points = matches.flatMap(({ workout, sets }) => {
    const comparable = metric === "seconds" ? sets.filter((set) => set.seconds != null) : sets;
    if (!comparable.length) return [];
    const peak = comparable.reduce((best, set) => {
      if (set[metric] > best[metric]) return set;
      if (set[metric] === best[metric] && set.reps > best.reps) return set;
      return best;
    });
    return [{ id: workout.id, date: workout.completedAt, value: peak[metric], reps: peak.reps }];
  });
  const best = points.reduce((top, point) => Math.max(top ?? 0, point.value), null);
  return { points, metric, best };
}

function kg(value) {
  return numbers.format(value) + " kg";
}

function setSummary(set) {
  if (set.seconds != null) return set.seconds + " sek. pr. side";
  return set.weight === 0 ? set.reps + " reps · Kropsvægt" : set.reps + " reps × " + kg(set.weight);
}

function plural(count, one, many) {
  return count + " " + (count === 1 ? one : many);
}

function fullDate(iso, language) {
  const value = (fullDateFormats[language] ?? fullDateFormats.da).format(new Date(iso));
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function Icon({ name, color = palette.text }) {
  const stroke = (left, top, width, rotation = 0) => (
    <View pointerEvents="none" style={{
      position: "absolute", left, top, width, height: 2, borderRadius: 2,
      backgroundColor: color, transform: [{ rotate: rotation + "deg" }],
    }} />
  );
  const box = (left, top, width, height, radius) => (
    <View pointerEvents="none" style={{
      position: "absolute", left, top, width, height, borderRadius: radius,
      borderWidth: 2, borderColor: color,
    }} />
  );
  const shapes = {
    home: <>{box(5, 10, 14, 11, 2)}{stroke(3, 7, 11, -42)}{stroke(10, 7, 11, 42)}{stroke(10, 17, 5, 90)}</>,
    train: <>{stroke(4, 11, 16)}{stroke(2, 11, 12, 90)}{stroke(10, 11, 12, 90)}{stroke(0, 11, 8, 90)}{stroke(16, 11, 8, 90)}</>,
    calendar: <>{box(3, 5, 18, 16, 3)}{stroke(4, 10, 16)}{stroke(6, 5, 5, 90)}{stroke(13, 5, 5, 90)}</>,
    history: <>{box(3, 3, 18, 18, 9)}{stroke(8, 8, 7, 90)}{stroke(11, 12, 5, 30)}</>,
    progress: <>{stroke(2, 17, 8, -45)}{stroke(8, 15, 6, 32)}{stroke(12, 12, 10, -48)}{stroke(15, 7, 6)}{stroke(18, 10, 6, 90)}</>,
    arrow: <>{stroke(4, 11, 14)}{stroke(13, 8, 7, 45)}{stroke(13, 14, 7, -45)}</>,
    back: <>{stroke(5, 11, 14)}{stroke(4, 8, 7, -45)}{stroke(4, 14, 7, 45)}</>,
    social: <>{box(3, 5, 7, 7, 4)}{box(14, 5, 7, 7, 4)}{box(2, 14, 10, 6, 3)}{box(12, 14, 10, 6, 3)}</>,
    plus: <>{stroke(5, 11, 14)}{stroke(5, 11, 14, 90)}</>,
    check: <>{stroke(4, 13, 8, 45)}{stroke(9, 11, 12, -48)}</>,
    play: <>{box(3, 3, 18, 18, 9)}{stroke(8, 11, 8, 90)}{stroke(11, 9, 5, 35)}{stroke(11, 13, 5, -35)}</>,
  };
  return <View style={styles.icon} accessible={false}>{shapes[name]}</View>;
}

function Action({ label, onPress, icon, variant = "primary", disabled = false, style, accessibilityLabel }) {
  const primary = variant === "primary";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action, primary ? styles.primary : styles.secondary, style,
        disabled && styles.disabled,
        pressed && (primary && Platform.OS === "web" ? styles.primaryPressed : styles.pressed),
      ]}
    >
      {icon && <Icon name={icon} color={primary ? palette.accentInk : palette.text} />}
      <Text style={[styles.actionText, primary && styles.primaryText, variant === "danger" && styles.dangerText]}>{label}</Text>
    </Pressable>
  );
}

function RemoveWorkout({ label, message, onConfirm, busy }) {
  const { t } = useLanguage();
  const [confirming, setConfirming] = useState(false);
  if (!confirming) return <Action label={label} variant="danger" onPress={() => setConfirming(true)} disabled={busy} />;
  return (
    <View style={styles.cardPad}>
      <Text style={styles.cardTitle}>{t("Vil du slette passet?")}</Text>
      <Text accessibilityRole="alert" style={styles.body}>{message}</Text>
      <View style={styles.inlineActions}>
        <Action label={t("Bekræft sletning")} variant="danger" onPress={onConfirm} disabled={busy} />
        <Action label={t("Behold passet")} variant="secondary" onPress={() => setConfirming(false)} disabled={busy} />
      </View>
    </View>
  );
}

function Chip({ label, onPress, selected = false, disabled = false }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip, selected && styles.chipSelected,
        disabled && styles.disabled, pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.chipText, selected && styles.chipSelectedText]}>{label}</Text>
    </Pressable>
  );
}

function Header({ eyebrow, title, description }) {
  return (
    <View style={styles.header}>
      {!!eyebrow && <Text style={styles.eyebrow}>{eyebrow}</Text>}
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {!!description && <Text style={styles.body}>{description}</Text>}
    </View>
  );
}

function Section({ title, children }) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>{title}</Text>
      {children}
    </View>
  );
}

function Empty({ icon, title, description, action }) {
  return (
    <View style={styles.empty}>
      <View style={styles.tileIcon}><Icon name={icon} color={palette.accentText} /></View>
      <Text style={styles.cardTitle}>{title}</Text>
      <Text style={styles.body}>{description}</Text>
      {action}
    </View>
  );
}

function Metric({ value, label }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricValue} adjustsFontSizeToFit numberOfLines={1}>{value}</Text>
      <Text style={styles.metricLabel}>{label}</Text>
    </View>
  );
}

function BottomNav({ tab, onChange }) {
  const { t } = useLanguage();
  return (
    <View accessibilityRole="tablist" style={styles.navShell}>
      <View style={styles.nav}>
        {tabs.map((item) => {
          const selected = tab === item.id;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => onChange(item.id)}
              style={({ pressed }) => [styles.navItem, pressed && styles.pressed]}
            >
              <View style={[styles.navIcon, selected && styles.navIconActive]}>
                <Icon name={item.icon} color={selected ? palette.accentInk : palette.muted} />
              </View>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78} style={[styles.navText, selected && styles.navTextActive]}>{t(item.label)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function WorkoutCard({ workout, onPress }) {
  const { t, language } = useLanguage();
  const count = uniqueExercises(workout.sets).length;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.workoutCard, pressed && styles.pressed]}
    >
      <View style={styles.tileIcon}><Icon name="train" color={palette.accentText} /></View>
      <View style={styles.flex}>
        <Text style={styles.cardTitle}>{workout.name}</Text>
        <Text style={styles.small}>{language !== "da" ? fullDate(workout.completedAt, language) : dateShort.format(new Date(workout.completedAt))} · {plural(count, t("øvelse"), t("øvelser"))} · {plural(workout.sets.length, language === "en" ? "set" : t("sæt"), t("sæt"))}</Text>
      </View>
      <Icon name="arrow" color={palette.muted} />
    </Pressable>
  );
}

function Overview({ data, todaySession, onStart, onResume, onHistory, onDetails, profilePrompt, onGoal, disabled }) {
  const { t, language } = useLanguage();
  const weekStart = startOfWeek(new Date());
  const thisWeek = data.workouts.filter((workout) => new Date(workout.completedAt) >= weekStart);
  const weekSets = thisWeek.flatMap((workout) => workout.sets);
  const recent = data.workouts.slice(0, 2);
  const [editingGoal, setEditingGoal] = useState(false);
  return (
    <>
      <Header eyebrow={fullDate(new Date(), language)} title="Training Log" description={t("Din styrketræning samlet ét sted.")} />
      <View style={styles.hero}>
        <View style={styles.heroOrbitOuter} pointerEvents="none" />
        <View style={styles.heroOrbitInner} pointerEvents="none" />
        <View style={styles.heroIcon}><Icon name="train" color={palette.accent} /></View>
        <Text style={styles.heroTitle}>{data.active?.name ?? todaySession?.name ?? t("Klar til næste pas?")}</Text>
        <Text style={styles.heroBody}>
          {data.active ? plural(data.active.sets.length, "sæt registreret", "sæt registreret") + " i dit aktive pas."
            : todaySession ? "Dagens pas · " + todaySession.focus + " · ca. " + todaySession.minutes + " min."
              : t("Registrér dine sæt, og evaluér passet, når du er færdig.")}
        </Text>
        <Action
          label={data.active ? t("Fortsæt træning") : todaySession ? "Start dagens pas" : t("Start træning")}
          icon={data.active ? "arrow" : "plus"}
          style={styles.heroButton}
          onPress={data.active ? onResume : onStart}
          disabled={disabled}
        />
      </View>
      {profilePrompt}
      <Section title={t("Denne uge")}>
        <View style={styles.metrics}>
          <Metric value={String(thisWeek.length)} label={t("Træningspas")} />
          <Metric value={String(weekSets.length)} label={t("Sæt")} />
          <Metric value={String(uniqueExercises(weekSets).length)} label={t("Øvelser")} />
        </View>
      </Section>
      <View style={styles.cardPad}>
        {!!data.weeklyGoal && <>
          <Text style={styles.cardTitle}>{t("Ugemål")} · {thisWeek.length} / {data.weeklyGoal}</Text>
          <View style={styles.goalTrack} accessibilityRole="progressbar"
            accessibilityLabel={t("Ugemål")} accessibilityValue={{ min: 0, max: data.weeklyGoal, now: Math.min(thisWeek.length, data.weeklyGoal) }}>
            <View style={[styles.goalFill, { width: Math.min(100, thisWeek.length / data.weeklyGoal * 100) + "%" }]} />
          </View>
        </>}
        {editingGoal ? <>
          <Text style={styles.label}>{t("Antal pas pr. uge")}</Text>
          <View style={styles.chips}>
            {[1, 2, 3, 4, 5, 6, 7].map((goal) => <Chip key={goal} label={String(goal)} selected={data.weeklyGoal === goal}
              disabled={disabled} onPress={async () => { if (await onGoal(goal)) setEditingGoal(false); }} />)}
          </View>
          <View style={styles.inlineActions}>
            {!!data.weeklyGoal && <Action label={t("Fjern mål")} variant="secondary" disabled={disabled}
              onPress={async () => { if (await onGoal(null)) setEditingGoal(false); }} />}
            <Action label={t("Annullér")} variant="secondary" onPress={() => setEditingGoal(false)} disabled={disabled} />
          </View>
        </> : <Action label={t(data.weeklyGoal ? "Redigér ugemål" : "Sæt et ugemål")} variant="secondary"
          onPress={() => setEditingGoal(true)} disabled={disabled} />}
      </View>
      <Section title={t("Seneste træning")}>
        {recent.length ? (
          <>
            {recent.map((workout) => <WorkoutCard key={workout.id} workout={workout} onPress={() => onDetails(workout.id)} />)}
            <Action label={t("Se hele historikken")} variant="secondary" icon="arrow" onPress={onHistory} />
          </>
        ) : (
          <Empty icon="history" title={t("Ingen afsluttede pas endnu")} description={t("Dit første afsluttede træningspas bliver vist her.")} />
        )}
      </Section>
    </>
  );
}

function Field({ label, column = false, accessory, ...inputProps }) {
  const input = <TextInput accessibilityLabel={label} placeholderTextColor={palette.faint}
    selectionColor={palette.accent} keyboardAppearance="dark"
    style={[styles.input, inputProps.multiline && styles.multiline, accessory && styles.authInputWithAccessory]} {...inputProps} />;
  return (
    <View style={[styles.field, column && styles.flex]}>
      <Text style={styles.label}>{label}</Text>
      {accessory ? <View style={styles.authInputRow}>{input}{accessory}</View> : input}
    </View>
  );
}

function AgePrompt({ onOpen, onDefer, busy }) {
  const { t } = useLanguage();
  return (
    <View style={styles.cardPad}>
      <Text style={styles.cardTitle}>{t("Hvordan træner din aldersgruppe?")}</Text>
      <Text style={styles.body}>{t("Angiv din alder for at se estimater beregnet for din alder.")}</Text>
      <View style={styles.inlineActions}>
        <Action label={t("Angiv alder")} onPress={onOpen} disabled={busy} />
        <Action label={t("Senere")} variant="secondary" onPress={onDefer} disabled={busy} />
      </View>
    </View>
  );
}

function AgeProfile({ profile, onCancel, onSave, busy }) {
  const { t } = useLanguage();
  const [form, setForm] = useState({
    age: profile.age == null ? "" : String(profile.age),
    comparisonGroup: profile.comparisonGroup ?? null,
  });
  const [error, setError] = useState("");
  const change = (key) => (value) => {
    setError("");
    setForm((current) => ({ ...current, [key]: value }));
  };

  function save() {
    try {
      onSave(parseProfile(form));
    } catch (validation) {
      setError(validation.message);
    }
  }

  return (
    <>
      <Action label={t("Tilbage")} variant="secondary" icon="back" onPress={onCancel} style={styles.back} disabled={busy} />
      <Header title={t("Din alder")} description={t("Estimatet bruger din alder i hele år.")} />
      <View style={styles.cardPad}>
        <Field label={t("Hvor gammel er du?")} placeholder={t("Fx 22")} value={form.age} onChangeText={change("age")} keyboardType="number-pad" maxLength={3} editable={!busy} />
        <Text style={styles.label}>{t("Referencegruppe (valgfri)")}</Text>
        <View style={styles.chips}>
          {Object.entries(comparisonGroups).map(([id, label]) => <Chip key={id} label={t(label)} selected={form.comparisonGroup === id}
            disabled={busy} onPress={() => change("comparisonGroup")(id)} />)}
          <Chip label={t("Vælg senere")} selected={form.comparisonGroup == null} disabled={busy} onPress={() => change("comparisonGroup")(null)} />
        </View>
        {!!error && <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>}
        <Action label={busy ? "Gemmer …" : "Gem og se aldersgruppen"} icon="check" onPress={save} disabled={busy} />
      </View>
    </>
  );
}

function NumberSlider({ value, onChange, min, max, step, snap, label, valueText, ticks, disabled = false }) {
  const [width, setWidth] = useState(0);
  const percent = ((value - min) / (max - min)) * 100;

  function changeFromTouch(event) {
    if (disabled || width <= 0) return;
    const { locationX } = event.nativeEvent;
    onChange(snap(min + locationX / width * (max - min)));
  }

  return (
    <View>
      {Platform.OS === "web" ? (
        <input type="range" min={min} max={max} step={step} disabled={disabled}
          value={value} onChange={(event) => onChange(Number(event.currentTarget.value))}
          aria-label={label} aria-valuetext={valueText}
          style={{ width: "100%", height: 44, margin: 0, colorScheme: "dark", accentColor: palette.accent, cursor: "pointer" }} />
      ) : (
        <View style={styles.sliderTouch} accessible accessibilityRole="adjustable"
          accessibilityLabel={label} accessibilityHint="Skub til siden for at ændre værdien"
          accessibilityState={{ disabled }}
          accessibilityValue={{ min, max, now: value, text: valueText }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (disabled) return;
            const direction = nativeEvent.actionName === "increment" ? 1 : -1;
            onChange(snap(value + direction * step));
          }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          onStartShouldSetResponder={() => !disabled}
          onResponderGrant={changeFromTouch} onResponderMove={changeFromTouch}>
          <View pointerEvents="none" style={styles.sliderTrack}>
            <View style={[styles.sliderFill, { width: percent + "%" }]} />
            <View style={[styles.sliderThumb, { left: percent + "%" }]} />
          </View>
        </View>
      )}
      <View style={styles.sliderLabels}>
        {ticks.map((tick) => <Text style={styles.small} key={tick}>{tick}</Text>)}
      </View>
    </View>
  );
}

function PercentileSlider({ value, onChange }) {
  const { t } = useLanguage();
  return <NumberSlider value={value} onChange={onChange} min={percentileMin} max={percentileMax} step={percentileStep}
    snap={snapPercentile} label={t("Vælg en percentil")} valueText={value + ". percentil"} ticks={["5 %", "50 %", "95 %"]} />;
}

function DurationSlider({ minutes, onChange, label, busy }) {
  const { t } = useLanguage();
  return (
    <View>
      <View style={styles.durationHeading}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.durationValue} accessibilityLiveRegion="polite">{minutes}{" " + t("min.")}</Text>
      </View>
      <NumberSlider value={minutes} onChange={onChange} min={durationMin} max={durationMax} step={durationStep}
        snap={snapDuration} label={label} valueText={minutes + " minutter"} ticks={["15 min.", "45 min.", "75 min."]} disabled={busy} />
    </View>
  );
}

function ExerciseVideoLink({ exercise }) {
  const { t } = useLanguage();
  const [unavailable, setUnavailable] = useState(false);
  const url = videoForExercise(exercise);
  if (!url) return null;
  const label = "Se video for " + exercise + " på YouTube";
  const contents = (
    <>
      <Icon name="play" color={palette.accentText} />
      <Text style={styles.editText}>{t("Se video")}</Text>
    </>
  );
  if (Platform.OS === "web") {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" aria-label={label}
        style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "8px 4px", textDecoration: "none" }}>
        {contents}
      </a>
    );
  }
  return unavailable ? <Text style={styles.small} accessibilityRole="alert">{t("Videoen kunne ikke åbnes.")}</Text> : (
    <Pressable accessibilityRole="link" accessibilityLabel={label} style={styles.videoLink}
      onPress={() => Linking.openURL(url).catch(() => setUnavailable(true))}>
      {contents}
    </Pressable>
  );
}

function BenchmarkCard({ exercise, profile, group, best, onMeasure, busy }) {
  const { t } = useLanguage();
  const details = referenceExercises[exercise];
  const [percentile, setPercentile] = useState(50);
  const [measureOpen, setMeasureOpen] = useState(false);
  const [input, setInput] = useState("");
  const raw = input.trim();
  const value = Number(raw.replace(",", "."));
  const valid = /^\d+(?:[,.]\d{1,2})?$/.test(raw) && value >= 0 && value <= 300
    && (details.unit !== "gentagelser" || Number.isInteger(value));
  const estimate = group ? estimatedPerformance(exercise, profile.age, percentile, group) : null;
  const position = best?.value != null && group ? estimatePercentile(exercise, profile.age, group, best.value) : null;
  return (
    <View style={styles.cardPad}>
      <Text accessibilityRole="header" style={styles.heading}>{t(details.label)} · {profile.age} {t("år")}{group ? " · " + t(comparisonGroups[group]) : ""}</Text>
      {!group ? <Text style={styles.body}>{t("Vælg en referencegruppe for at se estimaterne.")}</Text> : estimate == null
        ? <Text style={styles.body}>{t("Estimaterne dækker 18–100 år.")}</Text> : <>
          <View style={styles.estimateBox}>
            <Text style={styles.referenceMarker}>{t("Modelestimat ved") + " "}{percentile}{t(". percentil")}</Text>
            <Text style={styles.estimateValue} accessibilityLiveRegion="polite">{t("Ca.") + " "}{numbers.format(estimate)} {t(details.unit)}</Text>
            <Text style={styles.small}>{t(details.method)}</Text>
          </View>
          <PercentileSlider value={percentile} onChange={setPercentile} />
          <Text style={styles.small}>{t("I modellen ligger cirka") + " "}{percentile}{ " " + t("% på eller under det viste niveau. Træk i bjælken for at skifte percentil.")}</Text>
          {!!details.uncertainty && <Text style={styles.small}>{t(details.uncertainty)}</Text>}
        </>}
      <View style={styles.suggestionBox}>
        <Text style={styles.label}>{t("Dit bedste sammenlignelige resultat")}</Text>
        {best?.value != null ? <>
          <Text style={styles.cardTitle}>{numbers.format(best.value)} {t(details.unit)}
            {position !== null && " · " + t("Ca.") + " P" + position}</Text>
          {best.estimated ? <Text style={styles.small}>{t("Estimeret 1RM ud fra")} {best.reps} × {kg(best.weight)} · {dateShort.format(new Date(best.date))}</Text>
            : <Text style={styles.small}>{dateShort.format(new Date(best.date))}</Text>}
          {position !== null && <Text style={styles.small}>{t("P viser din omtrentlige placering i modellen.")}</Text>}
        </> : <Text style={styles.small}>{t(manualBenchmarkExercises.has(exercise)
          ? "Gem en måling udført efter metoden ovenfor."
          : exercise === "pushup" ? "Registrér et sæt almindelige armbøjninger med kropsvægt."
            : "Registrér 1–10 gentagelser med stang i et afsluttet pas.")}</Text>}
        {best?.heaviest && <Text style={styles.small}>{t("Tungeste loggede sæt")} · {kg(best.heaviest.weight)} × {best.heaviest.reps}</Text>}
        {manualBenchmarkExercises.has(exercise) && (measureOpen ? <>
          <Text style={styles.small}>{t(details.method)}</Text>
          <Field label={t("Dit resultat") + " (" + t(details.unit) + ")"} value={input} onChangeText={setInput}
            keyboardType="decimal-pad" maxLength={7} editable={!busy} />
          <View style={styles.inlineActions}>
            <Action label={t("Gem måling")} disabled={busy || !valid} onPress={async () => {
              if (await onMeasure(exercise, value)) { setInput(""); setMeasureOpen(false); }
            }} />
            <Action label={t("Annullér")} variant="secondary" disabled={busy} onPress={() => setMeasureOpen(false)} />
          </View>
        </> : <Action label={t("Registrér måling")} variant="secondary" disabled={busy} onPress={() => setMeasureOpen(true)} />)}
      </View>
      <Text style={styles.small}>{t("Modelestimater. Kropsvægt, teknik og træningserfaring påvirker sammenligningen.")}</Text>
    </View>
  );
}

function AgeProgress({ profile, exercise, onExercise, onEdit, workouts, measurements, onMeasure, busy }) {
  const { t } = useLanguage();
  const [group, setGroup] = useState(profile.comparisonGroup ?? null);
  if (profile.age == null) {
    return <Empty icon="progress" title={t("Se din aldersgruppe")}
      description={t("Angiv din alder for at se estimater for dit alderstrin.")}
      action={<Action label={t("Angiv alder")} onPress={onEdit} icon="arrow" />} />;
  }
  const selectedGroup = Object.hasOwn(comparisonGroups, group) ? group : null;
  return <>
    <View style={styles.activeCard}>
      <View style={styles.flex}>
        <Text style={styles.cardTitle}>{t("Din alder ·") + " "}{profile.age} {t("år")}</Text>
        <Text style={styles.small}>{t("Illustrative estimater")}</Text>
      </View>
      <Pressable onPress={onEdit} accessibilityRole="button" style={styles.editButton}>
        <Text style={styles.editText}>{t("Redigér")}</Text>
      </Pressable>
    </View>
    <Section title={t("Referencegruppe")}>
      <View style={styles.chips}>
        {Object.entries(comparisonGroups).map(([id, label]) => <Chip key={id} label={t(label)} selected={id === selectedGroup} onPress={() => setGroup(id)} />)}
      </View>
    </Section>
    <Section title={t("Vælg øvelse")}>
      <View style={styles.chips}>
        {Object.entries(referenceExercises).map(([id, item]) => <Chip key={id} label={t(item.label)}
          selected={exercise === id} onPress={() => onExercise(id)} />)}
      </View>
      <BenchmarkCard key={exercise} exercise={exercise} profile={profile} group={selectedGroup}
        best={bestComparisonResult(exercise, workouts, measurements)} onMeasure={onMeasure} busy={busy} />
    </Section>
  </>;
}

function ExerciseCatalog({ favorites, historyNames, onToggle, onUse, onBack, busy }) {
  const { t, language } = useLanguage();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState(null);
  const [limit, setLimit] = useState(30);
  const [onlySaved, setOnlySaved] = useState(false);
  const chosen = new Set(favorites.map(searchKey));
  const names = searchExercises(query, group, [...historyNames, ...favorites]);
  const shown = onlySaved ? names.filter(({ name }) => chosen.has(searchKey(name))) : names;
  const candidate = query.trim().replace(/\s+/g, " ");
  const canAdd = !onlySaved && candidate.length >= 2 && !names.some(({ name }) => searchKey(name) === searchKey(candidate))
    && !chosen.has(searchKey(candidate));
  return <>
    <Action label={t("Tilbage")} icon="back" variant="secondary" style={styles.back} onPress={onBack} />
    <Header title={t("Øvelseskatalog")} description={new Intl.NumberFormat(language).format(catalogSize) + " " + t("øvelser i kataloget")} />
    <View style={styles.cardPad}>
      <Field label={t("Søg øvelser")} value={query} onChangeText={(text) => { setQuery(text); setLimit(30); }}
        placeholder={t("Navn, muskelgruppe eller udstyr")} maxLength={80} />
      <View style={styles.chips}>
        <Chip label={t("Alle øvelser")} selected={!onlySaved} onPress={() => { setOnlySaved(false); setGroup(null); setLimit(30); }} />
        <Chip label={t("Mine øvelser") + " · " + favorites.length} selected={onlySaved} onPress={() => { setOnlySaved(true); setGroup(null); setLimit(30); }} />
      </View>
      <View style={styles.chips}>
        {Object.entries(exerciseGroups).map(([id, label]) => <Chip key={id} label={t(label)} selected={group === id}
          onPress={() => { setGroup(group === id ? null : id); setLimit(30); }} />)}
      </View>
    </View>
    {!shown.length && <Text style={styles.small}>{t("Ingen øvelser matcher.")}</Text>}
    {shown.slice(0, limit).map(({ id, name, group: category }) => {
      const selected = chosen.has(searchKey(name));
      return <View style={styles.cardPad} key={id}>
        <View style={styles.accountBar}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t(name)}</Text>
            <Text style={styles.small}>{t(exerciseGroups[category])}</Text>
          </View>
          <Action label={t(selected ? "Fjern" : "Tilføj")} accessibilityLabel={t(selected ? "Fjern" : "Tilføj") + " " + name}
            variant="secondary" onPress={() => onToggle(name)} disabled={busy} />
        </View>
        {onUse && <Action label={t("Brug i dette pas")} accessibilityLabel={t("Brug i dette pas") + " · " + name}
          onPress={() => onUse(name)} disabled={busy} />}
      </View>;
    })}
    {canAdd && <Action label={t("Gem som egen øvelse") + " · " + candidate} variant="secondary" onPress={() => onToggle(candidate)} disabled={busy} />}
    {shown.length > limit && <Action label={t("Vis flere")} variant="secondary" onPress={() => setLimit(limit + 30)} />}
  </>;
}

function SetList({ sets, edit }) {
  const { t } = useLanguage();
  return (
    <View style={styles.card}>
      {sets.map((set, index) => {
        const content = (
          <>
            <Text style={styles.setNumber}>{String(index + 1).padStart(2, "0")}</Text>
            <View style={styles.flex}>
              <Text style={styles.setTitle}>{set.exercise}</Text>
              <Text style={styles.small}>{setSummary(set)}</Text>
            </View>
            {!!edit && <Text style={styles.editText}>{t("Ret")}</Text>}
          </>
        );
        const rowStyle = [styles.setRow, index > 0 && styles.rowBorder];
        return edit ? (
          <Pressable
            key={set.id}
            accessibilityRole="button"
            accessibilityLabel={"Ret sæt " + (index + 1) + ", " + set.exercise + ", " + setSummary(set)}
            onPress={() => edit(set)}
            style={({ pressed }) => [...rowStyle, pressed && styles.pressed]}
          >{content}</Pressable>
        ) : <View key={set.id} style={rowStyle}>{content}</View>;
      })}
    </View>
  );
}

function Workout({ active, suggestedSession, workouts, form, setForm, onChoose, onStart, onStartSuggested, onSet, onEdit, onCancelEdit, onUndoSet, canUndoSet,
  onFinish, onDiscard, busy, onFormLayout, localMessage, plannedEquipment, onReplaceExercise, templates = [],
  onStartTemplate, onDeleteTemplate, restSeconds = 90, onRestChange, onRestPreference, favorites, onCatalog }) {
  const { t } = useLanguage();

  if (!active) {
    const isToday = suggestedSession?.date === dayKey(new Date());
    return (
      <>
        <Header title={t("Træn")} description={t("Registrér dine øvelser ét sæt ad gangen.")} />
        <Action label={t("Øvelseskatalog")} variant="secondary" icon="plus" onPress={onCatalog} disabled={busy} />
        {suggestedSession ? (
          <View style={styles.cardPad}>
            <Text style={styles.eyebrow}>{isToday ? t("Dagens pas") : fullDate(dateFromKey(suggestedSession.date))}</Text>
            <Text style={styles.cardTitle}>{suggestedSession.name}</Text>
            <Text style={styles.small}>{suggestedSession.focus}{" " + t("· ca.") + " "}{suggestedSession.minutes}{" " + t("min.")}</Text>
            <Text style={styles.body}>{suggestedSession.exercises.map(({ name }) => name).join(" · ")}</Text>
            <Action label={isToday ? "Start dagens pas" : "Start valgt pas"} icon="train" onPress={onStartSuggested} disabled={busy} />
            <ShortWorkout key={suggestedSession.date + suggestedSession.planId} session={suggestedSession}
              onStart={(session) => onStart(null, session)} busy={busy} />
            <Action label={t("Start uden plan")} variant="secondary" onPress={() => onStart()} disabled={busy} />
          </View>
        ) : (
          <Empty
            icon="train" title={t("Start et træningspas")}
            description={t("Start et nyt pas, og se tilbage på vægt og gentagelser næste gang.")}
            action={<Action label={t("Start træning")} icon="plus" onPress={() => onStart()} disabled={busy} />}
          />
        )}
        {templates.length > 0 && <SavedTemplates templates={templates} onStart={onStartTemplate} onDelete={onDeleteTemplate} busy={busy} />}
        {workouts.length > 0 && (
          <Section title={t("Træn som sidst")}>
            <Text style={styles.body}>{t("Genbrug øvelserne fra dit seneste pas. Du registrerer dagens sæt undervejs.")}</Text>
            <Action label={t("Brug seneste pas")} icon="arrow" variant="secondary" onPress={() => onStart(workouts[0])} disabled={busy} />
          </Section>
        )}
      </>
    );
  }
  const suggestions = [...new Set([...(active.suggestions ?? []), ...favorites])].slice(0, 8);
  const change = (field) => (value) => setForm((previous) => ({ ...previous, [field]: value }));
  const timed = isTimedEntry(form);
  const prescription = active.plannedSession ?? active.templateSession;
  const plannedExercise = prescription?.exercises.find(({ name }) => exerciseKey(name) === exerciseKey(form.exercise));
  const loggedForExercise = plannedExercise ? countExerciseSets(active, plannedExercise.name) : null;
  const setIndex = form.editId ? active.sets.filter((set) => exerciseKey(set.exercise) === exerciseKey(form.exercise))
    .findIndex((set) => set.id === form.editId) : countExerciseSets(active, form.exercise);
  const historySets = previousExerciseSets(workouts, form.exercise, timed);
  const lastSet = historySets[setIndex];
  const recommendation = !form.editId && nextSetSuggestion(historySets, setIndex, plannedExercise?.target);
  const exerciseSets = active.sets.filter((set) => exerciseKey(set.exercise) === exerciseKey(form.exercise) && (set.seconds != null) === timed);
  const setCount = Math.max(exerciseSets.length + Number(!plannedExercise), plannedExercise?.sets ?? 0);
  const nextRow = !form.editId ? exerciseSets.length : -1;
  const valid = (() => {
    try { readSet(form.exercise, form.reps, form.weight, timed); return true; }
    catch { return false; }
  })();
  function nudge(field, delta) {
    const current = form[field].trim();
    const number = Number(current.replace(",", "."));
    const minimum = field === "weight" ? 0 : 1;
    const value = current && Number.isFinite(number) ? Math.max(minimum, number + delta)
      : Math.max(minimum, delta);
    change(field)(String(Number(value.toFixed(10))).replace(".", ","));
  }
  return (
    <>
      <Header title={t("Træn")} description={"Startet kl. " + timeFormat.format(new Date(active.startedAt))} />
      <View style={styles.activeCard}>
        <View style={styles.activeDot} />
        <View style={styles.flex}>
          <Text style={styles.cardTitle}>{active.name}</Text>
          <Text style={styles.small}>{plural(active.sets.length, "registreret sæt", "registrerede sæt")}
            {active.plannedSession ? " · ca. " + active.plannedSession.minutes + " min." : ""}</Text>
        </View>
      </View>
      <View style={styles.cardPad} onLayout={onFormLayout}>
        <Text accessibilityRole="header" style={styles.heading}>{form.editId ? t("Ret sæt") : form.exercise.trim() ? t("Næste sæt") : t("Registrér sæt")}</Text>
        {!!form.exercise.trim() && !form.editId && <Text style={styles.cardTitle}>{form.exercise} · {t("Sæt")} {setIndex + 1}</Text>}
        {!form.editId && valid && <>
          <Text style={styles.small}>{form.reps} {timed ? t("sek.") : t("gentagelser")}
            {!timed && " · " + kg(Number(form.weight.replace(",", ".")))}</Text>
          <Action label={t("Gem sæt")} icon="plus" onPress={onSet} disabled={busy} />
        </>}
        {!!localMessage && <Text accessibilityLiveRegion="polite" style={localMessage.error ? styles.errorText : styles.successText}>{t(localMessage.text)}</Text>}
        {canUndoSet && !form.editId && <Action label={t("Fortryd seneste sæt")} onPress={onUndoSet} disabled={busy} variant="secondary" />}
        {recommendation && <View style={styles.suggestionBox}>
          <Text style={styles.label}>{t("Forslag til næste sæt")} · {recommendation.reps} {t("gentagelser")} · {kg(recommendation.weight)}</Text>
          <Text style={styles.small}>{t(recommendation.reason)}</Text>
          <Action label={t("Brug forslaget")} variant="secondary" disabled={busy} onPress={() => setForm((previous) => ({
            ...previous, reps: String(recommendation.reps), weight: String(recommendation.weight).replace(".", ","),
          }))} />
        </View>}
        {plannedExercise && !form.editId && <Text style={styles.small}>
          {loggedForExercise}{" " + t("af") + " "}{plannedExercise.sets}{" " + t("planlagte sæt ·") + " "}{plannedExercise.target}
        </Text>}
        {!!lastSet && <Text style={styles.small}>{t("Sidst · sæt") + " "}{setIndex + 1} · {setSummary(lastSet)}</Text>}
        {!form.editId && (
          <View style={styles.chips}>
            {suggestions.map((name) => (
              <Chip
                key={name}
                label={name}
                selected={exerciseKey(form.exercise) === exerciseKey(name)}
                onPress={() => onChoose(name)}
                disabled={busy}
              />
            ))}
          </View>
        )}
        {!form.editId && <Action label={t("Øvelseskatalog")} variant="secondary" icon="plus" onPress={onCatalog} disabled={busy} />}
        <Field label={t("Øvelse")} value={form.exercise} onChangeText={change("exercise")} placeholder={t("Fx bænkpres")} maxLength={80} editable={!busy} />
        {!active.plannedSession?.exercises.some(({ name }) => exerciseKey(name) === exerciseKey(form.exercise)) &&
          <ExerciseVideoLink key={form.exercise} exercise={form.exercise} />}
        <View style={styles.fieldsRow}>
          <Field column label={timed ? "Sekunder pr. side" : t("Gentagelser")} value={form.reps} onChangeText={change("reps")}
            placeholder={timed ? "Fx 20" : t("Fx 12")} keyboardType="number-pad" maxLength={6} editable={!busy} />
          {!timed && <Field column label={t("Vægt (kg)")} value={form.weight} onChangeText={change("weight")} placeholder={t("Fx 7,5")} keyboardType="decimal-pad" maxLength={20} editable={!busy} />}
        </View>
        {!!form.exercise.trim() && <View style={styles.fieldsRow}>
          <View style={[styles.inlineActions, styles.flex]}>
            <Action label="−1" accessibilityLabel={t(timed ? "Træk ét sekund fra" : "Træk én gentagelse fra")} variant="secondary" onPress={() => nudge("reps", -1)} disabled={busy} />
            <Action label="+1" accessibilityLabel={t(timed ? "Læg ét sekund til" : "Læg én gentagelse til")} variant="secondary" onPress={() => nudge("reps", 1)} disabled={busy} />
          </View>
          {!timed && <View style={[styles.inlineActions, styles.flex]}>
            <Action label="−2,5" accessibilityLabel={t("Træk 2,5 kg fra")} variant="secondary" onPress={() => nudge("weight", -2.5)} disabled={busy} />
            <Action label="+2,5" accessibilityLabel={t("Læg 2,5 kg til")} variant="secondary" onPress={() => nudge("weight", 2.5)} disabled={busy} />
          </View>}
        </View>}
        {!timed && <Text style={styles.small}>{t("Indtast 0 ved kropsvægt.")}</Text>}
        {(form.editId || !valid) && <Action label={t(form.editId ? "Gem ændring" : "Gem sæt")} icon={form.editId ? "check" : "plus"}
          onPress={onSet} disabled={busy || !valid} />}
        {!!form.exercise.trim() && !!setCount && <View style={styles.setTable}>
          <View style={styles.setTableRow}>
            <Text style={styles.setTableIndex}>{t("Sæt")}</Text>
            {["Sidst", "Mål", "I dag"].map((label) => <Text key={label} style={[styles.flex, styles.label]}>{t(label)}</Text>)}
          </View>
          {Array.from({ length: setCount }, (_, index) => {
            const recorded = exerciseSets[index];
            const todayValue = recorded ? setSummary(recorded)
              : index === nextRow && valid ? form.reps + (timed ? " sek." : " × " + kg(Number(form.weight.replace(",", ".")))) : "—";
            const content = <>
              <Text style={[styles.setTableIndex, index === nextRow && styles.chartLatest]}>{index + 1}</Text>
              <Text style={[styles.flex, styles.small]}>{historySets[index] ? setSummary(historySets[index]) : "—"}</Text>
              <Text style={[styles.flex, styles.small]}>{plannedExercise?.target ? t(plannedExercise.target) : "—"}</Text>
              <Text style={[styles.flex, styles.small, index === nextRow && styles.chartLatest]}>{todayValue}</Text>
            </>;
            return recorded ? <Pressable key={index} accessibilityRole="button"
              accessibilityLabel={t("Ret sæt") + " " + (index + 1) + " · " + todayValue} disabled={busy}
              onPress={() => onEdit(recorded)} style={styles.setTableRow}>{content}</Pressable>
              : <View key={index} style={styles.setTableRow}>{content}</View>;
          })}
        </View>}
        {form.editId && <Action label={t("Annullér ændring")} variant="secondary" onPress={onCancelEdit} disabled={busy} />}
      </View>
      <RestTimer rest={active.rest} preference={restSeconds} onChange={onRestChange} onPreference={onRestPreference} busy={busy} />
      {prescription && (
        <Section title={t("Øvelser i planen")}>
          <PlannedExercises session={prescription} equipment={plannedEquipment} busy={busy}
            recordedSets={active.sets} onReplace={active.plannedSession ? onReplaceExercise : undefined} />
        </Section>
      )}
      {active.sets.length > 0 ? (
        <Section title={t("Sæt i dette pas")}>
          <SetList sets={active.sets} edit={busy ? null : onEdit} />
          <Action label={t("Fortsæt til evaluering")} icon="arrow" variant="secondary" onPress={onFinish} disabled={busy || !!form.editId} />
          <RemoveWorkout key={active.id} label={t("Slet igangværende pas")}
            message="De sæt, du har registreret i dette pas, bliver slettet." onConfirm={() => onDiscard(active.id)} busy={busy} />
        </Section>
      ) : (
        <Action label={t("Annullér tomt pas")} variant="secondary" onPress={() => onDiscard()} disabled={busy} />
      )}
    </>
  );
}

function formatRest(seconds) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function RestTimer({ rest, preference, onChange, onPreference, busy }) {
  const { t } = useLanguage();
  const [now, setNow] = useState(Date.now);
  const [showSettings, setShowSettings] = useState(false);
  const end = rest?.endsAt;
  useEffect(() => {
    setNow(Date.now());
    if (!end || end <= Date.now()) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= end) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [end]);
  const seconds = end ? Math.max(0, Math.ceil((end - now) / 1000)) : 0;
  return (
    <View style={styles.cardPad}>
      <View style={styles.calendarHeader}>
        <View style={styles.flex}>
          <Text style={styles.cardTitle}>{t("Pause")}</Text>
          <Text style={styles.small}>{!end ? preference ? t("Starter efter et nyt sæt") : t("Automatisk pause er slået fra")
            : seconds ? "Tid tilbage" : "Pausen er slut"}</Text>
        </View>
        {!!end && <Text style={styles.durationValue} accessibilityRole="timer">{formatRest(seconds)}</Text>}
        <Action label={t("Indstil")} accessibilityLabel={t("Indstil pausetimer")} variant="secondary" onPress={() => setShowSettings(!showSettings)} disabled={busy} />
      </View>
      {seconds > 0 && (
        <View style={styles.inlineActions}>
          <Chip label={t("−15 sek.")} onPress={() => onChange(-15)} disabled={busy} />
          <Chip label={t("+15 sek.")} onPress={() => onChange(15)} disabled={busy} />
          <Chip label={t("Spring pause over")} onPress={() => onChange(null)} disabled={busy} />
        </View>
      )}
      {!seconds && preference > 0 && <Action label={t("Start pause")} variant="secondary" onPress={() => onChange("start")} disabled={busy} />}
      {showSettings && <View style={styles.chips}>
        {[0, 60, 90, 120, 180].map((value) => <Chip key={value} label={value ? formatRest(value) : t("Fra")}
          selected={preference === value} onPress={() => { onPreference(value); setShowSettings(false); }} disabled={busy} />)}
      </View>}
    </View>
  );
}

function SavedTemplates({ templates, onStart, onDelete, busy }) {
  const { t } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const [removing, setRemoving] = useState(null);
  return (
    <Section title={t("Skabeloner")}>
      <Action label={expanded ? "Skjul skabeloner" : "Vis gemte skabeloner"} variant="secondary" onPress={() => setExpanded(!expanded)} />
      {expanded && templates.map((template) => (
        <View key={template.id} style={styles.cardPad}>
          <Text style={styles.cardTitle}>{template.name}</Text>
          <Text style={styles.small}>{template.exercises.map(({ name }) => name).join(" · ")}</Text>
          {removing === template.id ? (
            <View style={styles.inlineActions}>
              <Action label={t("Fjern skabelon")} variant="danger" disabled={busy} onPress={async () => {
                if (await onDelete(template.id)) setRemoving(null);
              }} />
              <Action label={t("Behold")} variant="secondary" disabled={busy} onPress={() => setRemoving(null)} />
            </View>
          ) : <View style={styles.inlineActions}>
            <Action label={t("Start som træning")} onPress={() => onStart(template)} disabled={busy} />
            <Action label={t("Slet skabelon")} variant="secondary" onPress={() => setRemoving(template.id)} disabled={busy} />
          </View>}
        </View>
      ))}
    </Section>
  );
}

function Evaluation({ active, review, setReview, onBack, onSave, busy }) {
  const { t } = useLanguage();
  const update = (field) => (value) => setReview((previous) => ({ ...previous, [field]: value }));
  return (
    <>
      <Action label={t("Tilbage til passet")} variant="secondary" icon="back" onPress={onBack} disabled={busy} style={styles.back} />
      <Header title={t("Evaluér dit pas")} description={plural(active.sets.length, "sæt registreret", "sæt registreret") + ". Giv passet et navn, og tilføj en vurdering, hvis du vil."} />
      <View style={styles.cardPad}>
        <Field label={t("Navn på træningspas")} value={review.name} onChangeText={update("name")} placeholder={t("Fx Overkrop")} maxLength={50} editable={!busy} />
        <View>
          <Text style={styles.label}>{t("Hvordan føltes træningen?")}</Text>
          <View style={styles.chips}>
            {ratings.map((label, index) => (
              <Chip label={t(label)} key={label} selected={review.rating === index}
                onPress={() => update("rating")(review.rating === index ? null : index)} disabled={busy} />
            ))}
          </View>
        </View>
        <Field label={t("Note (valgfri)")} value={review.note} onChangeText={update("note")}
          placeholder={t("Fx god teknik, sidste sæt var tungt")} multiline maxLength={500} editable={!busy} />
        <Action label={t("Afslut og gem pas")} icon="check" onPress={onSave} disabled={busy} />
      </View>
    </>
  );
}

function History({ workouts, detail, onDetails, onBack, onStart, onShare, onEdit, onDelete, onSaveTemplate, busy }) {
  const { t } = useLanguage();
  if (detail) {
    return (
      <>
        <Action label={t("Tilbage til historik")} variant="secondary" icon="back" style={styles.back} onPress={onBack} />
        <Header eyebrow={fullDate(detail.completedAt)} title={detail.name} description={plural(detail.sets.length, "registreret sæt", "registrerede sæt")} />
        <Action label={t("Redigér træningspas")} variant="secondary" onPress={onEdit} disabled={busy} />
        <SaveTemplate key={detail.id} workout={detail} onSave={onSaveTemplate} busy={busy} />
        {(detail.rating != null || !!detail.note) && (
          <Section title={t("Evaluering")}>
            <View style={styles.cardPad}>
              {detail.rating != null && <Text style={styles.cardTitle}>{ratings[detail.rating]}</Text>}
              {!!detail.note && <Text style={styles.body}>{detail.note}</Text>}
            </View>
          </Section>
        )}
        <Section title={t("Alle sæt")}><SetList sets={detail.sets} />
          {onShare && <Action label={t("Del dette pas")} variant="secondary" onPress={() => onShare(detail.id)} disabled={busy} />}</Section>
        <RemoveWorkout key={detail.id} label={t("Slet træningspas")}
          message="Passet, dets sæt og evalueringen fjernes fra historikken og dine fremskridt."
          onConfirm={() => onDelete(detail.id)} busy={busy} />
      </>
    );
  }
  return (
    <>
      <Header title={t("Historik")} description={workouts.length ? plural(workouts.length, "gemt træningspas", "gemte træningspas") : "Dine afsluttede træningspas."} />
      {workouts.length ? workouts.map((workout) => (
        <WorkoutCard key={workout.id} workout={workout} onPress={() => onDetails(workout.id)} />
      )) : (
        <Empty
          icon="history" title={t("Din historik starter her")}
          description={t("Når du afslutter et pas, kan du finde alle sættene og din evaluering her.")}
          action={<Action label={t("Gå til træning")} icon="arrow" variant="secondary" onPress={onStart} />}
        />
      )}
    </>
  );
}

function SaveTemplate({ workout, onSave, busy }) {
  const { t } = useLanguage();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(workout.name);
  if (!editing) return <Action label={t("Gem som skabelon")} variant="secondary" onPress={() => setEditing(true)} disabled={busy || !workout.sets.length} />;
  return (
    <View style={styles.cardPad}>
      <Field label={t("Navn på skabelon")} value={name} onChangeText={setName} maxLength={50} editable={!busy} />
      <View style={styles.inlineActions}>
        <Action label={t("Gem skabelon")} onPress={async () => {
          if (await onSave(workout, name.trim())) setEditing(false);
        }} disabled={busy || !name.trim()} />
        <Action label={t("Annullér")} variant="secondary" onPress={() => setEditing(false)} disabled={busy} />
      </View>
    </View>
  );
}

function EditWorkout({ workout, onCancel, onSave, onEntryLayout, busy }) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState(() => ({ ...workout, sets: [...workout.sets] }));
  const [entry, setEntry] = useState(null);
  const [message, setMessage] = useState("");
  const update = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  const changeEntry = (key) => (value) => {
    setEntry((current) => ({ ...current, [key]: value }));
    setMessage("");
  };
  const closeEntry = () => { setEntry(null); setMessage(""); };

  function chooseSet(set) {
    setMessage("");
    setEntry(set ? setFormValues(set) : blankForm());
  }

  function applySet() {
    try {
      const values = readSet(entry.exercise, entry.reps, entry.weight, isTimedEntry(entry));
      if (entry.editId) {
        update("sets", draft.sets.map((set) => set.id === entry.editId ? replaceSetValues(set, values) : set));
      } else {
        update("sets", [...draft.sets, { ...values, id: makeId(), savedAt: new Date().toISOString() }]);
      }
      Keyboard.dismiss();
      closeEntry();
    } catch (validation) {
      setMessage(validation.message);
    }
  }

  function save() {
    const name = draft.name.trim();
    if (!name || draft.sets.length === 0) {
      setMessage(name ? "Tilføj mindst ét sæt, før du gemmer passet." : "Skriv et navn på passet.");
      return;
    }
    return onSave({ name, sets: draft.sets, rating: draft.rating, note: draft.note.trim() });
  }

  const timed = entry && isTimedEntry(entry);
  return (
    <>
      <Action label={t("Annullér redigering")} variant="secondary" icon="back" onPress={onCancel} disabled={busy} style={styles.back} />
      <Header eyebrow={fullDate(workout.completedAt)} title={t("Redigér træningspas")} />
      <View style={styles.cardPad}>
        <Field label={t("Navn på træningspas")} value={draft.name} onChangeText={(value) => update("name", value)} maxLength={50} editable={!busy} />
        <Text style={styles.label}>{t("Vurdering")}</Text>
        <View style={styles.chips}>
          {ratings.map((label, index) => <Chip key={label} label={t(label)} selected={draft.rating === index}
            onPress={() => update("rating", draft.rating === index ? null : index)} disabled={busy} />)}
        </View>
        <Field label={t("Note (valgfri)")} value={draft.note} onChangeText={(value) => update("note", value)}
          multiline maxLength={500} editable={!busy} />
      </View>
      <Section title={t("Sæt i passet")}>
        {!!draft.sets.length && <SetList sets={draft.sets} edit={entry || busy ? null : chooseSet} />}
        {entry ? (
          <View style={styles.cardPad} onLayout={onEntryLayout}>
            <Text style={styles.cardTitle}>{entry.editId ? t("Ret sæt") : t("Tilføj sæt eller øvelse")}</Text>
            <Field label={t("Øvelse")} value={entry.exercise} onChangeText={changeEntry("exercise")} placeholder={t("Fx squat")} maxLength={80} />
            <View style={styles.fieldsRow}>
              <Field column label={timed ? "Sekunder pr. side" : t("Gentagelser")} value={entry.reps} onChangeText={changeEntry("reps")} keyboardType="number-pad" maxLength={6} />
              {!timed && <Field column label={t("Vægt (kg)")} value={entry.weight} onChangeText={changeEntry("weight")} keyboardType="decimal-pad" maxLength={20} />}
            </View>
            {!timed && <Text style={styles.small}>{t("Indtast 0 ved kropsvægt.")}</Text>}
            {!!message && <Text accessibilityRole="alert" style={styles.errorText}>{message}</Text>}
            <Action label={entry.editId ? "Brug ændringen" : "Tilføj til passet"} icon="check" onPress={applySet} />
            <View style={styles.inlineActions}>
              <Action label={t("Fortryd sætændring")} variant="secondary" onPress={closeEntry} />
              {!!entry.editId && <Action label={t("Fjern sæt fra passet")} variant="secondary" onPress={() => {
                update("sets", draft.sets.filter((set) => set.id !== entry.editId));
                closeEntry();
              }} />}
            </View>
          </View>
        ) : <Action label={t("Tilføj sæt eller øvelse")} icon="plus" variant="secondary" onPress={() => chooseSet()} disabled={busy} />}
      </Section>
      {!entry && !!message && <Text accessibilityRole="alert" style={styles.errorText}>{message}</Text>}
      <Action label={t("Gem ændringer i passet")} icon="check" onPress={save} disabled={busy || !!entry} />
    </>
  );
}

function PlanPreferenceFields({ preferences, setPreferences, busy }) {
  const { t } = useLanguage();
  const update = (key, value) => setPreferences((current) => ({ ...current, [key]: value }));
  const { days, goal, equipment, minutes } = preferences;
  return (
    <>
      <Text style={styles.label}>{t("Træningsdage · vælg 1–4")}</Text>
      <View style={styles.chips}>
        {weekdays.map((label, index) => <Chip key={label} label={t(label)} selected={days.includes(index)}
          disabled={busy || (days.length >= 4 && !days.includes(index))}
          onPress={() => update("days", days.includes(index) ? days.filter((day) => day !== index) : [...days, index])} />)}
      </View>
      <Text style={styles.small}>{t("Fordel gerne dagene over ugen.")}</Text>
      <Text style={styles.label}>{t("Dit mål")}</Text>
      <View style={styles.chips}>
        {Object.entries(planGoals).map(([id, label]) => <Chip key={id} label={t(label)} selected={goal === id} disabled={busy} onPress={() => update("goal", id)} />)}
      </View>
      <Text style={styles.label}>{t("Udstyr")}</Text>
      <View style={styles.chips}>
        {Object.entries(planEquipment).map(([id, label]) => <Chip key={id} label={t(label)} selected={equipment === id} disabled={busy} onPress={() => update("equipment", id)} />)}
      </View>
      <DurationSlider minutes={minutes} onChange={(value) => update("minutes", value)} label={t("Standardtid pr. pas")} busy={busy} />
      <Text style={styles.small}>{t("Tiden inkluderer opvarmning og pauser.")}</Text>
    </>
  );
}

function PlanForm({ plan, defaults = defaultPreferences, onCancel, onSave, onPause, onDelete, busy }) {
  const { t } = useLanguage();
  const [preferences, setPreferences] = useState(plan ?? defaults);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const { days, goal, equipment, minutes } = preferences;
  const paused = plan?.enabled === false;
  return (
    <>
      <Action label={t("Tilbage til kalender")} variant="secondary" icon="back" onPress={onCancel} style={styles.back} disabled={busy} />
      <Header title={plan?.enabled ? t("Tilpas træningsplan") : paused ? t("Træningsplan på pause") : plan ? t("Brug din gemte plan") : t("Generér træningsplan")}
        description={t("Vælg træningsdage, mål og udstyr.")} />
      <View style={styles.cardPad}>
        <PlanPreferenceFields preferences={preferences} setPreferences={setPreferences} busy={busy} />
        <Action label={plan?.enabled ? t("Gem ændringer") : paused ? t("Genoptag plan") : plan ? t("Aktivér træningsplan") : t("Generér og aktivér plan")}
          icon="check" disabled={busy || !days.length}
          onPress={() => onSave({ days, goal, equipment, minutes })} />
      </View>
      {!!plan && <View style={styles.cardPad}>
        {confirmingDelete ? <>
          <Text style={styles.cardTitle}>{t("Slet træningsplanen?")}</Text>
          <Text style={styles.body}>{t("Gennemførte pas og dine egne planlagte pas bliver i kalenderen.")}</Text>
          <Action label={t("Bekræft sletning")} variant="danger" onPress={onDelete} disabled={busy} />
          <Action label={t("Annullér")} variant="secondary" onPress={() => setConfirmingDelete(false)} disabled={busy} />
        </> : <>
          {plan.enabled && <Action label={t("Pause")} accessibilityLabel={t("Sæt træningsplan på pause")} variant="secondary" onPress={onPause} disabled={busy} />}
          <Action label={t("Slet")} accessibilityLabel={t("Slet træningsplan")} variant="danger" onPress={() => setConfirmingDelete(true)} disabled={busy} />
        </>}
      </View>}
    </>
  );
}

const defaultReminders = { enabled: false, time: "17:00" };

function LanguageChoice({ onChange, disabled, compact = false }) {
  const { language, t } = useLanguage();
  return <View style={compact ? styles.authLanguages : styles.cardPad}>
    <Text style={compact ? styles.label : styles.cardTitle}>{t("Sprog")}</Text>
    {Platform.OS === "web" ? <select aria-label={t("Sprog")} value={language} disabled={disabled}
      onChange={(event) => onChange(event.target.value)} style={languageSelectStyle}>
      {supportedLanguages.map(({ code, name }) => <option key={code} value={code} lang={code}>{name}</option>)}
    </select> : <View style={styles.inlineActions}>
      {supportedLanguages.map(({ code, name }) => <Chip key={code} label={name} selected={language === code}
        disabled={disabled} onPress={() => onChange(code)} />)}
    </View>}
  </View>;
}

const languageSelectStyle = {
  fontFamily,
  color: palette.text, backgroundColor: palette.background, border: `1px solid ${palette.controlBorder}`,
  colorScheme: "dark", borderRadius: 10, padding: "8px 12px", minHeight: 44, font: "inherit",
};

function DisplayNameSettings({ name, onChange, busy }) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState(name);
  const next = draft.trim().replace(/\s+/g, " ");
  return <View style={styles.cardPad}>
    <Field label={t("Visningsnavn (valgfrit)")} value={draft} onChangeText={setDraft} maxLength={60}
      editable={!busy} autoComplete="name" onSubmitEditing={() => next !== name && onChange(next)} />
    <Text style={styles.small}>{t("Dit visningsnavn vises i appen. Lad feltet stå tomt for at vise dit brugernavn.")}</Text>
    <Action label={t("Gem navn")} variant="secondary" disabled={busy || next === name} onPress={() => onChange(next)} />
  </View>;
}

function AccountProfile({ name, profile, reminders, onEditAge, onReminderChange, onLogout, onLanguageChange, accountSettings, children, busy }) {
  const { t } = useLanguage();
  const [time, setTime] = useState(reminders.time);
  const [savedTime, setSavedTime] = useState(false);
  const [permission, setPermission] = useState(() => globalThis.Notification?.permission);
  const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);

  async function allowBrowserAlerts() {
    try {
      setPermission(await globalThis.Notification.requestPermission());
    } catch {
      setPermission("unavailable");
    }
  }

  return (
    <>
      <Header title={t("Profil")} description={name} />
      {accountSettings}
      <LanguageChoice onChange={onLanguageChange} disabled={busy} />
      <View style={styles.cardPad}>
        <Text style={styles.cardTitle}>{profile.age == null ? t("Alder") : `Alder · ${profile.age} år`}</Text>
        <Action label={profile.age == null ? t("Angiv alder") : t("Redigér alder")} variant="secondary" onPress={onEditAge} disabled={busy} />
      </View>
      <Section title={t("Notifikationer")}>
        <View style={styles.cardPad}>
          <View style={styles.accountBar}>
            <Text style={[styles.cardTitle, styles.flex]}>{t("Påmindelse om dagens træning")}</Text>
            <Switch accessibilityLabel={t("Påmindelse om dagens træning")} value={reminders.enabled}
              onValueChange={(enabled) => onReminderChange({ enabled })} disabled={busy} trackColor={{ true: palette.accentBorder }} />
          </View>
          <Text style={styles.small}>{t("Du får én påmindelse på dage med et planlagt pas, mens webappen er åben, og du er logget ind.")}</Text>
          {reminders.enabled && <>
            <Field label={t("Tidspunkt (TT:MM)")} value={time} onChangeText={(value) => {
              setTime(value);
              setSavedTime(false);
            }} editable={!busy} maxLength={5} />
            <Action label={t("Gem tidspunkt")} variant="secondary" disabled={busy || !validTime || time === reminders.time}
              onPress={async () => { if (await onReminderChange({ time })) setSavedTime(true); }} />
            {savedTime && <Text accessibilityLiveRegion="polite" style={styles.successText}>{t("Tidspunktet er gemt.")}</Text>}
            {permission === "default" && (
              <Action label={t("Tillad browsernotifikationer")} variant="secondary" onPress={allowBrowserAlerts} disabled={busy} />
            )}
            {permission === "granted" && <Text style={styles.small}>{t("Browsernotifikationer er tilladt.")}</Text>}
            {permission === "denied" && <Text style={styles.small}>{t("Browsernotifikationer er blokeret. Påmindelser vises inde i appen.")}</Text>}
            {permission === "unavailable" && <Text style={styles.small}>{t("Påmindelser vises inde i appen.")}</Text>}
          </>}
        </View>
      </Section>
      {children}
      <Action label={t("Log ud")} variant="secondary" onPress={onLogout} disabled={busy} />
    </>
  );
}

function ManualSessionForm({ date, session, templates, onCancel, onSave, busy }) {
  const { t } = useLanguage();
  const [name, setName] = useState(session?.name ?? "");
  const [minutes, setMinutes] = useState(session?.minutes ?? defaultPreferences.minutes);
  const [exercises, setExercises] = useState(() => session?.exercises ?? [
    { slot: makeId(), name: "", sets: "3", target: "" },
  ]);
  const [templateId, setTemplateId] = useState(null);
  const names = exercises.map((exercise) => exerciseKey(exercise.name));
  const duplicates = new Set(names.filter(Boolean)).size < names.filter(Boolean).length;
  const valid = name.trim() && names.every(Boolean) && !duplicates &&
    exercises.every(({ sets }) => /^\d+$/.test(String(sets).trim()) && Number(sets) >= 1 && Number(sets) <= 99);

  function useTemplate(template) {
    setTemplateId(template.id);
    setName(template.name);
    setExercises(template.exercises.map((exercise) => ({ ...exercise, slot: makeId() })));
  }

  function updateExercise(slot, field, value) {
    setExercises((current) => current.map((exercise) =>
      exercise.slot === slot ? { ...exercise, [field]: value } : exercise));
  }

  return (
    <>
      <Action label={t("Tilbage til kalender")} variant="secondary" icon="back" onPress={onCancel} style={styles.back} disabled={busy} />
      <Header title={session ? t("Redigér træningspas") : t("Sammensæt dit træningspas")} description={fullDate(dateFromKey(date))} />
      <View style={styles.cardPad}>
        {!!templates.length && <>
          <Text style={styles.label}>{t("Brug en gemt skabelon")}</Text>
          <View style={styles.chips}>
            {templates.map((template) => <Chip key={template.id} label={template.name}
              selected={templateId === template.id} onPress={() => useTemplate(template)} disabled={busy} />)}
          </View>
        </>}
        <Field label={t("Navn på træningspas")} value={name} onChangeText={setName} placeholder={t("Fx Bryst og ryg")} editable={!busy} />
        <DurationSlider minutes={minutes} onChange={setMinutes} label={t("Tid til dette pas")} busy={busy} />
      </View>
      {exercises.map((exercise, index) => (
        <View key={exercise.slot} style={styles.cardPad}>
          <Field label={"Øvelse " + (index + 1)} value={exercise.name} placeholder={t("Fx Bænkpres")} editable={!busy}
            onChangeText={(value) => updateExercise(exercise.slot, "name", value)} />
          <View style={styles.fieldsRow}>
            <Field label={t("Sæt")} column value={String(exercise.sets)} keyboardType="number-pad" editable={!busy}
              onChangeText={(value) => updateExercise(exercise.slot, "sets", value)} />
            <Field label={t("Mål (valgfrit)")} column value={exercise.target} placeholder={t("Fx 8–12 reps")} editable={!busy}
              onChangeText={(value) => updateExercise(exercise.slot, "target", value)} />
          </View>
          {exercises.length > 1 && <Action label={t("Fjern øvelse")} accessibilityLabel={"Fjern øvelse " + (index + 1)} variant="secondary"
            disabled={busy} onPress={() => setExercises((current) => current.filter(({ slot }) => slot !== exercise.slot))} />}
        </View>
      ))}
      {!!duplicates && <Text accessibilityRole="alert" style={styles.errorText}>{t("Angiv det samlede antal sæt for hver øvelse.")}</Text>}
      <Action label={t("Tilføj øvelse")} icon="plus" variant="secondary" disabled={busy}
        onPress={() => setExercises((current) => [...current, { slot: makeId(), name: "", sets: "3", target: "" }])} />
      <Action label={t("Gem pas i kalenderen")} icon="check" disabled={busy || !valid} onPress={() => onSave({
        name: name.trim(), minutes,
        exercises: exercises.map((exercise) => ({
          ...exercise, name: exercise.name.trim(), sets: Number(exercise.sets),
          target: exercise.target.trim() || (timedExercise(exercise.name) ? "Sekunder pr. side" : "Vælg gentagelser og vægt"),
        })),
      })} />
    </>
  );
}

function PlannedExercises({ session, equipment = session.equipment, recordedSets = [], onReplace, busy }) {
  const { t } = useLanguage();
  const [choosingSlot, setChoosingSlot] = useState(null);
  const [remember, setRemember] = useState(false);
  const loggedNames = new Set(recordedSets.map(({ exercise }) => exerciseKey(exercise)));
  return (
    <View style={styles.card}>
      {session.exercises.map((exercise, index) => {
        const { slot, name, sets, target } = exercise;
        const choices = onReplace && !loggedNames.has(exerciseKey(name)) ? replacementsFor(session, exercise, equipment) : [];
        const expanded = choosingSlot === slot && choices.length > 0;
        return (
          <View key={slot} style={index > 0 && styles.rowBorder}>
            <View style={styles.setRow}>
              <Text style={styles.setNumber}>{String(index + 1).padStart(2, "0")}</Text>
              <View style={styles.flex}>
                <Text style={styles.setTitle}>{name}</Text>
                <Text style={styles.small}>{sets}{" " + t("sæt ·") + " "}{target}</Text>
                {!!choices.length && (
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded, disabled: busy }}
                    accessibilityLabel={"Skift øvelse: " + name} disabled={busy}
                    onPress={() => { setChoosingSlot(expanded ? null : slot); setRemember(false); }} style={styles.swapButton}>
                    <Text style={styles.editText}>{expanded ? "Luk alternativer" : t("Skift øvelse")}</Text>
                  </Pressable>
                )}
              </View>
              <ExerciseVideoLink key={name} exercise={name} />
            </View>
            {expanded && (
              <View style={styles.swapChoices}>
                <Text style={styles.label}>{t("Alternativer til") + " "}{name}</Text>
                <View style={styles.chips}>
                  <Chip label={t("Kun dette pas")} selected={!remember} onPress={() => setRemember(false)} disabled={busy} />
                  {!session.manual && !session.shortVersion && <Chip label={t("Brug også fremover")} selected={remember}
                    onPress={() => setRemember(true)} disabled={busy} />}
                </View>
                {choices.map((choice) => (
                  <View key={choice} style={styles.swapChoice}>
                    <Action label={choice} accessibilityLabel={"Vælg " + choice} variant="secondary"
                      style={styles.flex} disabled={busy} onPress={async () => {
                        if (await onReplace(session, slot, choice, remember)) setChoosingSlot(null);
                      }} />
                    <ExerciseVideoLink exercise={choice} />
                  </View>
                ))}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

function ShortWorkout({ session, onStart, busy }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(() => Math.max(durationMin, Math.min(25, session.minutes - durationStep)));
  const maximum = snapDuration(session.minutes - durationStep);
  if (session.minutes <= durationMin || !session.exercises?.length) return null;
  const minutes = Math.min(maximum, selected);
  const preview = shorterSession(session, minutes);
  const choices = Array.from({ length: (maximum - durationMin) / durationStep + 1 }, (_, index) => durationMin + index * durationStep);
  if (!open) return <Action label={t("Jeg har kortere tid")} variant="secondary" onPress={() => setOpen(true)} disabled={busy} />;
  return <View style={styles.suggestionBox}>
    <Text style={styles.label}>{t("Kortere pas")}</Text>
    <View style={styles.chips}>
      {choices.map((value) => <Chip key={value} label={value + " " + t("min.")} selected={minutes === value}
        onPress={() => setSelected(value)} disabled={busy} />)}
    </View>
    {preview.exercises.map(({ slot, name, sets }) => <Text key={slot} style={styles.small}>{name} · {sets} {t("Sæt").toLocaleLowerCase()}</Text>)}
    <Text style={styles.small}>{t("Varigheden er vejledende og gælder kun dette pas.")}</Text>
    <View style={styles.inlineActions}>
      <Action label={t("Start kortere pas")} icon="train" onPress={() => onStart(preview)} disabled={busy} />
      <Action label={t("Annullér")} variant="secondary" onPress={() => setOpen(false)} disabled={busy} />
    </View>
  </View>;
}

function MoveSession({ session, getSession, onMove, busy }) {
  const { t, language } = useLanguage();
  const [offset, setOffset] = useState(0);
  const [destination, setDestination] = useState(null);
  const first = shiftDay(weekOf(dayKey(new Date())), offset * 7);
  const today = dayKey(new Date());
  const dates = weekdays.map((_, index) => shiftDay(first, index)).filter((date) => date >= today && date !== session.date);
  const target = destination && getSession(destination);
  const canSwap = session.date >= today;
  const canMove = destination && (!target || (target.status === "planned" && canSwap) || target.status === "moved");
  return <View style={styles.suggestionBox}>
    <Text style={styles.label}>{t("Vælg ny træningsdag")}</Text>
    <View style={styles.calendarHeader}>
      <Action label="‹" accessibilityLabel={t("Forrige uge")} variant="secondary" disabled={busy || offset === 0}
        onPress={() => { setOffset(offset - 1); setDestination(null); }} />
      <Text style={styles.small}>{dateShort.format(dateFromKey(first))} – {dateShort.format(dateFromKey(shiftDay(first, 6)))}</Text>
      <Action label="›" accessibilityLabel={t("Næste uge")} variant="secondary" disabled={busy}
        onPress={() => { setOffset(offset + 1); setDestination(null); }} />
    </View>
    <View style={styles.chips}>
      {dates.map((date) => {
        const status = getSession(date)?.status;
        return <Chip key={date} label={fullDate(dateFromKey(date), language)} selected={destination === date}
          disabled={busy || !!(status && status !== "moved" && (status !== "planned" || !canSwap))} onPress={() => setDestination(date)} />;
      })}
    </View>
    {canMove && <>
      <Text style={styles.small}>{session.name} → {fullDate(dateFromKey(destination), language)}
        {target?.status === "planned" ? "\n" + target.name + " → " + fullDate(dateFromKey(session.date), language) : ""}</Text>
      <Action label={t(target?.status === "planned" ? "Byt træningsdage" : "Flyt træningspas")} icon="check"
        onPress={() => onMove(session.date, destination)} disabled={busy} />
    </>}
  </View>;
}

const sessionLabels = {
  planned: "Planlagt", missed: "Ikke registreret", skipped: "Sprunget over",
  completed: "Gennemført", active: "I gang", removed: "Fjernet fra kalenderen", moved: "Flyttet",
};

function SessionDuration({ session, onSave, onCancel, busy }) {
  const { t } = useLanguage();
  const [minutes, setMinutes] = useState(session.minutes);
  return (
    <>
      <Header eyebrow={fullDate(dateFromKey(session.date))} title={t("Juster træningstid")} description={session.name} />
      <View style={styles.durationEditor}>
        <DurationSlider minutes={minutes} onChange={setMinutes} label={t("Tid til dette pas")} busy={busy} />
        <View style={styles.inlineActions}>
          <Action label={t("Gem tid")} icon="check" onPress={() => onSave(minutes)} disabled={busy} />
          <Action label={t("Annullér")} variant="secondary" onPress={onCancel} disabled={busy} />
        </View>
      </View>
    </>
  );
}

function Calendar({ plan, paused, events, manualSessions, workouts, active, selected, onSelect, onEdit, onResume, onManual, onDetails, onSkip, onRemove, onUndo, onStart, onSetDuration, onReplaceExercise, onScrollTop, onMove, busy }) {
  const { t } = useLanguage();
  const [durationDate, setDurationDate] = useState(null);
  const [settingsDate, setSettingsDate] = useState(null);
  const [moving, setMoving] = useState(false);
  function select(date) {
    setMoving(false);
    setDurationDate(null);
    setSettingsDate(null);
    onSelect(date);
  }

  const today = dayKey(new Date());
  const getSession = (date) => scheduledSession(plan, events, date, today, active?.plannedSession, manualSessions);
  const week = weekOf(selected);
  const end = shiftDay(week, 6);
  const allDays = weekdays.map((label, index) => {
    const key = shiftDay(week, index);
    return { key, label, date: dateFromKey(key), session: getSession(key),
      workouts: workouts.filter((workout) => dayKey(new Date(workout.completedAt)) === key) };
  });
  const day = allDays.find(({ key }) => key === selected);
  const session = day.session;
  const canAdjustDuration = session && (session.status === "planned" || session.status === "missed");
  if (canAdjustDuration && durationDate === selected) {
    return <SessionDuration key={session.date} session={session} busy={busy} onCancel={() => setDurationDate(null)}
      onSave={async (minutes) => {
        if (await onSetDuration(session.date, minutes)) setDurationDate(null);
      }} />;
  }
  const nextAfterSkip = session?.status === "skipped"
    ? nextPlannedDate(plan, events, selected < today ? today : shiftDay(selected, 1), active?.plannedSession, manualSessions)
    : null;
  const dayWorkouts = day.workouts.filter(({ id }) => id !== session?.workoutId);
  return (
    <>
      <Header title={t("Kalender")} />
      <View style={styles.cardPad}>
        <View style={styles.calendarHeader}>
          <Action label="‹" accessibilityLabel={t("Forrige uge")} variant="secondary" style={styles.calendarArrow} onPress={() => select(shiftDay(selected, -7))} />
          <Text style={styles.calendarRange}>{dateShort.format(dateFromKey(week))} – {dateShort.format(dateFromKey(end))}</Text>
          <Action label="›" accessibilityLabel={t("Næste uge")} variant="secondary" style={styles.calendarArrow} onPress={() => select(shiftDay(selected, 7))} />
        </View>
        <View style={styles.calendarDays}>
          {allDays.map(({ key, label, date, session: item, workouts: logs }) => (
            <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: key === selected }}
              accessibilityLabel={fullDate(date) + (item ? ", " + sessionLabels[item.status] : "") + (logs.length ? ", " + plural(logs.length, "logget pas", "loggede pas") : "")}
              onPress={() => select(key)} style={[styles.calendarDay, key === selected && styles.calendarDaySelected]}>
              <Text style={styles.calendarDayLabel}>{t(label)}</Text>
              <Text style={[styles.calendarDayNumber, key === today && styles.chartLatest]}>{date.getDate()}</Text>
              <View style={[styles.calendarDot, ((item && item.status !== "removed" && item.status !== "moved") || logs.length > 0) && styles.calendarDotPlanned,
                (item?.status === "skipped" || item?.status === "missed") && !logs.length && styles.calendarDotSkipped,
                (item?.status === "completed" || logs.length > 0) && styles.calendarDotDone]} />
            </Pressable>
          ))}
        </View>
        {selected !== today && <Action label={t("Gå til i dag")} variant="secondary" style={styles.back} onPress={() => select(today)} />}
      </View>
      <Section title={fullDate(day.date)}>
        {session?.status === "removed" && (
          <View style={styles.cardPad}>
            <Text style={styles.body}>{t("Passet er fjernet fra kalenderen.")}</Text>
            <Action label={t("Gendan planlagt pas")} variant="secondary" onPress={() => onUndo(session)} disabled={busy} />
          </View>
        )}
        {session?.status === "moved" && (
          <View style={styles.cardPad}>
            <Text style={styles.body}>{t("Passet er flyttet.")}</Text>
            {!!session.destination && <Action label={t("Se den nye dag")} variant="secondary" onPress={() => select(session.destination)} />}
            <Action label={t("Sammensæt mit pas")} icon="plus" onPress={onManual} disabled={busy} />
          </View>
        )}
        {session && !["removed", "moved"].includes(session.status) && (
          <View style={styles.cardPad}>
            <Text style={styles.eyebrow}>{t(sessionLabels[session.status])}</Text>
            <Text style={styles.heading}>{session.name}</Text>
            <Text style={styles.small}>{session.focus}{" " + t("· ca.") + " "}{session.minutes}{" " + t("min. ·") + " "}{plural(session.exercises.length, "øvelse", "øvelser")}</Text>
            {canAdjustDuration && <>
              <Action label={t("Start dette pas")} icon="train" onPress={() => onStart(session)} disabled={busy || !!active} />
              {!!active && <Text style={styles.small}>{t("Afslut dit igangværende pas, før du starter et nyt.")}</Text>}
              {!active && <ShortWorkout key={session.date + session.planId} session={session} onStart={onStart} busy={busy} />}
              <Action label={t(moving ? "Annullér flytning" : "Flyt eller byt dag")} variant="secondary"
                onPress={() => setMoving(!moving)} disabled={busy} />
              {moving && <MoveSession key={session.date} session={session} getSession={getSession} busy={busy}
                onMove={async (from, to) => { if (await onMove(from, to)) select(to); }} />}
            </>}
            {!!session.adjustment && <Text style={styles.body}>{session.adjustment}</Text>}
            <PlannedExercises key={session.date} session={session}
              equipment={session.equipment ?? (plan && session.planId === plan.id ? plan.equipment : undefined)}
              recordedSets={session.status === "active" ? active?.sets : undefined} busy={busy}
              onReplace={canAdjustDuration || session.status === "active" ? onReplaceExercise : undefined} />
            {session.status === "completed" ? <Action label={t("Se det gennemførte pas")} icon="arrow" onPress={() => onDetails(session.workoutId)} />
              : session.status === "skipped" ? (
                <>
                  {!!nextAfterSkip && <Action label={t("Se næste planlagte pas")} icon="arrow" onPress={() => select(nextAfterSkip)} />}
                  <Action label={t("Fortryd markering")} variant="secondary" onPress={() => onUndo(session)} disabled={busy} />
                </>
              )
                : session.status === "active" ? <Action label={t("Fortsæt træning")} icon="arrow" onPress={() => onStart(session)} disabled={busy} />
                  : (
                    <>
                      <Pressable accessibilityRole="button" accessibilityLabel={t("Pasindstillinger")}
                        accessibilityState={{ expanded: settingsDate === selected }}
                        onPress={() => setSettingsDate(settingsDate === selected ? null : selected)} style={styles.calendarLink}>
                        <Text style={styles.editText}>{t("Pasindstillinger") + " "}{settingsDate === selected ? "▴" : "▾"}</Text>
                      </Pressable>
                      {settingsDate === selected && <View style={styles.inlineActions}>
                        <Action label={session.manual ? t("Redigér mit pas") : t("Vælg et andet pas")} variant="secondary" onPress={onManual} disabled={busy} />
                        {!session.manual && <Action label={t("Justér tid")} variant="secondary" disabled={busy} onPress={() => {
                          onScrollTop();
                          setDurationDate(session.date);
                        }} />}
                        <Action label={t("Markér som sprunget over")} variant="secondary" onPress={() => onSkip(session)} disabled={busy} />
                        <Action label={t("Fjern pas fra kalenderen")} variant="danger" onPress={() => onRemove(session)} disabled={busy} />
                      </View>}
                    </>
                  )}
          </View>
        )}
        {dayWorkouts.map((workout) => <WorkoutCard key={workout.id} workout={workout} onPress={() => onDetails(workout.id)} />)}
        {!session && <View style={styles.cardPad}>
          <Text style={styles.body}>{t("Vælg dine egne øvelser og sæt for denne dag.")}</Text>
          <Action label={t("Sammensæt mit pas")} icon="plus" onPress={onManual} disabled={busy} />
        </View>}
      </Section>
      <View style={styles.cardPad}>
        <Text style={styles.body}>{paused ? t("Din træningsplan er på pause.") : plan ? t("Tilpas eller sæt din plan på pause.") : t("Få forslag til en ugeplan ud fra dine mål og træningsdage.")}</Text>
        {paused && <Action label={t("Genoptag plan")} icon="calendar" onPress={onResume} disabled={busy} />}
        <Action label={plan || paused ? t("Administrér træningsplan") : t("Få en træningsplan")}
          icon={paused ? undefined : "calendar"} variant={paused ? "secondary" : "primary"} onPress={onEdit} disabled={busy} />
      </View>
    </>
  );
}

function Progress({ workouts, selected, onSelect, onStart }) {
  const { t } = useLanguage();
  const options = uniqueExercises(workouts.flatMap((workout) => [...workout.sets].reverse()));
  const active = options.find(([key]) => key === selected) ?? options[0];
  const { points, metric, best } = progressFor(workouts, active?.[0]);
  const recent = points.slice(-6);
  const latest = points[points.length - 1];
  const format = metric === "weight" ? kg : (value) => value + (metric === "seconds" ? " sek." : " reps");
  const chartMax = Math.max(1, ...recent.map((point) => point.value));
  return (
    <>
      {!active ? (
        <Empty
          icon="progress" title={t("Klar til dit første datapunkt")}
          description={t("Afslut et træningspas for at se dine bedste løft og udviklingen over tid.")}
          action={<Action label={t("Gå til træning")} icon="arrow" variant="secondary" onPress={onStart} />}
        />
      ) : (
        <>
          <Section title={t("Vælg øvelse")}>
            <View style={styles.chips}>
              {options.map(([key, name]) => <Chip key={key} label={name} onPress={() => onSelect(key)} selected={active[0] === key} />)}
            </View>
          </Section>
          <Section title={active[1]}>
            <View style={styles.metrics}>
              <Metric value={format(latest.value)} label={t("Seneste pas")} />
              <Metric value={format(best)} label={metric === "weight" ? t("Bedste løft") : metric === "seconds" ? t("Længste hold") : t("Bedste sæt")} />
              <Metric value={String(points.length)} label={t("Træningspas")} />
            </View>
            <View style={styles.cardPad}>
              <Text accessibilityRole="header" style={styles.cardTitle}>{
                metric === "weight" ? t("Højeste vægt pr. pas") : metric === "seconds" ? t("Længste hold pr. pas") : "Flest gentagelser pr. pas"
              }</Text>
              <Text style={styles.small}>{t("Seneste") + " "}{plural(recent.length, "pas", "pas")}{" " + t("med øvelsen.")}</Text>
              <View style={styles.chart}>
                {recent.map((point, index) => {
                  const isLatest = index === recent.length - 1;
                  return (
                    <View key={point.id} style={styles.chartColumn} accessible accessibilityLabel={dateShort.format(new Date(point.date)) + ", " + format(point.value)}>
                      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.chartValue, isLatest && styles.chartLatest]}>{numbers.format(point.value)}</Text>
                      <View style={[styles.chartBar, isLatest && styles.chartBarLatest, { height: Math.max(2, point.value / chartMax * 92) }]} />
                      <Text style={styles.chartDate}>{dateNumeric.format(new Date(point.date))}</Text>
                    </View>
                  );
                })}
              </View>
              {points.length === 1 && <Text style={styles.small}>{t("Du kan sammenligne passene, når du har logget øvelsen igen.")}</Text>}
            </View>
            {metric === "weight" && <RepRecords key={active[0]} workouts={workouts} exercise={active[0]} />}
          </Section>
        </>
      )}
    </>
  );
}

function repRecords(workouts, key) {
  const records = new Map();
  for (const workout of workouts) {
    for (const set of workout.sets) {
      if (exerciseKey(set.exercise) !== key || set.seconds != null || set.weight <= 0) continue;
      const previous = records.get(set.reps);
      if (!previous || set.weight > previous.weight ||
        (set.weight === previous.weight && workout.completedAt > previous.date)) {
        records.set(set.reps, { reps: set.reps, weight: set.weight, date: workout.completedAt });
      }
    }
  }
  return [...records.values()].sort((a, b) => a.reps - b.reps);
}

function RepRecords({ workouts, exercise }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <Action label={expanded ? "Skjul rekorder" : "Vis rekorder pr. gentagelse"} variant="secondary" onPress={() => setExpanded(!expanded)} />
      {expanded && <View style={styles.card}>
        {repRecords(workouts, exercise).map(({ reps, weight, date }, index) => (
          <View key={reps} style={[styles.setRow, index > 0 && styles.rowBorder]}>
            <View style={styles.flex}>
              <Text style={styles.setTitle}>{plural(reps, "gentagelse", "gentagelser")}</Text>
              <Text style={styles.small}>{dateShort.format(new Date(date))}</Text>
            </View>
            <Text style={styles.cardTitle}>{kg(weight)}</Text>
          </View>
        ))}
      </View>}
    </>
  );
}

const blankForm = () => ({ exercise: "", reps: "", weight: "", editId: null });
const blankReview = (name = "") => ({ name, rating: null, note: "" });
const emptyPlanEvents = {};

function availableSessionFor(data, date) {
  const today = dayKey(new Date());
  const session = sessionForDate(data, date ?? today, today);
  return session && ["planned", "missed"].includes(session.status) ? session : null;
}

function sessionForDate(data, date, today = dayKey(new Date())) {
  return scheduledSession(enabledPlan(data), data.planEvents ?? emptyPlanEvents, date, today,
    data.active?.plannedSession, data.manualSessions);
}

function reminderDateFor(data, now) {
  const reminders = data.reminders;
  const today = dayKey(now);
  const time = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
  if (!reminders?.enabled || reminders.lastDate === today || time < reminders.time || data.active) return null;
  return sessionForDate(data, today, today)?.status === "planned" ? today : null;
}

function enabledPlan(data) {
  return data.plan?.enabled === true ? data.plan : undefined;
}

function countExerciseSets(active, name) {
  const key = exerciseKey(name);
  return active.sets.filter(({ exercise }) => exerciseKey(exercise) === key).length;
}

function nextPlannedExercise(active) {
  return (active?.plannedSession ?? active?.templateSession)?.exercises.find(({ name, sets }) => countExerciseSets(active, name) < sets);
}

function previousExerciseSets(workouts, name, timed = timedExercise(name)) {
  const key = exerciseKey(name);
  const matches = ({ exercise, seconds }) => exerciseKey(exercise) === key && (seconds != null) === timed;
  return workouts.find((workout) => workout.sets.some(matches))?.sets.filter(matches) ?? [];
}

function nextSetSuggestion(history, index, target) {
  const last = history[index] ?? history.at(-1);
  if (!last || !Number.isSafeInteger(last.reps)) return null;
  const match = /^(\d+)\s*[-–]\s*(\d+)\s+reps$/.exec(target ?? "");
  if (!match) return { reps: last.reps, weight: last.weight, reason: "Samme vægt og gentagelser som sidst." };
  const lower = Number(match[1]);
  const upper = Number(match[2]);
  if (last.weight >= 50 && history.every(({ reps, weight }) => reps >= upper && weight === last.weight)) {
    return { reps: lower, weight: last.weight + 2.5, reason: "Sidst ramte alle sæt toppen af dit repmål. Prøv 2,5 kg mere, hvis vægten er tilgængelig." };
  }
  if (last.reps < lower || last.reps >= upper) {
    return { reps: last.reps, weight: last.weight, reason: "Gentag sidste resultat, og justér efter behov." };
  }
  return { reps: last.reps + 1, weight: last.weight, reason: "Prøv én gentagelse mere med samme vægt, hvis det føles muligt." };
}

function formForExercise(data, name) {
  if (!name) return blankForm();
  const key = exerciseKey(name);
  const timed = timedExercise(name);
  const sameExercise = ({ exercise, seconds }) => exerciseKey(exercise) === key && (seconds != null) === timed;
  const currentSets = data.active?.sets.filter(sameExercise) ?? [];
  const history = previousExerciseSets(data.workouts, name, timed);
  const previous = history[currentSets.length] ?? currentSets.at(-1) ?? history.at(-1);
  return {
    exercise: name,
    reps: previous ? String(previous.seconds ?? previous.reps) : "",
    weight: previous ? String(previous.weight).replace(".", ",") : "",
    editId: null,
  };
}

function TrainingApp({ journal = nativeJournal, socialClient, onLogout, accountUsername, accountError, accountNotice, accountSettings, loggingOut = false } = {}) {
  const { t, setLanguage } = useLanguage();
  const [data, setData] = useState(initialData);
  const [status, setStatus] = useState("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [syncStatus, setSyncStatus] = useState(journal.sync ? "loading" : "local");
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackText, setFeedbackText] = useState("");
  const [feedbackSaved, setFeedbackSaved] = useState(false);
  const [undoEntry, setUndoEntry] = useState(null);
  const syncInProgress = useRef(false);
  const [tab, setTab] = useState("home");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reloadNeeded, setReloadNeeded] = useState(false);
  const [form, setForm] = useState(blankForm);
  const [review, setReview] = useState(blankReview);
  const [evaluating, setEvaluating] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [progressKey, setProgressKey] = useState(null);
  const [progressMode, setProgressMode] = useState("personal");
  const [referenceExercise, setReferenceExercise] = useState("pushup");
  const [editingProfile, setEditingProfile] = useState(false);
  const [editingWorkout, setEditingWorkout] = useState(false);
  const [calendarDay, setCalendarDay] = useState(() => dayKey(new Date()));
  const [trainingDay, setTrainingDay] = useState(null);
  const [editingPlan, setEditingPlan] = useState(false);
  const [showCatalog, setShowCatalog] = useState(false);
  const [socialWorkoutId, setSocialWorkoutId] = useState(null);
  const [localMessage, setLocalMessage] = useState(null);
  const [celebration, setCelebration] = useState("");
  const [reminder, setReminder] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(true);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const scroll = useRef(null);
  const formY = useRef(0);
  const dataRef = useRef(data);
  const writeInProgress = useRef(false);
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    let mounted = true;
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) setReduceMotion(enabled);
    }).catch(() => {});
    return () => { mounted = false; subscription?.remove(); };
  }, []);

  useEffect(() => {
    const start = Keyboard.addListener("keyboardDidShow", () => setKeyboardOpen(true));
    const end = Keyboard.addListener("keyboardDidHide", () => setKeyboardOpen(false));
    return () => { start.remove(); end.remove(); };
  }, []);

  useEffect(() => {
    let mounted = true;
    journal.load().then((stored) => {
      if (!mounted) return;
      dataRef.current = stored;
      setData(stored);
      if (isSupportedLanguage(stored.language)) setLanguage(stored.language);
      setForm(formForExercise(stored, nextPlannedExercise(stored.active)?.name ?? stored.active?.sets.at(-1)?.exercise));
      setStatus("ready");
    }).catch(() => {
      if (mounted) setStatus("error");
    });
    return () => { mounted = false; };
  }, [journal, loadAttempt, setLanguage]);

  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
    if (reduceMotion) return;
    opacity.setValue(0.65);
    const transition = Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: Platform.OS !== "web" });
    transition.start();
    return () => { transition.stop(); opacity.setValue(1); };
  }, [tab, detailId, evaluating, editingProfile, editingWorkout, editingPlan, showCatalog, progressMode, opacity, reduceMotion]);

  useEffect(() => journal.subscribe?.(setSyncStatus), [journal]);

  async function refreshJournal(choice) {
    if (!journal.sync || syncInProgress.current || writeInProgress.current) return;
    syncInProgress.current = true;
    const before = dataRef.current;
    try {
      const latest = await journal.sync(choice);
      if (dataRef.current !== before || writeInProgress.current) return;
      dataRef.current = latest;
      setData(latest);
      if (before.active?.id !== latest.active?.id || (choice && before.active !== latest.active)) {
        setEvaluating(false);
        setUndoEntry(null);
        setForm(formForExercise(latest, nextPlannedExercise(latest.active)?.name ?? latest.active?.sets.at(-1)?.exercise));
      }
    } catch {
      setError("Synkronisering kunne ikke gennemføres. Prøv igen.");
    } finally { syncInProgress.current = false; }
  }

  useEffect(() => {
    if (status !== "ready" || !journal.sync) return;
    const reconnect = () => { void refreshJournal(); };
    const timer = setInterval(() => {
      if (syncStatus === "pending" || syncStatus === "offline" || syncStatus === "syncing") reconnect();
    }, 12_000);
    globalThis.addEventListener("online", reconnect);
    globalThis.addEventListener("offline", reconnect);
    const onVisible = () => { if (!document.hidden && syncStatus !== "conflict") reconnect(); };
    document.addEventListener("visibilitychange", onVisible);
    const debounce = syncStatus === "syncing" || syncStatus === "pending" ? setTimeout(reconnect, 350) : null;
    return () => {
      clearInterval(timer);
      clearTimeout(debounce);
      globalThis.removeEventListener("online", reconnect);
      globalThis.removeEventListener("offline", reconnect);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [journal, status, syncStatus]);

  async function commit(update) {
    if (status !== "ready" || reloadNeeded || writeInProgress.current) return false;
    writeInProgress.current = true;
    setBusy(true);
    setError("");
    try {
      const previous = dataRef.current;
      const next = update(previous);
      const stored = await journal.save(next, previous) ?? next;
      dataRef.current = stored;
      setData(stored);
      return true;
    } catch (failure) {
      if (failure.code === "cloud-journal-changed") setReloadNeeded(true);
      setError(failure.code === "profile-changed" || failure.code === "cloud-journal-changed"
        ? failure.message : "Ændringen kunne ikke gemmes. Prøv igen.");
      return false;
    } finally {
      writeInProgress.current = false;
      setBusy(false);
    }
  }

  const remindersEnabled = data.reminders?.enabled;
  const reminderTime = data.reminders?.time;
  useEffect(() => {
    if (Platform.OS !== "web" || !onLogout || status !== "ready" || !remindersEnabled) return;
    let active = true;
    async function check() {
      if (!active || writeInProgress.current) return;
      const today = reminderDateFor(dataRef.current, new Date());
      if (!today) return;
      const saved = await commit((current) => ({ ...current, reminders: { ...current.reminders, lastDate: today } }));
      if (!saved || !active) return;
      setReminder(true);
      if (document.hidden && globalThis.Notification?.permission === "granted") {
        try {
          new globalThis.Notification("Training Log", { body: "Du har et planlagt træningspas i dag.", tag: "traeningslog-dagens-pas" });
        } catch {
          // The in-app reminder still appears when system notifications are unavailable.
        }
      }
    }
    const timer = setInterval(check, 15_000);
    document.addEventListener("visibilitychange", check);
    check();
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [status, onLogout, remindersEnabled, reminderTime]);

  function go(next) {
    if (busy) return;
    setShowCatalog(false);
    setSocialWorkoutId(null);
    Keyboard.dismiss();
    setEditingProfile(false);
    setEditingWorkout(false);
    setEditingPlan(false);
    setFeedbackOpen(false);
    if (next === "workout" && tab !== "workout") setTrainingDay(tab === "calendar" ? calendarDay : null);
    if (next === "history") setDetailId(null);
    if (next !== "history") setCelebration("");
    setTab(next);
  }

  function openWorkout(id) {
    Keyboard.dismiss();
    setEditingWorkout(false);
    setDetailId(id);
    setCelebration("");
    setTab("history");
  }

  async function startWorkout(repeat, plannedSession, templateSession) {
    if (dataRef.current.active) {
      go("workout");
      return;
    }
    const prescription = plannedSession ?? templateSession;
    const workout = {
      id: makeId(),
      name: prescription?.name ?? (repeat && !repeat.legacy ? repeat.name : "Styrketræning"),
      startedAt: new Date().toISOString(),
      sets: [],
      suggestions: prescription ? prescription.exercises.map(({ name }) => name)
        : repeat ? uniqueExercises(repeat.sets).map(([, name]) => name) : [],
      ...(plannedSession && { plannedSession }),
      ...(templateSession && { templateSession }),
    };
    if (await commit((current) => ({ ...current, active: workout }))) {
      setForm(formForExercise(dataRef.current, nextPlannedExercise(workout)?.name ?? repeat?.sets[0]?.exercise));
      setLocalMessage(null);
      setReview(blankReview(workout.name));
      setEvaluating(false);
      go("workout");
    }
  }

  function startToday() {
    return startWorkout(null, availableSessionFor(dataRef.current));
  }

  function startSuggested() {
    const current = dataRef.current;
    return startWorkout(null, availableSessionFor(current, trainingDay) ?? availableSessionFor(current));
  }

  function chooseExercise(name) {
    setLocalMessage(null);
    setForm(formForExercise(dataRef.current, name));
  }

  function editSet(set) {
    setLocalMessage(null);
    setForm(setFormValues(set));
    scroll.current?.scrollTo({ y: Math.max(0, formY.current - 10), animated: !reduceMotion });
  }

  async function saveSet() {
    const active = dataRef.current.active;
    if (!active || writeInProgress.current) return;
    let values;
    try {
      values = readSet(form.exercise, form.reps, form.weight, isTimedEntry(form));
    } catch (validation) {
      setLocalMessage({ text: validation.message, error: true });
      return;
    }
    setLocalMessage(null);
    const edited = form.editId;
    const planned = (active.plannedSession ?? active.templateSession)?.exercises.find(({ name }) => exerciseKey(name) === exerciseKey(values.exercise));
    const completesExercise = !edited && planned && countExerciseSets(active, values.exercise) + 1 === planned.sets;
    const entry = { ...values, id: makeId(), savedAt: new Date().toISOString() };
    const saved = await commit((current) => ({
      ...current,
      active: {
        ...current.active,
        sets: edited ? current.active.sets.map((set) => set.id === edited ? replaceSetValues(set, values) : set)
          : [...current.active.sets, entry],
        ...(!edited && { rest: (current.restSeconds ?? 90) > 0
          ? { endsAt: Date.parse(entry.savedAt) + (current.restSeconds ?? 90) * 1000 } : null }),
      },
    }));
    if (saved) {
      setUndoEntry(edited ? null : { workoutId: active.id, setId: entry.id, previousRest: active.rest ?? null });
      Keyboard.dismiss();
      const current = dataRef.current;
      const next = completesExercise || edited ? nextPlannedExercise(current.active) : null;
      setForm(next ? formForExercise(current, next.name) : edited ? blankForm() : formForExercise(current, values.exercise));
      setLocalMessage({
        text: edited ? "Sættet er opdateret." : next ? "Sæt gemt. Næste øvelse er " + next.name + "."
          : completesExercise ? "Alle planlagte sæt er registreret." : "Sæt gemt.",
      });
    }
  }

  async function undoLatestSet() {
    const active = dataRef.current.active;
    if (!undoEntry || active?.id !== undoEntry.workoutId || active.sets.at(-1)?.id !== undoEntry.setId) return;
    const entry = active.sets.at(-1);
    const saved = await commit((current) => ({ ...current, active: { ...current.active,
      sets: current.active.sets.filter(({ id }) => id !== entry.id), rest: undoEntry.previousRest,
    } }));
    if (saved) {
      setUndoEntry(null);
      setForm({ ...setFormValues(entry), editId: null });
      setLocalMessage({ text: "Seneste sæt er fortrudt." });
    }
  }

  async function moveCalendarSession(from, to) {
    const current = dataRef.current;
    const today = dayKey(new Date());
    const source = sessionForDate(current, from, today);
    const target = sessionForDate(current, to, today);
    if (!source || !["planned", "missed"].includes(source.status) || from === to || to < today ||
        (target && (target.status !== "moved" && (target.status !== "planned" || from < today)))) {
      setError("Det valgte pas kan ikke flyttes til den dag.");
      return false;
    }
    return commit((latest) => rescheduleWorkouts(latest, source, target?.status === "planned" ? target : null, from, to));
  }

  async function submitFeedback() {
    const message = feedbackText.trim();
    if (message.length < 5 || message.length > 1000) return;
    const entry = { id: makeId(), message, page: "account", createdAt: new Date().toISOString() };
    if (await commit((current) => ({ ...current, feedback: [...(current.feedback ?? []), entry] }))) {
      setFeedbackSaved(true);
      setFeedbackText("");
      setFeedbackOpen(false);
      Keyboard.dismiss();
    }
  }

  function changeRest(change) {
    return commit((current) => {
      if (!current.active) return current;
      const now = Date.now();
      const base = Math.max(now, current.active.rest?.endsAt ?? now);
      const duration = current.restSeconds ?? 90;
      const endsAt = change === "start" ? now + duration * 1000
        : change === null ? 0 : Math.min(now + 300_000, base + change * 1000);
      return { ...current, active: { ...current.active, rest: endsAt > now ? { endsAt } : null } };
    });
  }

  function setRestPreference(seconds) {
    return commit((current) => ({
      ...current, restSeconds: seconds,
      ...(seconds === 0 && current.active && { active: { ...current.active, rest: null } }),
    }));
  }

  async function discardWorkout(confirmedId) {
    const active = dataRef.current.active;
    if (!active || (active.sets.length > 0 && active.id !== confirmedId)) return false;
    if (await commit((current) => ({ ...current, active: null }))) {
      Keyboard.dismiss();
      setForm(blankForm());
      setReview(blankReview());
      setLocalMessage(null);
      setEvaluating(false);
      return true;
    }
    return false;
  }

  function finishWorkout() {
    Keyboard.dismiss();
    setReview((previous) => ({ ...previous, name: previous.name || data.active.name }));
    setEvaluating(true);
  }

  async function saveWorkout() {
    if (!dataRef.current.active?.sets.length || writeInProgress.current) return;
    const { rest, ...active } = dataRef.current.active;
    const completed = {
      ...active,
      name: review.name.trim() || dataRef.current.active.name,
      completedAt: new Date().toISOString(),
      rating: review.rating,
      note: review.note.trim(),
    };
    if (await commit((current) => ({
      ...current, active: null, workouts: [completed, ...current.workouts],
      ...(completed.plannedSession && { planEvents: {
        ...current.planEvents,
        [completed.plannedSession.date]: { status: "completed", session: completed.plannedSession, workoutId: completed.id },
      } }),
    }))) {
      Keyboard.dismiss();
      setReview(blankReview());
      setForm(blankForm());
      setLocalMessage(null);
      setEvaluating(false);
      setCelebration("Træningspas gemt.");
      setDetailId(completed.id);
      setTab("history");
    }
  }

  async function saveProfile(profile) {
    if (await commit((current) => ({ ...current, profile: { ...current.profile, ...profile } }))) {
      if (tab === "account") {
        Keyboard.dismiss();
        setEditingProfile(false);
        return;
      }
      setProgressMode("age");
      go("progress");
    }
  }

  async function deferProfile() {
    await commit((current) => ({
      ...current,
      profile: { ...normalProfile, ...current.profile, deferred: true },
    }));
  }

  async function updateCompletedWorkout(changes) {
    if (!detailId) return;
    if (await commit((current) => ({
      ...current,
      workouts: current.workouts.map((workout) => workout.id === detailId ? { ...workout, ...changes } : workout),
    }))) {
      Keyboard.dismiss();
      setEditingWorkout(false);
      setCelebration("Træningspasset er opdateret.");
    }
  }

  async function deleteCompletedWorkout(id) {
    if (!dataRef.current.workouts.some((workout) => workout.id === id)) return false;
    const saved = await commit((current) => ({
      ...current,
      workouts: current.workouts.filter((workout) => workout.id !== id),
      ...(current.planEvents && { planEvents: Object.fromEntries(
        Object.entries(current.planEvents).filter(([, event]) => event.workoutId !== id)) }),
    }));
    if (saved) {
      setDetailId(null);
      setEditingWorkout(false);
      setCelebration("Træningspasset er slettet.");
    }
    return saved;
  }

  async function saveTemplate(workout, name) {
    if (!name || !workout.sets.length) return false;
    if ((dataRef.current.templates ?? []).some((template) => exerciseKey(template.name) === exerciseKey(name))) {
      setError("Der findes allerede en skabelon med det navn. Vælg et andet navn.");
      return false;
    }
    const entries = uniqueExercises(workout.sets);
    const exercises = entries.map(([key, exercise], index) => ({
      slot: "template-" + index, name: exercise,
      sets: workout.sets.filter((set) => exerciseKey(set.exercise) === key).length,
      target: timedExercise(exercise) ? "Sekunder pr. side" : "Vælg gentagelser og vægt",
    }));
    const saved = await commit((current) => ({ ...current, templates: [
      { id: makeId(), name, exercises }, ...(current.templates ?? []),
    ] }));
    if (saved) {
      Keyboard.dismiss();
      setCelebration("Skabelonen er gemt under Træn.");
    }
    return saved;
  }

  async function savePlan(preferences) {
    const today = dayKey(new Date());
    const days = [...preferences.days].sort((a, b) => a - b);
    const previous = dataRef.current.plan;
    const sameSchedule = previous?.goal === preferences.goal && previous.equipment === preferences.equipment &&
      previous.days.join() === days.join();
    const unchanged = sameSchedule && previous.enabled === true && previous.minutes === preferences.minutes;
    if (!unchanged && !(await commit((current) => ({
      ...current, plan: sameSchedule ? { ...current.plan, minutes: preferences.minutes, enabled: true,
        enabledFrom: previous.enabled === true ? previous.enabledFrom : today }
        : { ...preferences, days, id: makeId(), start: today, enabled: true, enabledFrom: today,
          ...(previous?.equipment === preferences.equipment && { preferredExercises: previous.preferredExercises }) },
    })))) return;
    const current = dataRef.current;
    const next = nextPlannedDate(current.plan, current.planEvents ?? emptyPlanEvents, today, current.active?.plannedSession, current.manualSessions);
    setCalendarDay(next ?? today);
    setEditingPlan(false);
  }

  async function pausePlan() {
    if (await commit((current) => ({ ...current, plan: { ...current.plan, enabled: false } }))) {
      setEditingPlan(false);
    }
  }

  async function deletePlan() {
    const saved = await commit((current) => ({
      ...current,
      plan: null,
      planEvents: Object.fromEntries(Object.entries(current.planEvents ?? emptyPlanEvents).filter(
        ([, event]) => event.status === "completed" || event.session.manual)),
    }));
    if (saved) setEditingPlan(false);
  }

  async function saveManualSession(values) {
    const current = dataRef.current;
    const date = calendarDay;
    const existing = sessionForDate(current, date);
    if (existing && !["planned", "missed", "moved"].includes(existing.status)) return false;
    const session = {
      ...current.manualSessions?.[date], ...values, date, planId: current.manualSessions?.[date]?.planId ?? makeId(),
      focus: "Dit eget pas", manual: true,
    };
    const saved = await commit((latest) => {
      const planEvents = { ...latest.planEvents };
      if (planEvents[date]?.status === "moved") delete planEvents[date];
      return { ...latest, planEvents, manualSessions: { ...latest.manualSessions, [date]: session } };
    });
    if (saved) {
      Keyboard.dismiss();
      setEditingPlan(false);
    }
    return saved;
  }

  async function saveSessionDuration(date, minutes) {
    const current = dataRef.current;
    const session = sessionForDate(current, date);
    if (!Number.isFinite(minutes) || !session || (session.status !== "planned" && session.status !== "missed")) return false;
    const duration = snapDuration(minutes);
    return commit((latest) => {
      if (session.manual) {
        return { ...latest, manualSessions: {
          ...latest.manualSessions, [date]: { ...latest.manualSessions[date], minutes: duration },
        } };
      }
      const sessionMinutes = { ...latest.plan.sessionMinutes };
      if (duration === latest.plan.minutes) delete sessionMinutes[date];
      else sessionMinutes[date] = duration;
      return { ...latest, plan: { ...latest.plan, sessionMinutes } };
    });
  }

  async function replacePlannedExercise(session, slot, name, remember = false) {
    const current = dataRef.current;
    const latest = sessionForDate(current, session.date);
    if (!latest || latest.planId !== session.planId || !["planned", "missed", "active"].includes(latest.status)) return false;
    const exercise = latest.exercises.find((item) => item.slot === slot);
    const equipment = latest.equipment ?? (current.plan?.id === latest.planId ? current.plan.equipment : undefined);
    if (!exercise || !replacementsFor(latest, exercise, equipment).includes(name)) return false;
    const activeWorkout = latest.status === "active" ? current.active : null;
    if (activeWorkout?.sets.some((set) => exerciseKey(set.exercise) === exerciseKey(exercise.name))) return false;

    const saved = await commit((data) => {
      const next = { ...data };
      if (data.plan?.id === latest.planId && !latest.manual && !latest.shortVersion) {
        const exerciseChoices = { ...data.plan.exerciseChoices };
        const choices = { ...exerciseChoices[session.date] };
        const preferredExercises = { ...data.plan.preferredExercises };
        const original = originalExerciseName(slot, equipment);
        if (remember) {
          if (name === original) delete preferredExercises[slot];
          else preferredExercises[slot] = name;
        }
        if (name === (preferredExercises[slot] ?? original)) delete choices[slot];
        else choices[slot] = name;
        if (Object.keys(choices).length) exerciseChoices[session.date] = choices;
        else delete exerciseChoices[session.date];
        next.plan = { ...data.plan, exerciseChoices, preferredExercises };
      }
      if (!activeWorkout && latest.manual) {
        const manual = data.manualSessions[session.date];
        next.manualSessions = { ...data.manualSessions,
          [session.date]: { ...manual, exercises: manual.exercises.map((item) => item.slot === slot ? { ...item, name } : item) } };
      }
      if (activeWorkout) {
        const plannedSession = { ...activeWorkout.plannedSession, equipment,
          exercises: latest.exercises.map((item) => item.slot === slot ? { ...item, name } : item) };
        if (plannedSession.adjustment?.startsWith(exercise.name + " erstatter ")) {
          plannedSession.adjustment = name + plannedSession.adjustment.slice(exercise.name.length);
        }
        next.active = { ...activeWorkout, plannedSession, suggestions: plannedSession.exercises.map((item) => item.name) };
      }
      return next;
    });
    if (saved && activeWorkout && !form.editId && exerciseKey(form.exercise) === exerciseKey(exercise.name)) chooseExercise(name);
    return saved;
  }

  async function setPlanException(session, status) {
    const data = dataRef.current;
    const latest = sessionForDate(data, session.date);
    if (!latest || latest.planId !== session.planId || !["planned", "missed"].includes(latest.status)) return false;
    return commit((current) => ({
      ...current,
      planEvents: { ...current.planEvents, [session.date]: { status, session: latest } },
    }));
  }

  async function undoPlanException(session) {
    return commit((current) => {
      const { [session.date]: previous, ...planEvents } = current.planEvents ?? emptyPlanEvents;
      return previous && previous.session.planId === session.planId && ["skipped", "removed"].includes(previous.status)
        ? { ...current, planEvents } : current;
    });
  }

  const changeForm = (update) => { setLocalMessage(null); setForm(update); };
  const toTraining = () => go("workout");
  const detail = data.workouts.find((workout) => workout.id === detailId);
  const todaySession = !data.active ? availableSessionFor(data) : null;
  const suggestedSession = !data.active && trainingDay ? availableSessionFor(data, trainingDay) ?? todaySession : todaySession;
  const profile = data.profile ?? normalProfile;
  const favorites = favoriteExercises(data);
  const toggleFavorite = (name) => commit((current) => {
    const key = searchKey(name);
    if (!key) return current;
    const exerciseFavorites = current.exerciseFavorites == null
      ? Object.fromEntries(starterExercises.map((item) => [searchKey(item), item])) : { ...current.exerciseFavorites };
    if (Object.hasOwn(exerciseFavorites, key)) delete exerciseFavorites[key];
    else exerciseFavorites[key] = name;
    return { ...current, exerciseFavorites };
  });
  const saveMeasurement = (exercise, value) => commit((current) => {
    const before = current.benchmarkResults?.[exercise];
    if (before && before.value >= value) return current;
    return { ...current, benchmarkResults: { ...current.benchmarkResults, [exercise]: { value, date: new Date().toISOString() } } };
  });
  const displayName = data.displayName || accountUsername || (accountSettings ? t("Min profil") : journal.name);
  const changeAccountLanguage = async (language) => {
    if (await commit((current) => ({ ...current, language }))) setLanguage(language);
  };
  const preferences = data.preferences ?? data.plan ?? defaultPreferences;
  const openAgeProfile = () => setEditingProfile(true);
  const closeAgeProfile = () => { Keyboard.dismiss(); setEditingProfile(false); };
  let page;
  if (status === "loading") {
    page = <Header title="Training Log" description={t("Åbner din træningslog …")} />;
  } else if (status === "error") {
    page = <Empty icon="history" title={t("Loggen kunne ikke åbnes")} description={t("Prøv at indlæse din træningslog igen.")}
      action={<Action label={t("Prøv igen")} onPress={() => { setStatus("loading"); setLoadAttempt(loadAttempt + 1); }} />} />;
  } else if (editingProfile) {
    page = <AgeProfile profile={profile} onCancel={closeAgeProfile} onSave={saveProfile} busy={busy} />;
  } else if (showCatalog) {
    page = <ExerciseCatalog favorites={favorites} historyNames={uniqueExercises(data.workouts.flatMap((item) => item.sets)).map(([, name]) => name)}
      onToggle={toggleFavorite} onBack={() => setShowCatalog(false)} busy={busy}
      onUse={data.active ? (name) => { chooseExercise(name); setShowCatalog(false); } : null} />;
  } else if (tab === "social") {
    page = <Social key={socialWorkoutId ?? "overview"} client={socialClient} username={accountUsername} workouts={data.workouts}
      initialWorkoutId={socialWorkoutId} synced={syncStatus === "confirmed"} ui={{ Action, Chip, Field, Header, Section, Empty, styles }} />;
  } else if (tab === "account") {
    page = <AccountProfile name={displayName} profile={profile}
      accountSettings={accountSettings && <>
        <DisplayNameSettings key={data.displayName ?? ""} name={data.displayName ?? ""} busy={busy || loggingOut}
          onChange={(name) => commit((current) => ({ ...current, displayName: name }))} />
        {accountSettings}
      </>}
      reminders={data.reminders ?? defaultReminders} onEditAge={openAgeProfile} onLogout={onLogout} busy={busy || loggingOut}
      onLanguageChange={changeAccountLanguage}
      onReminderChange={async (change) => {
        const saved = await commit((current) => ({ ...current, reminders: { ...defaultReminders, ...current.reminders, ...change } }));
        if (saved && change.enabled === false) setReminder(false);
        return saved;
      }}>
      {!!journal.sync && <View style={styles.cardPad}>
        {feedbackSaved && <Text accessibilityLiveRegion="polite" style={styles.successText}>
          {t(syncStatus === "confirmed" ? "Tak, din feedback er sendt." : "Din feedback er gemt her og afventer synkronisering.")}
        </Text>}
        {feedbackOpen ? <>
          <Field label={t("Hvad kan vi gøre bedre?")} value={feedbackText} onChangeText={setFeedbackText}
            multiline maxLength={1000} editable={!busy} />
          <View style={styles.inlineActions}>
            <Action label={t("Send feedback")} icon="check" onPress={submitFeedback} disabled={busy || feedbackText.trim().length < 5} />
            <Action label={t("Annullér")} variant="secondary" onPress={() => setFeedbackOpen(false)} disabled={busy} />
          </View>
        </> : <Action label={t("Giv feedback")} variant="secondary" onPress={() => { setFeedbackSaved(false); setFeedbackOpen(true); }} disabled={busy} />}
      </View>}
    </AccountProfile>;
  } else if (tab === "home") {
    page = <Overview data={data} todaySession={todaySession} onStart={startToday} onResume={toTraining}
      onHistory={() => go("history")} onDetails={openWorkout} onGoal={(weeklyGoal) => commit((current) => ({ ...current, weeklyGoal }))} disabled={busy}
      profilePrompt={profile.age == null && !profile.deferred
        ? <AgePrompt onOpen={openAgeProfile} onDefer={deferProfile} busy={busy} />
        : null} />;
  } else if (tab === "workout") {
    page = evaluating && data.active ? (
      <Evaluation active={data.active} review={review} setReview={setReview} busy={busy}
        onBack={() => { Keyboard.dismiss(); setEvaluating(false); }} onSave={saveWorkout} />
    ) : (
      <Workout active={data.active} suggestedSession={suggestedSession} workouts={data.workouts} form={form} setForm={changeForm}
        favorites={favorites} onCatalog={() => { setShowCatalog(true); scroll.current?.scrollTo({ y: 0, animated: false }); }}
        templates={data.templates} onStartTemplate={(template) => startWorkout(null, null, template)}
        onDeleteTemplate={(id) => commit((current) => ({ ...current, templates: current.templates.filter((item) => item.id !== id) }))}
        restSeconds={data.restSeconds} onRestChange={changeRest} onRestPreference={setRestPreference}
        plannedEquipment={data.active?.plannedSession?.equipment ?? (data.plan?.id === data.active?.plannedSession?.planId ? data.plan?.equipment : undefined)}
        onReplaceExercise={replacePlannedExercise}
        onChoose={chooseExercise} onStart={startWorkout} onStartSuggested={startSuggested} onSet={saveSet} onEdit={editSet}
        onFormLayout={(event) => { formY.current = event.nativeEvent.layout.y; }}
        onCancelEdit={() => { setForm(blankForm()); setLocalMessage(null); }}
        onFinish={finishWorkout} onDiscard={discardWorkout} localMessage={localMessage} busy={busy}
        onUndoSet={undoLatestSet} canUndoSet={!!undoEntry && data.active?.id === undoEntry.workoutId && data.active.sets.at(-1)?.id === undoEntry.setId} />
    );
  } else if (tab === "history") {
    page = editingWorkout && detail ? (
      <EditWorkout key={detail.id} workout={detail} onCancel={() => { Keyboard.dismiss(); setEditingWorkout(false); }}
        onEntryLayout={() => scroll.current?.scrollToEnd({ animated: !reduceMotion })}
        onSave={updateCompletedWorkout} busy={busy} />
    ) : (
      <History workouts={data.workouts} detail={detail} onDetails={openWorkout} onBack={() => go("history")} onStart={toTraining}
        onShare={socialClient ? (id) => { setSocialWorkoutId(id); setTab("social"); } : null}
        onEdit={() => { setCelebration(""); setEditingWorkout(true); }} onDelete={deleteCompletedWorkout}
        onSaveTemplate={saveTemplate} busy={busy} />
    );
  } else if (tab === "calendar") {
    const closePlanEditor = () => { Keyboard.dismiss(); setEditingPlan(false); };
    page = editingPlan === "manual" ? (
      <ManualSessionForm key={calendarDay} date={calendarDay} session={data.manualSessions?.[calendarDay]}
        templates={data.templates ?? []} onCancel={closePlanEditor} onSave={saveManualSession} busy={busy} />
    ) : editingPlan === "generated" ? (
      <PlanForm plan={data.plan} defaults={preferences} onCancel={closePlanEditor} onSave={savePlan}
        onPause={pausePlan} onDelete={deletePlan} busy={busy} />
    ) : (
      <Calendar plan={enabledPlan(data)} paused={data.plan?.enabled === false} events={data.planEvents ?? emptyPlanEvents}
        manualSessions={data.manualSessions} workouts={data.workouts} active={data.active}
        selected={calendarDay} onSelect={setCalendarDay} onEdit={() => setEditingPlan("generated")} onResume={() => savePlan(data.plan)}
        onManual={() => setEditingPlan("manual")} onDetails={openWorkout}
        onStart={(session) => startWorkout(null, session)} onUndo={undoPlanException}
        onSkip={(session) => setPlanException(session, "skipped")} onRemove={(session) => setPlanException(session, "removed")}
        onSetDuration={saveSessionDuration} onReplaceExercise={replacePlannedExercise} onMove={moveCalendarSession}
        onScrollTop={() => scroll.current?.scrollTo({ y: 0, animated: false })} busy={busy} />
    );
  } else {
    page = (
      <>
        <Header title={t("Fremskridt")} description={t("Følg dine egne løft, og udforsk estimater for din aldersgruppe.")} />
        <View style={styles.chips}>
          {comparisonModes.map((mode) => (
            <Chip key={mode.id} label={t(mode.label)} selected={progressMode === mode.id}
              onPress={() => { Keyboard.dismiss(); setProgressMode(mode.id); }} />
          ))}
        </View>
        {progressMode === "age" ? (
          <AgeProgress profile={profile} exercise={referenceExercise} workouts={data.workouts}
            measurements={data.benchmarkResults} onMeasure={saveMeasurement} busy={busy}
            onExercise={(exercise) => { Keyboard.dismiss(); setReferenceExercise(exercise); }} onEdit={openAgeProfile} />
        ) : (
          <Progress workouts={data.workouts} selected={progressKey} onSelect={setProgressKey} onStart={toTraining} />
        )}
      </>
    );
  }

  return (
    <>
      <ScrollView
        ref={scroll}
        style={styles.flex}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        showsVerticalScrollIndicator={false}
      >
        <Animated.View style={[styles.page, { opacity }]}>
          {!!onLogout && tab !== "account" && <View style={styles.accountBar}>
            <Text style={[styles.small, styles.flex]} numberOfLines={1}>{displayName}</Text>
            <Action label={t("Profil")} variant="secondary" onPress={() => go("account")} disabled={busy} />
          </View>}
          {tab === "home" && status === "ready" && <LanguageChoice compact onChange={changeAccountLanguage} disabled={busy || loggingOut} />}
          {status === "ready" && (tab === "workout" || tab === "account" || ["offline", "pending", "conflict"].includes(syncStatus)) &&
            <View style={styles.syncBar}>
              <Text accessibilityLiveRegion="polite" style={[styles.small, styles.flex]}>{t({
                loading: "Tjekker synkronisering …", confirmed: "Gemt og synkroniseret", local: "Gemt på denne enhed",
                syncing: "Gemt på enheden · synkroniserer …", offline: "Offline · viser den sidst gemte log",
                pending: "Gemt på enheden · venter på synkronisering", conflict: "Ændringer på to enheder skal afstemmes.",
              }[syncStatus])}</Text>
              {syncStatus === "pending" && <Action label={t("Synkronisér nu")} variant="secondary" disabled={busy} onPress={() => refreshJournal()} />}
            </View>}
          {syncStatus === "conflict" && <View style={styles.cardPad}>
            <Text style={styles.small}>{t("Vælg, hvilken version der skal gælde for de ændringer, der overlapper.")}</Text>
            <View style={styles.inlineActions}>
              <Action label={t("Brug denne enheds version")} variant="secondary" disabled={busy} onPress={() => refreshJournal("local")} />
              <Action label={t("Brug den synkroniserede version")} variant="secondary" disabled={busy} onPress={() => refreshJournal("remote")} />
            </View>
          </View>}
          {!!error && <Text accessibilityRole="alert" style={styles.errorBanner}>{t(error)}</Text>}
          {reloadNeeded && <Action label={t("Indlæs seneste træningslog")} variant="secondary" onPress={() => {
            setReloadNeeded(false);
            setError("");
            setStatus("loading");
            setLoadAttempt((attempt) => attempt + 1);
          }} />}
          {!!accountError && <Text accessibilityRole="alert" style={styles.errorBanner}>{t(accountError)}</Text>}
          {!!accountNotice && <Text accessibilityLiveRegion="polite" style={styles.successText}>{t(accountNotice)}</Text>}
          {reminder && <View style={styles.cardPad}>
            <Text accessibilityLiveRegion="polite" style={styles.cardTitle}>{t("Du har et planlagt træningspas i dag.")}</Text>
            <View style={styles.inlineActions}>
              <Action label={t("Se dagens pas")} variant="secondary" disabled={busy} onPress={() => {
                setReminder(false);
                setCalendarDay(dayKey(new Date()));
                go("calendar");
              }} />
              <Action label={t("Luk påmindelse")} variant="secondary" disabled={busy} onPress={() => setReminder(false)} />
            </View>
          </View>}
          {!!celebration && tab === "history" && (
            <View style={styles.banner}>
              <Icon name="check" color={palette.accent} />
              <Text accessibilityLiveRegion="polite" style={styles.successText}>{celebration}</Text>
            </View>
          )}
          {page}
        </Animated.View>
      </ScrollView>
      {!keyboardOpen && <BottomNav tab={tab} onChange={go} />}
    </>
  );
}

function LocalProfileGate({ onBack }) {
  const { t, setLanguage } = useLanguage();
  const [journal, setJournal] = useState(null);
  const [restoring, setRestoring] = useState(true);
  const [remember, setRemember] = useState(false);
  const [create, setCreate] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    let active = true;
    restoreLocalProfile(AsyncStorage).then((session) => {
      if (active && session) {
        setUsername(session.name);
        setJournal(session);
      }
    }).catch(() => {
      if (active) setError("Det gemte login kunne ikke åbnes. Log ind igen.");
    }).finally(() => {
      if (active) setRestoring(false);
    });
    return () => { active = false; };
  }, []);

  async function submit() {
    if (pending.current || !username.trim() || !password) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const unlocked = await unlockLocalProfile({
        storage: AsyncStorage, create, username, password,
        legacyKeys: [STORAGE, LEGACY_STORAGE], loadLegacy: loadData, initialData,
      });
      setUsername(unlocked.name);
      setPassword("");
      setCreate(false);
      Keyboard.dismiss();
      try {
        if (remember) await unlocked.remember();
        else await forgetLocalProfile();
      } catch {
        setError("Valget om at huske login kunne ikke gemmes i browseren.");
      }
      setJournal(unlocked);
    } catch (failure) {
      setError(failure.message || "Profilen kunne ikke åbnes. Prøv igen.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function logout() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await forgetLocalProfile();
      setRemember(false);
      setJournal(null);
    } catch {
      setError("Det gemte login kunne ikke fjernes. Prøv at logge ud igen.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (restoring) return <View style={styles.page}><Header title="Training Log" description={t("Åbner din træningslog …")} /></View>;
  if (journal) return <TrainingApp journal={journal} onLogout={logout} accountError={error} loggingOut={busy} />;
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scrollContent}>
      <View style={styles.page}>
        <Header title="Training Log" description={create ? t("Opret en lokal profil") : t("Log ind for at åbne din træningslog")} />
        <View style={styles.cardPad}>
          <Field label={t("Brugernavn")} value={username} onChangeText={setUsername} editable={!busy}
            autoCapitalize="none" autoCorrect={false} autoComplete="username" maxLength={40} />
          <Field key={create ? "new" : "current"} label={t("Adgangskode")} value={password} onChangeText={setPassword} editable={!busy}
            autoComplete={create ? "new-password" : "current-password"} secureTextEntry maxLength={128}
            onSubmitEditing={submit} />
          {create && <Text style={styles.small}>{t("Adgangskoden skal have mindst 8 tegn.")}</Text>}
          <Pressable accessibilityRole="switch" accessibilityLabel={t("Husk mig")}
            accessibilityState={{ checked: remember, disabled: busy }} aria-checked={remember} disabled={busy}
            onPress={() => setRemember((current) => !current)} onKeyDown={(event) => {
              if (busy || event.key !== " ") return;
              event.preventDefault();
              if (!event.repeat) setRemember((current) => !current);
            }} style={styles.rememberRow}>
            <Text style={[styles.label, styles.flex]}>{t("Husk mig")}</Text>
            <Text accessible={false} aria-hidden style={[styles.rememberState, remember && styles.chartLatest]}>{remember ? t("Til") : t("Fra")}</Text>
            <View accessible={false} aria-hidden style={[styles.rememberTrack, remember && styles.rememberTrackOn]}>
              <View style={styles.rememberThumb} />
            </View>
          </Pressable>
          {!!error && <Text accessibilityRole="alert" style={styles.errorBanner}>{t(error)}</Text>}
          <Action label={busy ? t("Vent et øjeblik…") : create ? t("Opret profil") : t("Log ind")} icon="check"
            disabled={busy || !username.trim() || !password} onPress={submit} />
          <Action label={create ? t("Tilbage til login") : t("Opret en profil")} variant="secondary" disabled={busy}
            onPress={() => { setCreate(!create); setPassword(""); setError(""); }} />
          {onBack && <Action label={t("Tilbage til fælles login")} variant="secondary" onPress={onBack} disabled={busy} />}
        </View>
        <Text style={styles.small}>{create
          ? t("Din profil gemmes lokalt. Den første profil overtager træning, der allerede er gemt her.")
          : t("Din profil og træningsdata gemmes lokalt.")}</Text>
        <LanguageChoice onChange={setLanguage} disabled={busy} />
      </View>
    </ScrollView>
  );
}

const usernamePattern = /^[a-z0-9._-]{3,30}$/;
const cleanUsername = (value) => value.trim().toLowerCase();

function UsernameSettings({ client, username, onUsername, loadError }) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const candidate = cleanUsername(draft);
  const pending = useRef(false);

  async function save() {
    if (pending.current || !usernamePattern.test(candidate)) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const { data, error } = await client.rpc("training_username", { requested: candidate });
      if (error) setError(error.code === "23505" ? "Det brugernavn er optaget." : "Brugernavnet kunne ikke gemmes. Prøv igen.");
      else onUsername(data);
    } finally { pending.current = false; setBusy(false); }
  }

  return <View style={styles.cardPad}>
    {username ? <><Text style={styles.label}>{t("Brugernavn")}</Text><Text style={styles.body}>{username}</Text></> : username === null && <>
      <Field label={t("Vælg brugernavn")} value={draft} onChangeText={setDraft} editable={!busy} maxLength={30} autoCapitalize="none" autoCorrect={false} />
      <Text style={styles.small}>{t("3–30 tegn: bogstaverne a–z, tal, punktum, bindestreg eller understregning.")}</Text>
      <Action label={t("Gem brugernavn")} variant="secondary" onPress={save} disabled={busy || !usernamePattern.test(candidate)} />
    </>}
    {!!(error || loadError) && <Text accessibilityRole="alert" style={styles.errorBanner}>{t(error || loadError)}</Text>}
  </View>;
}

function CloudProfileGate() {
  const { t, setLanguage } = useLanguage();
  const [client, setClient] = useState(cloudAuth.initial);
  const activeClient = useRef(cloudAuth.initial);
  const [user, setUser] = useState(undefined);
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [remember, setRemember] = useState(false);
  const [identity, setIdentity] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const id = user?.id;
  const accountEmail = user?.email;
  const journal = useMemo(() => id ? createCloudJournal(client, { id, email: accountEmail }, initialData) : null, [client, id, accountEmail]);

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (client !== activeClient.current) return;
      setUser(session?.user ?? null);
      if (event === "PASSWORD_RECOVERY") setMode("reset");
      if (event === "SIGNED_OUT") { setMode("login"); setRemember(false); }
    });
    return () => subscription.unsubscribe();
  }, [client]);

  useEffect(() => {
    if (!id) { setIdentity(null); return; }
    let active = true;
    client.rpc("training_username").then(({ data, error }) => {
      if (active) setIdentity({ id, username: data, error: error ? "Brugernavnet kunne ikke indlæses. Prøv at åbne profilen igen." : "" });
    });
    return () => { active = false; };
  }, [client, id]);

  function show(next) {
    setMode(next);
    setError("");
    setNotice("");
    setPassword("");
    setPasswordVisible(false);
  }

  async function run(operation, fallback) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try { await operation(); }
    catch (failure) { setError(failure.code === "profile-changed" ? failure.message : fallback); }
    finally { pending.current = false; setBusy(false); }
  }

  async function submit() {
    const address = email.trim();
    const candidate = cleanUsername(username);
    if (pending.current || (mode !== "reset" && !address) ||
        (mode !== "recover" && !password)) return;
    if ((mode === "register" || mode === "recover") && !selfServiceAccounts) return;
    if (mode === "register" && (!address.includes("@") || !usernamePattern.test(candidate))) {
      setError("Tjek din mailadresse og dit brugernavn.");
      return;
    }
    const emailRedirectTo = globalThis.location.origin;
    Keyboard.dismiss();
    if (mode === "register" || mode === "reset") {
      if ([...password].length < 8) { setError("Adgangskoden skal have mindst 8 tegn."); return; }
    }
    const signInClient = mode === "login" ? cloudAuth.forSignIn(remember) : client;
    const auth = signInClient.auth;
    await run(async () => {
      if (mode === "recover") {
        const result = await auth.resetPasswordForEmail(address, { redirectTo: emailRedirectTo });
        if (result.error) throw result.error;
        show("login");
        setNotice("Hvis mailadressen har en konto, får du et link til at skifte adgangskode.");
      } else if (mode === "reset") {
        const result = await auth.updateUser({ password });
        if (result.error) throw result.error;
        show("login");
        setNotice("Din adgangskode er opdateret.");
      } else if (mode === "register") {
        const result = await auth.signUp({ email: address, password, options: { emailRedirectTo, data: { training_log_username: candidate } } });
        if (result.error) throw result.error;
        show("login");
        if (!result.data.session) setNotice("Tjek din mail for et link til at bekræfte din konto.");
      } else {
        const result = await (async () => {
          if (address.includes("@")) return auth.signInWithPassword({ email: address, password });
          const loginName = cleanUsername(address);
          if (!usernamePattern.test(loginName)) throw new Error("invalid_credentials");
          const attempt = await signInClient.functions.invoke("training-sign-in", { body: { username: loginName, password } });
          if (attempt.error) throw attempt.error;
          return auth.setSession(attempt.data);
        })();
        if (result.error?.code === "email_not_confirmed") {
          setError("Bekræft din mailadresse, før du logger ind.");
          return;
        }
        if (result.error) throw result.error;
        if (signInClient !== client) {
          activeClient.current = signInClient;
          setClient(signInClient);
          setUser(result.data.user);
        }
        show("login");
      }
    }, mode === "login" ? "Tjek din mailadresse eller dit brugernavn og din adgangskode."
      : "Handlingen kunne ikke gennemføres. Prøv igen om lidt.");
  }

  if (user === undefined) return <View style={styles.page}><Header title="Training Log" description={t("Åbner din konto …")} /></View>;
  if (journal && mode !== "reset") {
    const ownIdentity = identity?.id === id ? identity : null;
    return <TrainingApp key={id} journal={journal} socialClient={client} accountUsername={ownIdentity?.username} accountError={error} accountNotice={notice}
      accountSettings={<UsernameSettings client={client} username={ownIdentity?.username} loadError={ownIdentity?.error}
        onUsername={(username) => setIdentity({ id, username })} />}
      loggingOut={busy} onLogout={() => run(async () => {
        const { error: logoutError } = await client.auth.signOut({ scope: "local" });
        if (logoutError) throw logoutError;
        await journal.clearSyncedCache();
        show("login");
      }, "Du kunne ikke logges ud. Prøv igen.")} />;
  }

  const resetting = mode === "reset";
  const recovering = mode === "recover";
  const registering = mode === "register";
  const activeTab = mode === "login" || registering;
  const showPasswordLabel = passwordVisible ? t("Skjul adgangskode") : t("Vis adgangskode");
  const label = resetting ? "Gem ny adgangskode" : recovering ? "Send link"
    : registering ? "Opret konto" : "Log ind";
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.authScroll}>
      <View style={styles.authPage}>
        <View style={styles.authBrand}><Image source={require("./assets/icon.png")} style={styles.authLogo} accessibilityIgnoresInvertColors />
          <Text style={styles.authBrandName}>Training Log</Text></View>
        <View style={[styles.cardPad, styles.authCard]}>
          {activeTab && <View style={styles.authTabs} accessibilityRole="tablist">
            {[ ["login", "Log ind"], ["register", "Opret konto"] ].map(([screen, title]) => (
              <Pressable key={screen} accessibilityRole="tab" accessibilityState={{ selected: mode === screen }}
                disabled={busy} onPress={() => show(screen)} style={[styles.authTab, mode === screen && styles.authTabActive]}>
                <Text style={[styles.authLinkText, mode === screen && styles.authTabActiveText]}>{t(title)}</Text>
              </Pressable>
            ))}
          </View>}
          <View style={styles.authIntro}>
            <Text accessibilityRole="header" style={styles.authHeading}>{t(registering ? "Opret din konto"
              : recovering ? "Nulstil adgangskode" : resetting ? "Vælg ny adgangskode" : "Velkommen tilbage")}</Text>
            <Text style={styles.body}>{t(registering ? "Gem dine træninger og følg dine fremskridt på alle dine enheder."
                : recovering ? "Indtast mailadressen på din konto." : resetting ? "Brug mindst 8 tegn." : "Åbn din træningslog og fortsæt, hvor du slap.")}</Text>
          </View>
          {!resetting && <Field label={t(mode === "login" ? "Mailadresse eller brugernavn" : "Mailadresse")} value={email} onChangeText={setEmail} editable={!busy}
              keyboardType={mode === "login" ? "default" : "email-address"} autoCapitalize="none" autoCorrect={false} autoComplete={mode === "login" ? "username" : "email"} />}
          {registering && <Field label={t("Brugernavn")} value={username} onChangeText={setUsername} editable={!busy} maxLength={30}
            autoCapitalize="none" autoCorrect={false} autoComplete="username" />}
          {!recovering && <Field key={mode} label={resetting ? t("Ny adgangskode") : t("Adgangskode")}
            value={password} onChangeText={setPassword} editable={!busy} secureTextEntry={!passwordVisible} autoCapitalize="none" autoCorrect={false}
            accessory={<Pressable accessibilityRole="button" accessibilityLabel={showPasswordLabel} disabled={busy}
              style={styles.authPasswordToggle} onPress={() => setPasswordVisible((shown) => !shown)}>
              <Text style={styles.authLinkText}>{t(passwordVisible ? "Skjul" : "Vis")}</Text>
            </Pressable>}
            autoComplete={registering || resetting ? "new-password" : "current-password"} onSubmitEditing={submit} />}
          {registering && <Text style={styles.small}>{t("3–30 tegn: bogstaverne a–z, tal, punktum, bindestreg eller understregning.")}</Text>}
          {(registering || resetting) && <Text style={styles.small}>{t("Adgangskoden skal have mindst 8 tegn.")}</Text>}
          {mode === "login" && <View style={styles.authOptions}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 9, minHeight: 44, color: palette.text, fontSize: 14, fontWeight: 700 }}>
              <input type="checkbox" checked={remember} disabled={busy} onChange={(event) => setRemember(event.target.checked)}
                style={{ accentColor: palette.accent, width: 20, height: 20, margin: 0 }} />
              {t("Husk mig på denne enhed")}
            </label>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => show("recover")} style={styles.authForgot}>
              <Text style={styles.authLinkText}>{t("Glemt adgangskode?")}</Text>
            </Pressable>
          </View>}
          {!selfServiceAccounts && (registering || recovering) && <Text style={styles.small}>{t("Mailfunktionen åbner, når prøveperioden er klar til nye konti.")}</Text>}
          {!!error && <Text accessibilityRole="alert" style={styles.errorBanner}>{t(error)}</Text>}
          {!!notice && <Text accessibilityLiveRegion="polite" style={styles.successText}>{t(notice)}</Text>}
          <Action label={busy ? t("Vent et øjeblik…") : t(label)} onPress={submit}
            disabled={busy || (!resetting && !email.trim()) || (!recovering && !password) ||
              (registering && !usernamePattern.test(cleanUsername(username))) || (!selfServiceAccounts && (registering || recovering))} />
          {!activeTab && !resetting && <Action label={t("Tilbage")} variant="secondary" onPress={() => show("login")} disabled={busy} />}
        </View>
        {!journal && <LanguageChoice compact onChange={setLanguage} disabled={busy} />}
      </View>
    </ScrollView>
  );
}

export default function App() {
  const [language, updateLanguage] = useState("da");
  const setLanguage = useRef((next) => {
    updateLanguage(next);
    AsyncStorage.setItem("training-log-language", next).catch(() => {});
  }).current;
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem("training-log-language").then((saved) => {
      if (active && isSupportedLanguage(saved)) updateLanguage(saved);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (Platform.OS === "web") globalThis.document.documentElement.lang = language;
  }, [language]);
  return (
    <LanguageContext.Provider value={{ language, setLanguage }}>
    <SafeAreaProvider style={styles.screen}>
      <SafeAreaView style={styles.screen}>
        <StatusBar barStyle="light-content" backgroundColor={palette.background} />
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          {cloudAuth ? <CloudProfileGate /> : Platform.OS === "web" ? <LocalProfileGate /> : <TrainingApp />}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
    </LanguageContext.Provider>
  );
}

const webDepth = Platform.OS === "web" ? {
  screen: {
    backgroundImage: "radial-gradient(ellipse at 50% 0%, #343434 0%, #282828 48%, #232323 84%)",
  },
  card: {
    backgroundImage: "linear-gradient(155deg, rgba(255,255,255,0.065), rgba(0,0,0,0.1))",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.12), 0 4px 8px rgba(0,0,0,0.25), 0 12px 24px -8px rgba(0,0,0,0.42)",
  },
  hero: {
    backgroundImage: "linear-gradient(145deg, #454545, #363636 52%, #2C2C2C)",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.22), 0 7px 12px rgba(0,0,0,0.25), 0 22px 36px -9px rgba(0,0,0,0.55)",
  },
  button: {
    backgroundImage: "linear-gradient(180deg, #80F0E2, #50E0D0 55%, #3BC7B8)",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.56), 0 3px 0 #25877D, 0 7px 13px rgba(0,0,0,0.33)",
  },
  buttonPressed: {
    transform: [{ translateY: 2 }],
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.34), 0 1px 0 #25877D, 0 3px 5px rgba(0,0,0,0.28)",
  },
  nav: { boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08), 0 -6px 21px rgba(0,0,0,0.3)" },
} : {};

const cardSurface = {
  backgroundColor: palette.card,
  borderColor: palette.border,
  borderWidth: 1,
  ...webDepth.card,
};

const styles = StyleSheet.create({
  goalTrack: { height: 8, backgroundColor: palette.raised, borderRadius: 8, overflow: "hidden" },
  goalFill: { height: "100%", backgroundColor: palette.accent, borderRadius: 8 },
  suggestionBox: { backgroundColor: palette.accentSoft, borderRadius: 14, padding: 12, gap: 8 },
  setTable: { backgroundColor: palette.background, borderRadius: 12, paddingHorizontal: 10 },
  setTableRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border, paddingVertical: 6 },
  setTableIndex: { color: palette.muted, fontSize: 13, minWidth: 29 },
  syncBar: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, paddingVertical: 4 },
  accountBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  rememberRow: {
    flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, minHeight: 52,
    backgroundColor: palette.raised, borderWidth: 1, borderColor: palette.border, borderRadius: 12,
  },
  rememberState: { color: palette.muted, fontSize: 13, fontWeight: "700" },
  rememberTrack: {
    width: 52, height: 28, paddingHorizontal: 3, borderRadius: 14, borderWidth: 1, borderColor: palette.controlBorder,
    backgroundColor: palette.background, flexDirection: "row", alignItems: "center",
  },
  rememberTrackOn: { justifyContent: "flex-end", backgroundColor: palette.accent, borderColor: palette.accent },
  rememberThumb: { width: 20, height: 20, borderRadius: 10, backgroundColor: palette.text },
  screen: { flex: 1, backgroundColor: palette.background, ...webDepth.screen },
  inlineActions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  modeTabs: { marginTop: 7 },
  dangerText: { color: palette.danger },
  calendarHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  calendarRange: { flex: 1, textAlign: "center", color: palette.text, fontSize: 15, fontWeight: "700" },
  calendarArrow: { minWidth: 42, paddingHorizontal: 10 },
  calendarLink: { minHeight: 44, alignSelf: "flex-start", justifyContent: "center", paddingHorizontal: 8 },
  calendarDays: { flexDirection: "row", gap: 4 },
  calendarDay: { flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center", minHeight: 65, gap: 4,
    borderRadius: 9, backgroundColor: palette.raised, borderWidth: 1, borderColor: "transparent" },
  calendarDaySelected: { backgroundColor: "#244441", borderColor: palette.accent },
  calendarDayLabel: { fontSize: 10, fontWeight: "700", color: palette.muted },
  calendarDayNumber: { fontSize: 16, fontWeight: "800", color: palette.text },
  calendarDot: { borderRadius: 3, width: 6, height: 6, backgroundColor: "transparent" },
  calendarDotPlanned: { backgroundColor: palette.accentText },
  calendarDotSkipped: { backgroundColor: palette.danger },
  calendarDotDone: { backgroundColor: palette.accent },
  editButton: { minHeight: 44, minWidth: 60, justifyContent: "center", alignItems: "center" },
  estimateBox: { borderRadius: 12, padding: 14, gap: 4, backgroundColor: palette.raised },
  referenceMarker: { color: palette.muted, fontSize: 13, fontWeight: "700" },
  estimateValue: { color: palette.accent, fontSize: 29, lineHeight: 36, fontWeight: "800" },
  sliderTouch: { height: 44, marginHorizontal: 10, justifyContent: "center" },
  sliderTrack: { height: 7, borderRadius: 4, backgroundColor: palette.controlBorder },
  sliderFill: { height: 7, borderRadius: 4, backgroundColor: palette.accent },
  sliderThumb: { position: "absolute", top: -6, marginLeft: -9, width: 19, height: 19, borderRadius: 10, backgroundColor: palette.accent },
  sliderLabels: { flexDirection: "row", justifyContent: "space-between" },
  durationHeading: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  durationValue: { color: palette.accent, fontSize: 20, fontWeight: "800" },
  durationEditor: { backgroundColor: palette.raised, borderRadius: 12, padding: 12, gap: 12 },
  videoLink: { minHeight: 44, alignItems: "center", flexDirection: "row", gap: 4, paddingHorizontal: 4 },
  swapButton: { alignSelf: "flex-start", justifyContent: "center", minHeight: 44 },
  swapChoices: { marginHorizontal: 10, marginBottom: 10, padding: 10, borderRadius: 10, gap: 6, backgroundColor: palette.raised },
  swapChoice: { flexDirection: "row", alignItems: "center", gap: 4 },
  flex: { flex: 1 },
  icon: { width: 24, height: 24 },
  scrollContent: { flexGrow: 1 },
  authScroll: { flexGrow: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 20, paddingVertical: 28 },
  authPage: { width: "100%", maxWidth: 450, gap: 18 },
  authBrand: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  authLogo: { width: 42, height: 42, borderRadius: 11, borderWidth: 1, borderColor: palette.border },
  authBrandName: { color: palette.text, fontSize: 22, fontWeight: "800", letterSpacing: -0.5 },
  authCard: { gap: 14, padding: 20 },
  authTabs: { flexDirection: "row", gap: 4, padding: 3, borderRadius: 13, backgroundColor: palette.background, borderWidth: 1, borderColor: palette.border },
  authTab: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 6, borderRadius: 10 },
  authTabActive: { backgroundColor: palette.accentSoft },
  authTabActiveText: { color: palette.text },
  authIntro: { paddingVertical: 2, gap: 5 },
  authHeading: { color: palette.text, fontSize: 28, lineHeight: 33, letterSpacing: -0.7, fontWeight: "800" },
  authInputRow: { position: "relative", justifyContent: "center" },
  authInputWithAccessory: { paddingRight: 76 },
  authPasswordToggle: { position: "absolute", right: 4, minWidth: 66, minHeight: 44, alignItems: "center", justifyContent: "center" },
  authLinkText: { color: palette.accentText, fontSize: 14, fontWeight: "700" },
  authOptions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", columnGap: 12 },
  authForgot: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  authLanguages: { flexDirection: "row", alignItems: "center", justifyContent: "center", flexWrap: "wrap", gap: 9 },
  page: { width: "100%", maxWidth: 620, alignSelf: "center", paddingHorizontal: 20, paddingTop: 24, paddingBottom: 26, gap: 14 },
  header: { gap: 7, marginBottom: 8, paddingRight: 12 },
  eyebrow: { color: palette.accentText, fontSize: 13, fontWeight: "700" },
  title: { color: palette.text, fontSize: 38, fontWeight: "800", letterSpacing: -1.6 },
  heading: { color: palette.text, fontSize: 21, fontWeight: "800", letterSpacing: -0.4 },
  body: { color: palette.muted, fontSize: 15, lineHeight: 22 },
  small: { color: palette.muted, fontSize: 13, lineHeight: 19 },
  cardTitle: { color: palette.text, fontSize: 17, fontWeight: "700", lineHeight: 22 },
  section: { gap: 11, marginTop: 8 },
  hero: { ...cardSurface, ...webDepth.hero, backgroundColor: palette.hero, borderRadius: 26, padding: 21, gap: 10, overflow: "hidden" },
  heroOrbitOuter: { position: "absolute", right: -44, top: -70, height: 204, width: 204, borderRadius: 102, borderWidth: 1, borderColor: palette.heroRing },
  heroOrbitInner: { position: "absolute", right: -17, top: -52, height: 154, width: 154, borderRadius: 77, borderWidth: 1, borderColor: palette.heroRing },
  heroIcon: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: palette.accentSoft, marginBottom: 2 },
  heroTitle: { color: palette.text, fontSize: 28, fontWeight: "800", letterSpacing: -0.65 },
  heroBody: { color: palette.muted, fontSize: 15, lineHeight: 22, maxWidth: 280 },
  heroButton: { marginTop: 6 },
  action: { minHeight: 49, borderRadius: 13, paddingHorizontal: 13, paddingVertical: 10, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  primary: { backgroundColor: palette.accent, ...webDepth.button },
  primaryPressed: { ...webDepth.buttonPressed },
  secondary: { backgroundColor: palette.raised, borderColor: palette.border, borderWidth: 1 },
  actionText: { color: palette.text, fontWeight: "800", fontSize: 15, flexShrink: 1, textAlign: "center" },
  primaryText: { color: palette.accentInk },
  disabled: { opacity: 0.53 },
  pressed: { opacity: 0.75, transform: [{ scale: 0.99 }] },
  back: { alignSelf: "flex-start", marginBottom: 6 },
  card: { ...cardSurface, borderRadius: 19, paddingHorizontal: 14 },
  cardPad: { ...cardSurface, borderRadius: 19, padding: 16, gap: 12 },
  empty: { ...cardSurface, borderRadius: 19, padding: 16, gap: 9 },
  metrics: { flexDirection: "row", gap: 8 },
  metric: { ...cardSurface, flex: 1, borderRadius: 17, paddingHorizontal: 9, paddingVertical: 12, gap: 4 },
  metricValue: { color: palette.text, fontSize: 26, fontWeight: "800", letterSpacing: -0.45 },
  metricLabel: { color: palette.muted, fontWeight: "600", fontSize: 12, lineHeight: 16 },
  workoutCard: { ...cardSurface, flexDirection: "row", alignItems: "center", gap: 11, padding: 13, borderRadius: 17 },
  tileIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: palette.raised, alignItems: "center", justifyContent: "center" },
  activeCard: { flexDirection: "row", alignItems: "center", gap: 11, borderRadius: 16, backgroundColor: palette.accentSoft, padding: 13 },
  activeDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: palette.accent },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: { minHeight: 44, maxWidth: "100%", justifyContent: "center", paddingHorizontal: 11, paddingVertical: 8, borderRadius: 11, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.raised },
  chipSelected: { backgroundColor: palette.accentSoft, borderColor: palette.accentBorder },
  chipText: { color: palette.muted, fontWeight: "700", fontSize: 13 },
  chipSelectedText: { color: palette.accent },
  field: { flexGrow: 1, gap: 6, minWidth: 0 },
  fieldsRow: { flexDirection: "row", gap: 10 },
  label: { color: palette.text, fontSize: 13, fontWeight: "700" },
  input: { color: palette.text, backgroundColor: palette.background, borderWidth: 1, borderColor: palette.controlBorder, borderRadius: 11, minHeight: 47, paddingHorizontal: 11, paddingVertical: 10, fontSize: 16 },
  multiline: { minHeight: 88, textAlignVertical: "top" },
  setRow: { minHeight: 61, gap: 11, paddingVertical: 9, flexDirection: "row", alignItems: "center" },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border },
  setNumber: { color: palette.faint, width: 27, fontSize: 13, fontWeight: "700" },
  setTitle: { color: palette.text, fontWeight: "700", fontSize: 15, lineHeight: 21 },
  editText: { color: palette.accentText, fontSize: 13, fontWeight: "800" },
  chart: { flexDirection: "row", justifyContent: "space-around", alignItems: "flex-end", minHeight: 128, gap: 5 },
  chartColumn: { flex: 1, maxWidth: 72, minWidth: 0, alignItems: "center", gap: 5 },
  chartBar: { width: "65%", minWidth: 8, maxWidth: 38, borderTopLeftRadius: 6, borderTopRightRadius: 6, backgroundColor: palette.chartBar },
  chartBarLatest: { backgroundColor: palette.accent },
  chartValue: { color: palette.muted, fontSize: 12, fontWeight: "800", maxWidth: "100%" },
  chartLatest: { color: palette.accent },
  chartDate: { color: palette.faint, fontSize: 10 },
  banner: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: palette.accentSoft, borderRadius: 12, padding: 10 },
  successText: { color: palette.accent, fontSize: 14, fontWeight: "700", flexShrink: 1 },
  errorText: { color: palette.danger, fontSize: 14 },
  errorBanner: { backgroundColor: palette.errorBackground, color: palette.danger, padding: 12, borderRadius: 12, fontSize: 14 },
  navShell: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border, backgroundColor: palette.background, ...webDepth.nav },
  nav: { width: "100%", maxWidth: 620, alignSelf: "center", flexDirection: "row", justifyContent: "space-around", paddingHorizontal: 7, paddingTop: 7, paddingBottom: 4 },
  navItem: { flex: 1, alignItems: "center", justifyContent: "center", padding: 3, minHeight: 54, gap: 3 },
  navIcon: { width: 48, height: 29, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  navIconActive: { backgroundColor: palette.accent },
  navText: { color: palette.muted, fontSize: 11, fontWeight: "600", maxWidth: "100%" },
  navTextActive: { color: palette.text, fontWeight: "800" },
});
