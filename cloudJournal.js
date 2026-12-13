const collections = new Set(["workouts", "sets", "templates", "feedback"]);
const missing = Symbol("missing");

function conflict() {
  return Object.assign(new Error("Den samme del af loggen er ændret på to enheder."), { code: "cloud-journal-changed" });
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function equal(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => equal(item, right[index]));
  }
  if (!isObject(left) || !isObject(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && equal(left[key], right[key]));
}

function entries(value) {
  return new Map((value === missing ? [] : value).map((item) => [item.id, item]));
}

function merge(base, local, remote, field, choice) {
  if (equal(local, remote) || equal(remote, base)) return local;
  if (equal(local, base)) return remote;
  if (collections.has(field) && [base, local, remote].every((value) =>
    value === missing || (Array.isArray(value) && value.every((item) => typeof item?.id === "string")))) {
    const [before, ours, theirs] = [base, local, remote].map(entries);
    // Keep normal insertion order: new workouts go first; new sets go last.
    const addOrder = field === "sets" ? [...before.keys(), ...theirs.keys(), ...ours.keys()]
      : [...ours.keys(), ...theirs.keys()];
    const items = [...new Set(addOrder)].flatMap((id) => {
      const result = merge(before.get(id) ?? missing, ours.get(id) ?? missing, theirs.get(id) ?? missing, id, choice);
      return result === missing ? [] : [result];
    });
    return field === "workouts" ? items.sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? "")) : items;
  }
  if (field === "endsAt" && Number.isFinite(local) && Number.isFinite(remote)) return Math.max(local, remote);
  const differentActiveWorkouts = field === "active" && local?.id !== remote?.id;
  if (!differentActiveWorkouts && isObject(local) && isObject(remote) &&
      (base === missing || (isObject(base) && (!Object.hasOwn(base, "id") || (local.id === base.id && remote.id === base.id))))) {
    const value = (object, key) => object !== missing && Object.hasOwn(object, key) ? object[key] : missing;
    const keys = new Set([...Object.keys(local), ...Object.keys(remote)]);
    return Object.fromEntries([...keys].flatMap((key) => {
      const result = merge(value(base, key), value(local, key), value(remote, key), key, choice);
      return result === missing ? [] : [[key, result]];
    }));
  }
  if (choice) return choice === "local" ? local : remote;
  throw conflict();
}

export function mergeJournals(base, local, remote, choice) {
  const result = merge(base, local, remote, "", choice);
  // A set added on one device while another finishes that workout needs a
  // deliberate choice. Otherwise an active copy and a completed copy can coexist.
  if (result.active?.id && result.workouts.some(({ id }) => id === result.active.id)) {
    if (!choice) throw conflict();
    if (choice === "local" ? local.active?.id === result.active.id : remote.active?.id === result.active.id) {
      return { ...result, workouts: result.workouts.filter(({ id }) => id !== result.active.id) };
    }
    return { ...result, active: null };
  }
  return result;
}

export function validateJournal(journal) {
  if (!Array.isArray(journal?.workouts) || journal.workouts.some((workout) => !Array.isArray(workout?.sets)) ||
      (journal.active !== null && !Array.isArray(journal.active?.sets))) {
    throw new Error("Ugyldig træningslog.");
  }
  return journal;
}

export function createCloudJournal(client, user, initialData, browser = globalThis) {
  const key = "training-log-journal-v1:" + user.id;
  const table = () => client.from("training_journals");
  let queue = Promise.resolve();
  let memory;
  let syncing;
  let state = "confirmed";
  const listeners = new Set();

  function announce(next) {
    if (state === next) return;
    state = next;
    listeners.forEach((listener) => listener(next));
  }

  function run(operation) {
    const pending = queue.then(() => browser.navigator?.locks
      ? browser.navigator.locks.request(key, operation) : operation());
    queue = pending.catch(() => {});
    return pending;
  }

  function cached() {
    try {
      const raw = browser.localStorage.getItem(key);
      if (raw === null) return memory;
      const record = JSON.parse(raw);
      validateJournal(record.base);
      validateJournal(record.current);
      return record;
    } catch { return memory; }
  }

  function persist(record) {
    browser.localStorage.setItem(key, JSON.stringify(record));
    memory = record;
  }

  function confirmed(record) {
    try { persist(record); }
    catch {
      memory = record;
      try { browser.localStorage.removeItem(key); }
      catch {}
    }
    announce("confirmed");
    return record.current;
  }

  function publishSynced(record, uploaded) {
    return run(() => {
      const newer = cached();
      if (newer && Number(newer.revision) > Number(uploaded.revision)) return newer.current;
      if (!newer || !record || equal(record.current, newer.current)) return confirmed(uploaded);
      const current = mergeJournals(record.current, newer.current, uploaded.current);
      if (equal(current, uploaded.current)) return confirmed(uploaded);
      persist({ ...uploaded, current });
      announce("pending");
      return current;
    });
  }

  async function remote() {
    const { data, error } = await table().select("journal,revision").eq("user_id", user.id)
      .abortSignal(AbortSignal.timeout(6000)).maybeSingle();
    if (error) throw error;
    return { base: validateJournal(data ? data.journal : initialData()), revision: data?.revision ?? null };
  }

  async function upload(record, journal) {
    const request = record.revision === null
      ? table().insert({ user_id: user.id, journal })
      : table().update({ journal }).eq("user_id", user.id).eq("revision", record.revision);
    const { data, error } = await request.select("revision").abortSignal(AbortSignal.timeout(6000)).maybeSingle();
    if (error?.code === "23505" || (!error && !data)) throw conflict();
    if (error) throw error;
    return { base: journal, current: journal, revision: data.revision };
  }

  async function synchronize(choice) {
    const record = cached();
    if (browser.navigator?.onLine === false) {
      if (!record) throw new Error("Åbn kontoen med internet, før du bruger den offline.");
      announce(equal(record.base, record.current) ? "offline" : "pending");
      return record.current;
    }
    if (record && !equal(record.base, record.current)) announce("syncing");
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const latest = await remote();
        const journal = record ? mergeJournals(record.base, record.current, latest.base, choice) : latest.base;
        if (equal(journal, latest.base)) return await publishSynced(record, { ...latest, current: latest.base });
        try { return await publishSynced(record, await upload(latest, journal)); }
        catch (error) {
          if (error.code !== "cloud-journal-changed" || attempt > 0) throw error;
        }
      }
    } catch (error) {
      if (!record) throw error;
      const latest = cached() ?? record;
      announce(error.code === "cloud-journal-changed" ? "conflict"
        : equal(latest.base, latest.current) ? "offline" : "pending");
      return latest.current;
    }
  }

  function sync(choice) {
    if (syncing) return syncing;
    syncing = synchronize(choice).finally(() => { syncing = undefined; });
    return syncing;
  }

  return {
    name: user.email ?? "Min konto",
    load: () => sync(),
    sync,
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    save(journal, previous) {
      return run(async () => {
        journal = validateJournal(JSON.parse(JSON.stringify(journal)));
        const record = cached() ?? await remote();
        const current = previous && record.current ? mergeJournals(previous, journal, record.current) : journal;
        if (equal(current, record.current)) return current;
        try {
          persist({ ...record, current });
        } catch {
          // Private mode or full storage can still save when the server is reachable.
          const latest = await remote();
          const next = mergeJournals(record.base, current, latest.base);
          return confirmed(equal(next, latest.base) ? { ...latest, current: latest.base } : await upload(latest, next));
        }
        if (state !== "conflict") announce(browser.navigator?.onLine === false ? "pending" : "syncing");
        return current;
      });
    },
    clearSyncedCache() {
      return run(() => {
        const record = cached();
        if (record && equal(record.base, record.current)) {
          try { browser.localStorage.removeItem(key); }
          catch {}
          memory = undefined;
        }
      });
    },
  };
}
