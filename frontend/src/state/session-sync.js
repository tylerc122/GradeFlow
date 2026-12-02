/**
 * Tells every open GradeFlow tab when someone logs in, logs out, or deletes their account,
 * so a tab left open from the last person can't keep their draft or save it into the next
 * account. BroadcastChannel where there is one, the storage event everywhere else.
 */
const CHANNEL = "gf-auth";
const STORAGE_KEY = "gf-auth-event";

let channel = null;
try {
  channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL) : null;
} catch {
  channel = null;
}

/** @param {{ type: "login" | "logout", userId?: number | null }} event */
export function broadcastAuth(event) {
  const msg = { ...event, at: Date.now(), nonce: Math.random().toString(36).slice(2) };
  if (channel) {
    channel.postMessage(msg);
    return;
  }
  try {
    // setting then removing fires a storage event in the other tabs and leaves nothing behind
    localStorage.setItem(STORAGE_KEY, JSON.stringify(msg));
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage blocked; the focus check still catches it */
  }
}

/** Calls back with each event another tab broadcasts. Returns an unsubscribe. */
export function onAuthEvent(cb) {
  const onMessage = (e) => e.data && cb(e.data);
  const onStorage = (e) => {
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    try {
      cb(JSON.parse(e.newValue));
    } catch {
      /* not ours */
    }
  };
  channel?.addEventListener("message", onMessage);
  window.addEventListener("storage", onStorage);
  return () => {
    channel?.removeEventListener("message", onMessage);
    window.removeEventListener("storage", onStorage);
  };
}
