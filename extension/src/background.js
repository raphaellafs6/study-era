import {
  FIREBASE_CONFIG,
  FIRESTORE_COLLECTION,
  PRIMARY_INBOX_DOC,
  FALLBACK_INBOX_DOC,
  DEFAULT_SETTINGS
} from "./config.js";

const MAX_HISTORY = 30;
let badgeResetTimer = null;

/* ==================== FIRESTORE REST ENCODING ==================== */
function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return { integerValue: "0" };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((v) => toFirestoreValue(v)) } };
  }
  if (typeof val === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function sanitizeEventId(platform, sourceId) {
  const safeSrc = String(sourceId || "q").replace(/[^a-zA-Z0-9]/g, "").slice(0, 28) || "q";
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${platform}_${safeSrc}_${stamp}_${rand}`;
}

async function patchFirestoreEvent(docName, mapField, updatedField, eventObj) {
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/${FIRESTORE_COLLECTION}/${docName}`;
  const params = new URLSearchParams();
  params.append("updateMask.fieldPaths", `${mapField}.${eventObj.id}`);
  params.append("updateMask.fieldPaths", updatedField);
  params.append("key", FIREBASE_CONFIG.apiKey);

  const body = {
    fields: {
      [updatedField]: toFirestoreValue(Date.now()),
      [mapField]: {
        mapValue: {
          fields: {
            [eventObj.id]: toFirestoreValue(eventObj)
          }
        }
      }
    }
  };

  const res = await fetch(`${baseUrl}?${params.toString()}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    const err = new Error(`HTTP ${res.status}: ${errText.slice(0, 180)}`);
    err.status = res.status;
    throw err;
  }
  return true;
}

async function sendEventToFirestore(eventObj) {
  try {
    await patchFirestoreEvent(PRIMARY_INBOX_DOC, "items", "updatedAt", eventObj);
    return { ok: true, doc: PRIMARY_INBOX_DOC };
  } catch (err) {
    // Se as regras do Firestore só liberarem rapha_inbox, faz fallback automático sem tocar em entries/attention/weak
    if (err && err.status === 403) {
      await patchFirestoreEvent(FALLBACK_INBOX_DOC, "extQuestions", "extQuestionsUpdatedAt", eventObj);
      return { ok: true, doc: FALLBACK_INBOX_DOC };
    }
    throw err;
  }
}

/* ==================== STORAGE & BADGE ==================== */
async function getStore() {
  const res = await chrome.storage.local.get([
    "settings",
    "history",
    "pendingQueue",
    "lastFullCapture"
  ]);
  return {
    settings: Object.assign({}, DEFAULT_SETTINGS, res.settings || {}),
    history: Array.isArray(res.history) ? res.history : [],
    pendingQueue: Array.isArray(res.pendingQueue) ? res.pendingQueue : [],
    lastFullCapture: res.lastFullCapture || null
  };
}

async function refreshBaseBadge(enabledOverride) {
  let enabled = enabledOverride;
  if (typeof enabled !== "boolean") {
    const { settings } = await getStore();
    enabled = Boolean(settings.enabled);
  }
  if (enabled) {
    await chrome.action.setBadgeText({ text: "ON" });
    await chrome.action.setBadgeBackgroundColor({ color: "#6554CF" });
  } else {
    await chrome.action.setBadgeText({ text: "" });
  }
}

async function flashBadge(text, color) {
  if (badgeResetTimer) clearTimeout(badgeResetTimer);
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color });
  badgeResetTimer = setTimeout(() => {
    refreshBaseBadge();
  }, 2600);
}

/* ==================== EVENT BUILDING & SYNC ==================== */
function buildCloudPayload(fullEvent, includeFull) {
  const base = {
    id: fullEvent.id,
    platform: fullEvent.platform,
    sourceId: fullEvent.sourceId,
    url: String(fullEvent.url || "").slice(0, 350),
    date: fullEvent.date,
    ts: fullEvent.ts,
    correct: Boolean(fullEvent.correct),
    doubt: Boolean(fullEvent.doubt),
    savedOnly: Boolean(fullEvent.savedOnly),
    rawSubj: String(fullEvent.rawSubj || "").slice(0, 120),
    rawTopic: String(fullEvent.rawTopic || "").slice(0, 160),
    rawHeader: String(fullEvent.rawHeader || "").slice(0, 260),
    banca: String(fullEvent.banca || "").slice(0, 60),
    ano: Number(fullEvent.ano) || 0,
    orgao: String(fullEvent.orgao || "").slice(0, 120),
    exam: fullEvent.exam || "SETEC",
    subjOverride: fullEvent.subjOverride || "",
    cargoOverride: fullEvent.cargoOverride || "",
    hasFull: Boolean(includeFull)
  };

  if (includeFull) {
    base.q = String(fullEvent.q || "").slice(0, 8000);
    if (fullEvent.assocText) {
      base.assocText = String(fullEvent.assocText).slice(0, 15000);
    }
    base.opts = Array.isArray(fullEvent.opts)
      ? fullEvent.opts.slice(0, 6).map((o) => String(o || "").slice(0, 1500))
      : [];
    base.ans = Number.isInteger(fullEvent.ans) ? fullEvent.ans : -1;
    base.gab = String(fullEvent.gab || "").slice(0, 12);
    base.marked = String(fullEvent.marked || "").slice(0, 12);
    base.markedIdx = Number.isInteger(fullEvent.markedIdx) ? fullEvent.markedIdx : -1;
    base.exp = String(fullEvent.exp || "").slice(0, 400);
  }
  return base;
}

async function flushPendingQueue() {
  const store = await getStore();
  if (!store.pendingQueue.length) return { sent: 0, remaining: 0 };

  const remaining = [];
  let sent = 0;
  for (const item of store.pendingQueue) {
    try {
      await sendEventToFirestore(item);
      sent++;
      const histItem = store.history.find((h) => h.id === item.id);
      if (histItem) histItem.synced = true;
    } catch (_) {
      remaining.push(item);
    }
  }

  await chrome.storage.local.set({
    pendingQueue: remaining,
    history: store.history
  });
  return { sent, remaining: remaining.length };
}

async function handleQuestionAnswered(raw) {
  const store = await getStore();
  const { settings } = store;

  const id = sanitizeEventId(raw.platform || "ext", raw.sourceId);
  const fullEvent = Object.assign({}, raw, {
    id,
    exam: settings.exam || "SETEC",
    subjOverride: settings.subjOverride || "",
    cargoOverride: settings.cargoOverride || ""
  });

  const includeFull = Boolean(fullEvent.savedOnly) || !fullEvent.correct || fullEvent.doubt || Boolean(settings.captureAllText);
  const payload = buildCloudPayload(fullEvent, includeFull);

  let synced = false;
  let syncError = "";
  try {
    await sendEventToFirestore(payload);
    synced = true;
  } catch (err) {
    syncError = err ? err.message : "Erro de rede";
    store.pendingQueue.push(payload);
  }

  const historyEntry = {
    id,
    platform: fullEvent.platform,
    sourceId: fullEvent.sourceId,
    date: fullEvent.date,
    ts: fullEvent.ts,
    correct: fullEvent.correct,
    doubt: fullEvent.doubt,
    savedOnly: Boolean(fullEvent.savedOnly),
    rawSubj: fullEvent.subjOverride || fullEvent.rawSubj || "Sem matéria",
    rawTopic: fullEvent.rawTopic || "",
    banca: fullEvent.banca || "",
    gab: fullEvent.gab || "",
    marked: fullEvent.marked || "",
    hasFull: includeFull,
    synced,
    syncError
  };

  const nextHistory = [historyEntry, ...store.history].slice(0, MAX_HISTORY);

  await chrome.storage.local.set({
    history: nextHistory,
    pendingQueue: store.pendingQueue,
    lastFullCapture: fullEvent
  });

  if (!synced) {
    await flashBadge("...", "#D97706");
  } else if (fullEvent.savedOnly) {
    await flashBadge("+", "#6554CF");
  } else if (fullEvent.correct && !fullEvent.doubt) {
    await flashBadge("✓", "#16A34A");
  } else {
    await flashBadge("!", "#DC2626");
  }

  if (synced && store.pendingQueue.length) {
    flushPendingQueue().catch(() => {});
  }

  return { ok: true, synced, entry: historyEntry };
}

async function handleMarkLastAsDoubt() {
  const store = await getStore();
  const last = store.lastFullCapture;
  if (!last || !last.id) {
    return { ok: false, error: "Nenhuma questão recente para marcar." };
  }

  last.doubt = true;
  const payload = buildCloudPayload(last, true);

  let synced = false;
  try {
    await sendEventToFirestore(payload);
    synced = true;
  } catch (_) {
    const idx = store.pendingQueue.findIndex((p) => p.id === payload.id);
    if (idx >= 0) store.pendingQueue[idx] = payload;
    else store.pendingQueue.push(payload);
  }

  const histItem = store.history.find((h) => h.id === last.id);
  if (histItem) {
    histItem.doubt = true;
    histItem.hasFull = true;
    histItem.synced = synced;
  }

  await chrome.storage.local.set({
    lastFullCapture: last,
    history: store.history,
    pendingQueue: store.pendingQueue
  });

  await flashBadge("!", "#D97706");
  return { ok: true, synced };
}

/* ==================== LIFECYCLE & MESSAGES ==================== */
chrome.runtime.onInstalled.addListener(async () => {
  const { settings } = await getStore();
  await chrome.storage.local.set({ settings });
  await refreshBaseBadge(settings.enabled);
});

chrome.runtime.onStartup.addListener(async () => {
  await refreshBaseBadge();
  flushPendingQueue().catch(() => {});
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.settings && changes.settings.newValue) {
    refreshBaseBadge(Boolean(changes.settings.newValue.enabled));
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "QUESTION_ANSWERED" && msg.data) {
    handleQuestionAnswered(msg.data)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "MARK_LAST_DOUBT") {
    handleMarkLastAsDoubt()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "FLUSH_QUEUE") {
    flushPendingQueue()
      .then((res) => sendResponse({ ok: true, ...res }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "CLEAR_HISTORY") {
    chrome.storage.local
      .set({ history: [], lastFullCapture: null })
      .then(() => sendResponse({ ok: true }));
    return true;
  }
});
