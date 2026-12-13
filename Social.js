import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Linking, View } from "react-native";
import { Text } from "./typography";
import { useLanguage } from "./language";
import { searchKey } from "./exerciseCatalog";
import gyms from "./copenhagenGyms.json";

const exercises = { bench: "Bænkpres", squat: "Squat", deadlift: "Dødløft" };
const periods = { 7: "7 dage", 30: "30 dage", 90: "90 dage", 0: "Hele perioden" };
const gymNames = new Map(gyms.map(([id, name]) => [id, name]));
const gymSearch = gyms.map(([id, name, address]) => ({ id, name, address, query: searchKey(name + " " + address) }))
  .sort((a, b) => a.name.localeCompare(b.name, "da"));
const unavailable = "Fællesskab er endnu ikke aktiveret på serveren.";

function errorMessage(error) {
  if (["PGRST202", "42883"].includes(error?.code)) return unavailable;
  if (error?.message === "username_required") return "Opret et brugernavn under Profil først.";
  if (error?.message === "member_unavailable") return "Brugeren blev ikke fundet eller har ikke åbnet for venneanmodninger.";
  if (error?.message === "workout_not_synced") return "Synkronisér passet, før du deler det.";
  return "Handlingen kunne ikke gennemføres. Prøv igen.";
}

function formatDay(value, locale) {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" })
    .format(new Date(value.length === 10 ? value + "T12:00:00" : value));
}

function GymPicker({ selected, onSelect, allowNone, busy, ui }) {
  const { t } = useLanguage();
  const { Action, Field, styles } = ui;
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(!selected);
  const [limit, setLimit] = useState(10);
  const search = searchKey(query).split(" ").filter(Boolean);
  const found = gymSearch.filter(({ query: text }) => search.every((term) => text.includes(term)));
  const select = (value) => { onSelect(value); setExpanded(false); };
  return <View style={styles.suggestionBox}>
    {!!selected && <Text style={styles.cardTitle}>{gymNames.get(selected)}</Text>}
    {expanded ? <>
      <Field label={t("Søg efter fitnesscenter")} value={query} onChangeText={(text) => { setQuery(text); setLimit(10); }}
        placeholder={t("Fx Nørrebro eller FitnessX")} editable={!busy} maxLength={70} />
      {allowNone && <Action label={t("Uden fitnesscenter")} variant="secondary" onPress={() => select(null)} disabled={busy} />}
      {found.slice(0, limit).map(({ id, name, address }) => <View key={id} style={styles.rowBorder}>
        <Action label={name} accessibilityLabel={name + " · " + address} onPress={() => select(id)} variant="secondary" disabled={busy} />
        <Text style={styles.small}>{address}</Text>
      </View>)}
      {!found.length && <Text style={styles.small}>{t("Ingen centre matcher din søgning.")}</Text>}
      {found.length > limit && <Action label={t("Vis flere")} variant="secondary" onPress={() => setLimit(limit + 15)} />}
    </> : <Action label={t(selected ? "Skift center" : "Vælg center")} variant="secondary" onPress={() => setExpanded(true)} disabled={busy} />}
  </View>;
}

function ShareForm({ workout, current, onSave, onCancel, busy, synced, ui }) {
  const { t } = useLanguage();
  const { Action, Chip, styles } = ui;
  const [withFriends, setWithFriends] = useState(current?.friends ?? true);
  const [gym, setGym] = useState(current?.gym_id ?? null);
  const [withGym, setWithGym] = useState(current?.gym_records ?? false);
  return <View style={styles.cardPad}>
    <Text style={styles.cardTitle}>{workout.name}</Text>
    <Text style={styles.small}>{t("Venner ser dato, øvelser og antal sæt. Centerranglisten viser brugernavn, bedste sæt og dato.")}</Text>
    <View style={styles.chips}>
      <Chip label={t("Del med venner")} selected={withFriends} disabled={busy} onPress={() => setWithFriends(!withFriends)} />
      <Chip label={t("Med på centerranglisten")} selected={withGym} disabled={busy} onPress={() => setWithGym(!withGym)} />
    </View>
    {(withGym || withFriends) && <GymPicker selected={gym} onSelect={setGym} allowNone={!withGym} busy={busy} ui={ui} />}
    {!synced && <Text style={styles.small}>{t("Synkronisér passet, før du deler det.")}</Text>}
    <View style={styles.inlineActions}>
      <Action label={t("Gem deling")} icon="check" disabled={busy || !synced || (withGym && !gym) || (!withFriends && !withGym)}
        onPress={() => onSave(gym, withFriends, withGym)} />
      {!!current && <Action label={t("Stop deling")} variant="secondary" disabled={busy} onPress={() => onSave(null, false, false)} />}
      <Action label={t("Annullér")} variant="secondary" disabled={busy} onPress={onCancel} />
    </View>
  </View>;
}

export function Social({ client, username, workouts, initialWorkoutId, synced, ui }) {
  const { t, language } = useLanguage();
  const { Action, Chip, Field, Header, Section, Empty, styles } = ui;
  const locale = { da: "da-DK", en: "en-GB", sv: "sv-SE", de: "de-DE" }[language] ?? "da-DK";
  const [open, setOpen] = useState(null);
  const [view, setView] = useState(initialWorkoutId ? "share" : "feed");
  const [friends, setFriends] = useState([]);
  const [feed, setFeed] = useState([]);
  const [shares, setShares] = useState(null);
  const [handle, setHandle] = useState("");
  const [gym, setGym] = useState(null);
  const [exercise, setExercise] = useState("bench");
  const [period, setPeriod] = useState(30);
  const [records, setRecords] = useState(null);
  const [workoutId, setWorkoutId] = useState(initialWorkoutId || null);
  const [limit, setLimit] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmOff, setConfirmOff] = useState(false);
  const working = useRef(false);

  const rpc = useCallback(async (name, args = {}) => {
    const { data, error: failure } = await client.rpc(name, args);
    if (failure) throw failure;
    return data;
  }, [client]);

  const loadView = useCallback(async (mode) => {
    if (mode === "friends") setFriends(await rpc("training_friends"));
    if (mode === "feed") setFeed(await rpc("training_friend_feed"));
    if (mode === "share") setShares(await rpc("training_my_shares"));
  }, [rpc]);

  useEffect(() => {
    if (!client) return;
    let here = true;
    rpc("training_social_status").then((value) => { if (here) setOpen(value); })
      .catch((failure) => { if (here) setError(errorMessage(failure)); });
    return () => { here = false; };
  }, [client, rpc]);

  useEffect(() => {
    if (open !== true || view === "gyms") return;
    loadView(view).catch((failure) => setError(errorMessage(failure)));
  }, [open, view, loadView]);

  useEffect(() => {
    if (open !== true || view !== "gyms" || !gym) return;
    let here = true;
    setRecords(null);
    rpc("training_gym_records", { selected_gym: gym, exercise, last_days: period })
      .then((value) => { if (here) setRecords(value); })
      .catch((failure) => { if (here) { setError(errorMessage(failure)); setRecords([]); } });
    return () => { here = false; };
  }, [rpc, open, view, gym, exercise, period]);

  async function act(operation) {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try { await operation(); return true; }
    catch (failure) { setError(errorMessage(failure)); return false; }
    finally { setBusy(false); working.current = false; }
  }

  const shareMap = useMemo(() => new Map((shares ?? []).map((share) => [share.workout_id, share])), [shares]);
  const selectedWorkout = workouts.find(({ id }) => id === workoutId);
  const normalized = handle.trim().toLowerCase();
  const canRequest = /^[a-z0-9._-]{3,30}$/.test(normalized) && normalized !== username;
  const changeView = (next) => {
    setError("");
    setNotice("");
    setView(next);
  };
  const changeStatus = (enable_social) => act(async () => {
    setOpen(await rpc("training_social_status", { enable_social }));
    setConfirmOff(false);
    if (!enable_social) { setShareDefaults(); }
  });

  function setShareDefaults() {
    setView("feed");
    setWorkoutId(null);
    setFriends([]);
    setFeed([]);
    setShares(null);
  }

  if (!client) return <Empty icon="social" title={t("Fællesskab")}
    description={t("Log ind i webudgaven for at bruge venner og ranglister.")} />;

  return <>
    <Header title={t("Fællesskab")} />
    {!!error && <Text accessibilityRole="alert" style={styles.errorBanner}>{t(error)}</Text>}
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.successText}>{t(notice)}</Text>}
    {open === null && !error && <Text style={styles.small}>{t("Henter fællesskab …")}</Text>}
    {open === false && <View style={styles.cardPad}>
      <Text style={styles.cardTitle}>{t("Træn med venner")}</Text>
      <Text style={styles.body}>{t("Når du tilmelder dig, kan andre finde dig på dit præcise brugernavn. Du vælger, hvilke afsluttede pas du vil dele.")}</Text>
      {username ? <Action label={t("Aktivér fællesskab")} onPress={() => changeStatus(true)} disabled={busy} />
        : <Text style={styles.small}>{t("Opret et brugernavn under Profil først.")}</Text>}
    </View>}
    {open === true && <>
      <View style={styles.chips}>
        {Object.entries({ feed: "Aktivitet", friends: "Venner", gyms: "Centre", share: "Del et pas" }).map(([id, label]) =>
          <Chip key={id} label={t(label)} selected={view === id} onPress={() => changeView(id)} disabled={busy} />)}
      </View>
      {view === "feed" && <Section title={t("Venners træning")}>
        <Action label={t("Opdatér")} variant="secondary" disabled={busy} onPress={() => act(() => loadView("feed"))} />
        {!feed.length && <Text style={styles.body}>{t("Ingen delte træningspas endnu.")}</Text>}
        {feed.map((item, index) => <View key={item.username + item.workout_day + index} style={styles.cardPad}>
          <Text style={styles.cardTitle}>@{item.username}</Text>
          <Text style={styles.small}>{formatDay(item.workout_day, locale)} · {item.set_count} {t("Sæt").toLowerCase()}{item.gym ? " · " + item.gym : ""}</Text>
          <Text style={styles.body}>{item.exercises.join(" · ")}</Text>
        </View>)}
      </Section>}
      {view === "friends" && <Section title={t("Find venner")}>
        <View style={styles.cardPad}>
          <Field label={t("Vennens brugernavn")} value={handle} onChangeText={setHandle} editable={!busy}
            autoCapitalize="none" autoCorrect={false} maxLength={30} />
          <Action label={t("Send venneanmodning")} disabled={!canRequest || busy} onPress={() => act(async () => {
            await rpc("training_friend_action", { friend_name: normalized, action: "request" });
            await loadView("friends");
            setHandle("");
            setNotice("Anmodningen er registreret.");
          })} />
        </View>
        {!friends.length && <Text style={styles.small}>{t("Du har ingen venner eller anmodninger endnu.")}</Text>}
        {friends.map((friend) => <View key={friend.username} style={styles.cardPad}>
          <Text style={styles.cardTitle}>@{friend.username}</Text>
          {friend.status !== "friend" && <Text style={styles.small}>{t(friend.status === "incoming" ? "Indgående anmodning" : "Afventer svar")}</Text>}
          <View style={styles.inlineActions}>
            {friend.status === "incoming" && <Action label={t("Acceptér")} disabled={busy}
              onPress={() => act(async () => { await rpc("training_friend_action", { friend_name: friend.username, action: "accept" }); await loadView("friends"); })} />}
            <Action label={t(friend.status === "friend" ? "Fjern ven" : "Fjern anmodning")} disabled={busy} variant="secondary"
              onPress={() => act(async () => { await rpc("training_friend_action", { friend_name: friend.username, action: "remove" }); await loadView("friends"); })} />
          </View>
        </View>)}
        {!confirmOff ? <Action label={t("Slå fællesskab fra")} onPress={() => setConfirmOff(true)} disabled={busy} variant="secondary" />
          : <View style={styles.cardPad}>
            <Text style={styles.body}>{t("Dine delinger og venskaber fjernes. Din træningslog bevares.")}</Text>
            <View style={styles.inlineActions}>
              <Action label={t("Bekræft")} variant="danger" onPress={() => changeStatus(false)} disabled={busy} />
              <Action label={t("Annullér")} variant="secondary" onPress={() => setConfirmOff(false)} disabled={busy} />
            </View>
          </View>}
      </Section>}
      {view === "gyms" && <Section title={t("Centerrekorder · København")}>
        <GymPicker selected={gym} onSelect={setGym} ui={ui} busy={busy} />
        {!!gym && <View style={styles.cardPad}>
          <View style={styles.chips}>{Object.entries(exercises).map(([id, label]) =>
            <Chip key={id} label={t(label)} selected={exercise === id} onPress={() => setExercise(id)} />)}</View>
          <View style={styles.chips}>{[7, 30, 90, 0].map((days) =>
            <Chip key={days} label={t(periods[days])} selected={period === days} onPress={() => setPeriod(days)} />)}</View>
          <Text style={styles.small}>{t("Tungeste selvrapporterede sæt pr. deltager. Kun pas, der er tilmeldt ranglisten, tæller.")}</Text>
          {records == null ? <Text style={styles.small}>{t("Henter rekorder …")}</Text> : records.length === 0
            ? <Text style={styles.body}>{t("Ingen delte rekorder i denne periode endnu.")}</Text>
            : records.map((entry, index) => <View key={entry.username} style={styles.setTableRow}>
              <Text style={styles.setTableIndex}>{index + 1}</Text>
              <View style={styles.flex}>
                <Text style={styles.label}>@{entry.username}</Text>
                <Text style={styles.small}>{formatDay(entry.workout_day, locale)}</Text>
              </View>
              <Text style={styles.label}>{new Intl.NumberFormat(locale).format(entry.weight)} kg × {entry.reps}</Text>
            </View>)}
        </View>}
        <Text style={styles.small} accessibilityRole="link"
          onPress={() => Linking.openURL("https://www.openstreetmap.org/copyright").catch(() => {})}>
          © OpenStreetMap · ODbL
        </Text>
      </Section>}
      {view === "share" && <Section title={t("Del et afsluttet pas")}>
        {shares == null ? <Text style={styles.small}>{t("Henter fællesskab …")}</Text> : selectedWorkout ? <ShareForm key={selectedWorkout.id} workout={selectedWorkout} current={shareMap.get(selectedWorkout.id)}
          onCancel={() => setWorkoutId(null)} busy={busy} synced={synced} ui={ui}
          onSave={(selected_gym, share_with_friends, include_gym_records) => act(async () => {
            await rpc("training_share_workout", { workout: selectedWorkout.id, selected_gym, share_with_friends, include_gym_records });
            await loadView("share");
            setWorkoutId(null);
            setNotice(share_with_friends || include_gym_records ? "Delingen er opdateret." : "Delingen er fjernet.");
          })} /> : <>
          {!workouts.length && <Text style={styles.small}>{t("Afslut et træningspas for at dele det.")}</Text>}
          {workouts.slice(0, limit).map((workout) => <View key={workout.id} style={styles.cardPad}>
            <Text style={styles.cardTitle}>{workout.name}</Text>
            <Text style={styles.small}>{formatDay(workout.completedAt, locale)} · {t(shareMap.has(workout.id) ? "Deles" : "Privat")}</Text>
            <Action label={t(shareMap.has(workout.id) ? "Redigér deling" : "Del dette pas")} variant="secondary" onPress={() => setWorkoutId(workout.id)} />
          </View>)}
          {workouts.length > limit && <Action label={t("Vis flere")} variant="secondary" onPress={() => setLimit(limit + 15)} />}
        </>}
      </Section>}
    </>}
  </>;
}
