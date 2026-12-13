const prefix = "min-traeningslog-profil-v1:";
const iterations = 600_000;

function encode(bytes) {
  return btoa(Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join(""));
}

function decode(text) {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}

async function profileKey(password, salt) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

async function encrypt(key, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(data)),
  );
  return { iv: encode(iv), ciphertext: encode(ciphertext) };
}

async function decrypt(key, record) {
  const bytes = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decode(record.iv) }, key, decode(record.ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function rememberedSession(operation, value) {
  if (!globalThis.indexedDB && operation !== "put") return null;
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open("traeningslog-login", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("session");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const state = database.transaction("session", operation === "get" ? "readonly" : "readwrite");
      const store = state.objectStore("session");
      const request = operation === "put" ? store.put(value, "current") : store[operation]("current");
      state.oncomplete = () => resolve(request.result);
      state.onabort = () => reject(state.error ?? request.error);
    });
  } finally {
    database.close();
  }
}

export function forgetLocalProfile() {
  return rememberedSession("delete");
}

function openJournal(storage, id, key, profile, stored) {
  const record = JSON.parse(stored);
  return {
    name: profile.name,
    load: async () => profile.journal,
    remember: () => rememberedSession("put", { id, key }),
    save: (journal) => navigator.locks.request(prefix, async () => {
      if (await storage.getItem(id) !== stored) {
        const error = new Error("Profilen er ændret i en anden fane. Log ind igen, før du gemmer.");
        error.code = "profile-changed";
        throw error;
      }
      const next = JSON.stringify({
        salt: record.salt, importedLegacy: record.importedLegacy,
        ...await encrypt(key, { name: profile.name, journal }),
      });
      await storage.setItem(id, next);
      stored = next;
      profile.journal = journal;
    }),
  };
}

export async function restoreLocalProfile(storage) {
  const session = await rememberedSession("get");
  if (!session?.id?.startsWith(prefix) || !session.key) return null;
  const stored = await storage.getItem(session.id);
  if (stored !== null) {
    try {
      const profile = await decrypt(session.key, JSON.parse(stored));
      return openJournal(storage, session.id, session.key, profile, stored);
    } catch {
      // Fall back to the login form if the local profile can no longer be unlocked.
    }
  }
  await forgetLocalProfile();
  return null;
}

export async function unlockLocalProfile({ storage, create, username, password, legacyKeys, loadLegacy, initialData }) {
  const name = username.trim().normalize("NFKC");
  if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(name)) {
    throw new Error("Brugernavnet skal have 3–40 tegn. Brug bogstaver, tal, punktum, bindestreg eller understregning.");
  }
  if (create && [...password].length < 8) throw new Error("Adgangskoden skal have mindst 8 tegn.");
  if (!globalThis.crypto?.subtle || !globalThis.navigator?.locks) {
    throw new Error("Brug en opdateret browser på localhost eller via HTTPS for at åbne din profil.");
  }
  const id = prefix + name.toLowerCase();
  return navigator.locks.request(prefix, async () => {
    let stored = await storage.getItem(id);
    if (create && stored !== null) throw new Error("Brugernavnet er allerede i brug i denne browser.");
    if (!create && stored === null) throw new Error("Brugernavn eller adgangskode er forkert.");
    const record = create ? null : JSON.parse(stored);
    const salt = create ? crypto.getRandomValues(new Uint8Array(16)) : decode(record.salt);
    const key = await profileKey(password, salt);
    let profile;
    if (create) {
      const keys = await storage.getAllKeys();
      const isFirst = !keys.some((item) => item.startsWith(prefix));
      profile = { name, journal: isFirst ? await loadLegacy() : initialData() };
      stored = JSON.stringify({ salt: encode(salt), importedLegacy: isFirst, ...await encrypt(key, profile) });
      await storage.setItem(id, stored);
      if (isFirst) await storage.multiRemove(legacyKeys);
    } else {
      try {
        profile = await decrypt(key, record);
      } catch {
        throw new Error("Brugernavn eller adgangskode er forkert.");
      }
      if (record.importedLegacy) await storage.multiRemove(legacyKeys);
    }

    return openJournal(storage, id, key, profile, stored);
  });
}
