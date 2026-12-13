import { createClient } from "@supabase/supabase-js";

export function createBrowserAuth(url, key, browser = globalThis, makeClient = createClient) {
  const project = new URL(url).hostname.split(".")[0];
  const rememberedKey = `sb-${project}-auth-token`;
  let tabStorage;
  let tabId;
  try {
    tabStorage = browser.sessionStorage;
    const key = `training-log-${project}-tab`;
    tabId = tabStorage.getItem(key) ?? browser.crypto.randomUUID();
    tabStorage.setItem(key, tabId);
  } catch { tabStorage = null; }
  const tabKey = `${rememberedKey}-tab-${tabId ?? "memory"}`;

  function hasSession(storage, storageKey) {
    try { return Boolean(browser[storage]?.getItem(storageKey)); }
    catch { return false; }
  }

  const startRemembered = !hasSession("sessionStorage", tabKey) && hasSession("localStorage", rememberedKey);
  let remembered;
  let temporary;
  function forSignIn(keepSignedIn, detectSessionInUrl = false) {
    if (keepSignedIn) {
      remembered ??= makeClient(url, key, { auth: { storageKey: rememberedKey, detectSessionInUrl } });
      return remembered;
    }
    temporary ??= makeClient(url, key, { auth: {
      storageKey: tabKey, storage: tabStorage ?? undefined, persistSession: Boolean(tabStorage), detectSessionInUrl,
    } });
    return temporary;
  }

  return { initial: forSignIn(startRemembered, true), forSignIn };
}
