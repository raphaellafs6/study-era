import {
  FIREBASE_CONFIG,
  FIRESTORE_COLLECTION,
  PRIMARY_INBOX_DOC,
  FALLBACK_INBOX_DOC,
  MAIN_STATE_DOC,
  DEFAULT_SETTINGS
} from "./config.js";
import { fazerPrint } from "./print.js";

const MAX_HISTORY = 50;
const SYNC_COOLDOWN_MS = 2 * 60 * 1000;
const JUST_ANSWERED_WINDOW_MS = 20 * 1000;

let badgeResetTimer = null;
let flashActiveUntil = 0;
let popoutWindowId = null;

/* ==================== HELPERS ==================== */
function getTodayLocalISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function normText(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function simpleHash(str) {
  let h = 2166136261;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function computeStemHash(stemText) {
  const cleaned = normText(stemText)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  if (cleaned.length < 25) return "";
  return "s_" + simpleHash(cleaned);
}

/* ==================== FIRESTORE REST ENCODING / DECODING ==================== */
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

function fromFirestoreValue(val) {
  if (!val || typeof val !== "object") return null;
  if ("nullValue" in val) return null;
  if ("booleanValue" in val) return Boolean(val.booleanValue);
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("stringValue" in val) return String(val.stringValue);
  if ("arrayValue" in val) {
    const arr = val.arrayValue && Array.isArray(val.arrayValue.values) ? val.arrayValue.values : [];
    return arr.map((v) => fromFirestoreValue(v));
  }
  if ("mapValue" in val) {
    const out = {};
    const fields = (val.mapValue && val.mapValue.fields) || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

/* ==================== LOGIN (mesma conta do StudyEra) ====================
   Entra com e-mail e senha uma vez; a extensão guarda só o token de renovação (nunca a senha). */
const FIRESTORE_DOCS_URL = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents`;
async function getAuthRecord() {
  const r = await chrome.storage.local.get("auth");
  return r.auth && r.auth.refreshToken ? r.auth : null;
}
async function authSignIn(email, password) {
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_CONFIG.apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = (j && j.error && j.error.message) || `HTTP ${res.status}`;
    const msg = /INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND/.test(code) ? "E-mail ou senha incorretos."
      : /TOO_MANY_ATTEMPTS/.test(code) ? "Muitas tentativas. Espere alguns minutos." : `Não deu certo (${code}).`;
    throw new Error(msg);
  }
  const rec = { email: j.email, uid: j.localId, idToken: j.idToken, refreshToken: j.refreshToken, expiresAt: Date.now() + (Number(j.expiresIn) || 3600) * 1000 };
  await chrome.storage.local.set({ auth: rec });
  return rec;
}
async function authSignOut() { await chrome.storage.local.remove("auth"); }
async function getIdToken() {
  const rec = await getAuthRecord();
  if (!rec) return null;
  if (rec.idToken && Date.now() < (Number(rec.expiresAt) || 0) - 60000) return rec.idToken;
  const res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${FIREBASE_CONFIG.apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(rec.refreshToken)}`
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.id_token) {
    if (res.status === 400) await authSignOut(); // token revogado/expirado: precisa entrar de novo
    return null;
  }
  const upd = Object.assign({}, rec, { idToken: j.id_token, refreshToken: j.refresh_token || rec.refreshToken, expiresAt: Date.now() + (Number(j.expires_in) || 3600) * 1000 });
  await chrome.storage.local.set({ auth: upd });
  return upd.idToken;
}
async function authHeaders(extra) {
  const t = await getIdToken();
  return Object.assign({}, extra || {}, t ? { Authorization: `Bearer ${t}` } : {});
}

/* Caixa de questões em 32 gavetas (rapha_questions_inbox/b/00..31) para nunca passar de 1 MB por documento */
const INBOX_BUCKETS = 32;
function inboxBucketPath(eventId) {
  let h = 2166136261;
  const s = String(eventId || "");
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `${PRIMARY_INBOX_DOC}/b/${String((h >>> 0) % INBOX_BUCKETS).padStart(2, "0")}`;
}
async function listCollectionDocs(colPath, maskField) {
  const out = [];
  let pageToken = "";
  for (let guard = 0; guard < 10; guard++) {
    const params = new URLSearchParams();
    params.append("pageSize", "100");
    if (maskField) params.append("mask.fieldPaths", maskField);
    if (pageToken) params.append("pageToken", pageToken);
    params.append("key", FIREBASE_CONFIG.apiKey);
    const res = await fetch(`${FIRESTORE_DOCS_URL}/${FIRESTORE_COLLECTION}/${colPath}?${params.toString()}`, { method: "GET", headers: await authHeaders() });
    if (res.status === 404 || res.status === 403 || res.status === 401) return out;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    (j.documents || []).forEach((d) => out.push(d));
    if (!j.nextPageToken) break;
    pageToken = j.nextPageToken;
  }
  return out;
}
async function fetchInboxBucketsMap() {
  const docs = await listCollectionDocs(`${PRIMARY_INBOX_DOC}/b`, "items");
  const out = {};
  for (const d of docs) {
    const f = d.fields && d.fields.items ? fromFirestoreValue(d.fields.items) : null;
    if (f && typeof f === "object") Object.assign(out, f);
  }
  return out;
}

function sanitizeEventId(platform, sourceId) {
  const safeSrc = String(sourceId || "q").replace(/[^a-zA-Z0-9]/g, "").slice(0, 28) || "q";
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${platform}_${safeSrc}_${stamp}_${rand}`;
}

async function patchFirestoreEvent(docName, mapField, updatedField, eventObj) {
  const baseUrl = `${FIRESTORE_DOCS_URL}/${FIRESTORE_COLLECTION}/${docName}`;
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
    headers: await authHeaders({ "Content-Type": "application/json" }),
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
  const path = inboxBucketPath(eventObj.id);
  try {
    await patchFirestoreEvent(path, "items", "updatedAt", eventObj);
    return { ok: true, doc: path };
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) {
      const e2 = new Error(await getAuthRecord() ? "Sem permissão na nuvem (confira o login)." : "Entre na sua conta na extensão para enviar.");
      e2.status = err.status;
      throw e2;
    }
    throw err;
  }
}

async function fetchFirestoreDocMap(docName, mapField) {
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/${FIRESTORE_COLLECTION}/${docName}`;
  const params = new URLSearchParams();
  params.append("mask.fieldPaths", mapField);
  params.append("key", FIREBASE_CONFIG.apiKey);

  const res = await fetch(`${baseUrl}?${params.toString()}`, { method: "GET", headers: await authHeaders() });
  if (res.status === 404 || res.status === 403 || res.status === 401) {
    return {};
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 140)}`);
  }
  const json = await res.json();
  const field = json && json.fields && json.fields[mapField];
  const decoded = field ? fromFirestoreValue(field) : null;
  return decoded && typeof decoded === "object" ? decoded : {};
}

/* ==================== SOLVED INDEX & DAILY STATS ==================== */
function makePlatformKey(platform, sourceId) {
  if (!platform || !sourceId) return "";
  return `${String(platform).toLowerCase()}:${String(sourceId).trim()}`;
}

function makeStemKey(stemHash) {
  if (!stemHash) return "";
  return `stem:${String(stemHash).trim()}`;
}

function mergeIntoIndexEntry(prev, item) {
  const ts = Number(item.ts) || 0;
  const date = String(item.date || "");
  const correct = Boolean(item.correct);
  const doubt = Boolean(item.doubt);
  const isNewer = !prev || ts >= (Number(prev.lastTs) || 0);

  if (!prev) {
    return {
      count: 1,
      lastDate: date,
      lastTs: ts,
      lastCorrect: correct,
      lastDoubt: doubt,
      platform: item.platform || "",
      sourceId: String(item.sourceId || ""),
      rawSubj: String(item.subjOverride || item.rawSubj || ""),
      rawTopic: String(item.rawTopic || "")
    };
  }

  return {
    count: (Number(prev.count) || 1) + 1,
    lastDate: isNewer ? date || prev.lastDate : prev.lastDate,
    lastTs: isNewer ? ts : prev.lastTs,
    lastCorrect: isNewer ? correct : prev.lastCorrect,
    lastDoubt: isNewer ? doubt : prev.lastDoubt,
    platform: isNewer ? item.platform || prev.platform : prev.platform,
    sourceId: isNewer ? String(item.sourceId || prev.sourceId) : prev.sourceId,
    rawSubj: isNewer ? String(item.subjOverride || item.rawSubj || prev.rawSubj) : prev.rawSubj,
    rawTopic: isNewer ? String(item.rawTopic || prev.rawTopic) : prev.rawTopic
  };
}

function buildIndexAndDailyStats(allItemsObj, existingIndex) {
  const index = {};
  const today = getTodayLocalISO();
  const daily = { date: today, total: 0, ok: 0, err: 0 };
  const uniqueQuestions = new Set();

  const items = Object.values(allItemsObj || {}).filter(
    (it) => it && typeof it === "object" && !it.savedOnly
  );
  items.sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0));

  for (const item of items) {
    const pKey = makePlatformKey(item.platform, item.sourceId);
    const stemHash = item.stemHash || (item.q ? computeStemHash(item.q) : "");
    const sKey = makeStemKey(stemHash);

    if (pKey) {
      index[pKey] = mergeIntoIndexEntry(index[pKey], item);
      uniqueQuestions.add(pKey);
    }
    if (sKey) {
      index[sKey] = mergeIntoIndexEntry(index[sKey], item);
      if (!pKey) uniqueQuestions.add(sKey);
    }

    if (item.date === today) {
      daily.total++;
      if (item.correct && !item.doubt) daily.ok++;
      else daily.err++;
    }
  }

  // Preserva entradas locais pendentes que ainda não chegaram na nuvem
  if (existingIndex && typeof existingIndex === "object") {
    for (const [k, v] of Object.entries(existingIndex)) {
      if (!index[k] && v && typeof v === "object") {
        index[k] = v;
        if (!k.startsWith("stem:")) uniqueQuestions.add(k);
      }
    }
  }

  return { index, daily, uniqueCount: uniqueQuestions.size };
}

function lookupSolvedMatch(solvedIndex, view) {
  if (!solvedIndex || !view) return null;
  const pKey = makePlatformKey(view.platform, view.sourceId);
  if (pKey && solvedIndex[pKey]) {
    return Object.assign({ matchedBy: "id" }, solvedIndex[pKey]);
  }
  const sKey = makeStemKey(view.stemHash);
  if (sKey && solvedIndex[sKey]) {
    return Object.assign({ matchedBy: "stem" }, solvedIndex[sKey]);
  }
  return null;
}

/* ==================== STORAGE & BADGE ==================== */
async function getStore() {
  const res = await chrome.storage.local.get([
    "settings",
    "history",
    "pendingQueue",
    "lastFullCapture",
    "solvedIndex",
    "solvedIndexMeta",
    "dailyStats",
    "currentView"
  ]);
  return {
    settings: Object.assign({}, DEFAULT_SETTINGS, res.settings || {}),
    history: Array.isArray(res.history) ? res.history : [],
    pendingQueue: Array.isArray(res.pendingQueue) ? res.pendingQueue : [],
    lastFullCapture: res.lastFullCapture || null,
    solvedIndex: res.solvedIndex && typeof res.solvedIndex === "object" ? res.solvedIndex : {},
    solvedIndexMeta: res.solvedIndexMeta || { count: 0, lastSyncTs: 0, syncError: "" },
    dailyStats: res.dailyStats || { date: getTodayLocalISO(), total: 0, ok: 0, err: 0 },
    currentView: res.currentView || null
  };
}

async function refreshBaseBadge(enabledOverride, currentViewOverride) {
  if (Date.now() < flashActiveUntil) return;
  const store = await getStore();
  const enabled = typeof enabledOverride === "boolean" ? enabledOverride : Boolean(store.settings.enabled);
  const view = currentViewOverride !== undefined ? currentViewOverride : store.currentView;

  if (!enabled) {
    await chrome.action.setBadgeText({ text: "" });
    return;
  }

  if (view && view.match && !view.justAnswered) {
    if (view.match.lastCorrect && !view.match.lastDoubt) {
      await chrome.action.setBadgeText({ text: "JÁ✓" });
      await chrome.action.setBadgeBackgroundColor({ color: "#16A34A" });
      return;
    }
    if (view.match.lastDoubt) {
      await chrome.action.setBadgeText({ text: "JÁ★" });
      await chrome.action.setBadgeBackgroundColor({ color: "#D97706" });
      return;
    }
    await chrome.action.setBadgeText({ text: "JÁ!" });
    await chrome.action.setBadgeBackgroundColor({ color: "#DC2626" });
    return;
  }

  await chrome.action.setBadgeText({ text: "ON" });
  await chrome.action.setBadgeBackgroundColor({ color: "#6554CF" });
}

async function flashBadge(text, color) {
  if (badgeResetTimer) clearTimeout(badgeResetTimer);
  flashActiveUntil = Date.now() + 2500;
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color });
  badgeResetTimer = setTimeout(() => {
    flashActiveUntil = 0;
    refreshBaseBadge();
  }, 2600);
}

/* Concursos abertos (não arquivados) no StudyEra: alimentam a escolha "Concurso" do painel */
async function saveExamList(exams) {
  if (!Array.isArray(exams)) return;
  const list = exams
    .filter((e) => e && e.id && (!e.archived || e.id === "SETEC"))
    .map((e) => ({ id: String(e.id).slice(0, 40), name: String(e.name || e.id).slice(0, 60) }));
  if (list.length) await chrome.storage.local.set({ examList: list });
}
/* Concurso escolhido, se ainda estiver aberto no StudyEra; senão SETEC */
async function resolveCaptureExam(settings) {
  const id = String((settings && settings.exam) || "SETEC");
  if (id === "SETEC") return id;
  const { examList } = await chrome.storage.local.get(["examList"]);
  return !Array.isArray(examList) || examList.some((e) => e.id === id) ? id : "SETEC";
}
async function fetchMainStateQuestionsFallback() {
  if (!MAIN_STATE_DOC) return {};
  try {
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/${FIRESTORE_COLLECTION}/${MAIN_STATE_DOC}`;
    const params = new URLSearchParams();
    params.append("mask.fieldPaths", "payload");
    params.append("key", FIREBASE_CONFIG.apiKey);
    const res = await fetch(`${baseUrl}?${params.toString()}`, { method: "GET", headers: await authHeaders() });
    if (!res.ok) return {};
    const json = await res.json();
    const rawPayload = json && json.fields && json.fields.payload && json.fields.payload.stringValue;
    if (!rawPayload) return {};
    const st = JSON.parse(rawPayload);
    await saveExamList(st.exams);
    // Formato novo: questões ficam nas gavetas rapha_main/shards/q00..q31
    if (!Array.isArray(st.customQuestions)) {
      st.customQuestions = [];
      const shardDocs = await listCollectionDocs(`${MAIN_STATE_DOC}/shards`, "items").catch(() => []);
      for (const d of shardDocs) {
        const name = String(d.name || "").split("/").pop();
        if (!/^q\d\d$/.test(name)) continue;
        try { st.customQuestions.push(...JSON.parse((d.fields && d.fields.items && d.fields.items.stringValue) || "[]")); } catch (_) {}
      }
    }
    const out = {};
    // Recupera questões já importadas pela extensão em customQuestions (id começa com extq_)
    if (Array.isArray(st.customQuestions)) {
      for (const q of st.customQuestions) {
        if (!q || !String(q.id || "").startsWith("extq_")) continue;
        const rawId = String(q.id).slice(5);
        const parts = rawId.split("_");
        const platform = parts[0] === "gran" || parts[0] === "tec" ? parts[0] : "gran";
        const sourceId = parts[1] || "";
        const solvedVal = st.solvedQIds && typeof st.solvedQIds === "object" ? st.solvedQIds[q.id] : "";
        const wasSolvedInSite = solvedVal === "ok" || solvedVal === "err";
        const isErr = solvedVal === "err" || (Array.isArray(st.wrongQIds) && st.wrongQIds.includes(q.id));
        out[rawId] = {
          id: rawId,
          platform,
          sourceId,
          stemHash: q.q ? computeStemHash(q.q) : "",
          url: q.sourceUrl || "",
          date: "",
          ts: 0,
          correct: wasSolvedInSite ? solvedVal === "ok" : !isErr,
          doubt: false,
          savedOnly: wasSolvedInSite ? false : Boolean(q.savedOnly),
          rawSubj: q.subj || "",
          rawTopic: q.topic || "",
          banca: q.banca || "",
          q: q.q || ""
        };
      }
    }
    // Recupera chaves em extImported (extq:<id>) para acertos que não entraram em customQuestions
    if (st.extImported && typeof st.extImported === "object") {
      for (const [k, v] of Object.entries(st.extImported)) {
        if (!k.startsWith("extq:")) continue;
        const rawId = k.slice(5);
        if (out[rawId]) {
          if (v && v.at && !out[rawId].ts) out[rawId].ts = Number(v.at) || 0;
          continue;
        }
        const parts = rawId.split("_");
        const platform = parts[0] === "gran" || parts[0] === "tec" ? parts[0] : "gran";
        const sourceId = parts[1] || "";
        const ts = Number(v && v.at) || 0;
        const date = ts ? getTodayLocalISO(new Date(ts)) : "";
        out[rawId] = {
          id: rawId,
          platform,
          sourceId,
          stemHash: "",
          url: "",
          date,
          ts,
          correct: !(v && v.hasError),
          doubt: false,
          savedOnly: false,
          rawSubj: "StudyEra",
          rawTopic: sourceId ? `Q${sourceId}` : "",
          banca: ""
        };
      }
    }
    return out;
  } catch (_) {
    return {};
  }
}

/* ==================== SYNC SOLVED INDEX ==================== */
async function syncSolvedIndexFromCloud(force = false) {
  const store = await getStore();
  const lastSync = Number(store.solvedIndexMeta && store.solvedIndexMeta.lastSyncTs) || 0;
  if (!force && lastSync && Date.now() - lastSync < SYNC_COOLDOWN_MS && (store.solvedIndexMeta.count || 0) > 0) {
    return {
      ok: true,
      cached: true,
      count: store.solvedIndexMeta.count || 0
    };
  }

  try {
    const [primaryMap, fallbackMap, mainFallbackMap, bucketsMap] = await Promise.all([
      fetchFirestoreDocMap(PRIMARY_INBOX_DOC, "items"),
      fetchFirestoreDocMap(FALLBACK_INBOX_DOC, "extQuestions"),
      fetchMainStateQuestionsFallback(),
      fetchInboxBucketsMap()
    ]);

    const mergedRaw = Object.assign({}, mainFallbackMap, fallbackMap, primaryMap, bucketsMap);
    // Inclui itens ainda na fila pendente local
    for (const p of store.pendingQueue) {
      if (p && p.id) mergedRaw[p.id] = p;
    }

    const { index, daily, uniqueCount } = buildIndexAndDailyStats(mergedRaw, store.solvedIndex);
    const meta = {
      count: uniqueCount,
      lastSyncTs: Date.now(),
      syncError: ""
    };

    // Reconstrói "Últimas capturadas" combinando histórico local + itens sincronizados da nuvem
    const pendingIds = new Set((store.pendingQueue || []).map((p) => p && p.id).filter(Boolean));
    const histMap = new Map();
    for (const h of store.history || []) {
      if (h && h.id) histMap.set(h.id, h);
    }
    for (const item of Object.values(mergedRaw)) {
      if (!item || typeof item !== "object" || !item.id) continue;
      if (histMap.has(item.id)) continue;
      histMap.set(item.id, {
        id: item.id,
        platform: item.platform || "gran",
        sourceId: String(item.sourceId || ""),
        date: String(item.date || ""),
        ts: Number(item.ts) || 0,
        correct: Boolean(item.correct),
        doubt: Boolean(item.doubt),
        savedOnly: Boolean(item.savedOnly),
        rawSubj: String(item.subjOverride || item.rawSubj || "Geral"),
        rawTopic: String(item.rawTopic || ""),
        banca: String(item.banca || ""),
        synced: !pendingIds.has(item.id)
      });
    }
    const mergedHistory = Array.from(histMap.values())
      .sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0))
      .slice(0, MAX_HISTORY);

    // Reavalia a questão atual e o mapa da página se existir
    let updatedView = store.currentView;
    if (updatedView && updatedView.platform) {
      const match = lookupSolvedMatch(index, updatedView);
      const justAnswered = Boolean(
        match && match.lastTs && Date.now() - Number(match.lastTs) < JUST_ANSWERED_WINDOW_MS
      );
      const updatedPageSummary =
        updatedView.pageSummary && Array.isArray(updatedView.pageSummary.items)
          ? buildPageSummary(index, updatedView.pageSummary.items, updatedView.pageSummary.activeNum)
          : updatedView.pageSummary || null;
      updatedView = Object.assign({}, updatedView, { match, justAnswered, pageSummary: updatedPageSummary });
    }

    await chrome.storage.local.set({
      solvedIndex: index,
      solvedIndexMeta: meta,
      dailyStats: daily,
      history: mergedHistory,
      currentView: updatedView
    });

    await refreshBaseBadge(undefined, updatedView);
    return { ok: true, cached: false, count: uniqueCount };
  } catch (err) {
    const meta = Object.assign({}, store.solvedIndexMeta, {
      syncError: err ? err.message : "Erro ao sincronizar índice"
    });
    await chrome.storage.local.set({ solvedIndexMeta: meta });
    return { ok: false, error: meta.syncError };
  }
}

/* ==================== EVENT BUILDING & SYNC ==================== */
function buildCloudPayload(fullEvent, includeFull) {
  const stemHash = fullEvent.stemHash || (fullEvent.q ? computeStemHash(fullEvent.q) : "");
  const base = {
    id: fullEvent.id,
    platform: fullEvent.platform,
    sourceId: fullEvent.sourceId,
    stemHash,
    url: String(fullEvent.url || "").slice(0, 350),
    date: fullEvent.date,
    ts: fullEvent.ts,
    correct: Boolean(fullEvent.correct),
    doubt: Boolean(fullEvent.doubt),
    savedOnly: Boolean(fullEvent.savedOnly),
    recapture: Boolean(fullEvent.recapture),
    countedId: fullEvent.countedId ? String(fullEvent.countedId).slice(0, 80) : "",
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

const RECAPTURE_WINDOW_MS = 12 * 60 * 60 * 1000;
async function handleQuestionAnswered(raw, manual) {
  const store = await getStore();
  const { settings } = store;

  const id = sanitizeEventId(raw.platform || "ext", raw.sourceId);
  const stemHash = raw.stemHash || (raw.q ? computeStemHash(raw.q) : "");
  const fullEvent = Object.assign({}, raw, {
    id,
    stemHash,
    exam: await resolveCaptureExam(settings),
    subjOverride: settings.subjOverride || "",
    cargoOverride: settings.cargoOverride || ""
  });

  // "Capturar respondida" de uma questão que JÁ foi contada quando você respondeu:
  // vai só para o Banco (e Caderno de Erros se for erro), sem contar de novo nas questões/acertos.
  if (manual && !fullEvent.savedOnly) {
    const now = Date.now();
    const prior = (store.history || []).find((h) =>
      h && !h.savedOnly && !h.recapture && h.platform === fullEvent.platform &&
      ((fullEvent.sourceId && String(h.sourceId) === String(fullEvent.sourceId)) || (stemHash && h.stemHash === stemHash)) &&
      now - (Number(h.ts) || 0) < RECAPTURE_WINDOW_MS
    );
    if (prior) {
      fullEvent.recapture = true;
      fullEvent.countedId = prior.id;
      fullEvent.exam = prior.exam || "SETEC"; // continua no concurso em que já foi contada
      fullEvent.correct = Boolean(prior.correct);
      fullEvent.doubt = Boolean(prior.doubt);
    }
  }

  const includeFull = Boolean(fullEvent.savedOnly) || Boolean(fullEvent.recapture) || !fullEvent.correct || fullEvent.doubt || Boolean(settings.captureAllText);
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
    stemHash,
    date: fullEvent.date,
    ts: fullEvent.ts,
    correct: fullEvent.correct,
    doubt: fullEvent.doubt,
    savedOnly: Boolean(fullEvent.savedOnly),
    recapture: Boolean(fullEvent.recapture),
    exam: fullEvent.exam,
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

  // Atualiza solvedIndex e dailyStats (sem limite de 30!)
  const nextIndex = Object.assign({}, store.solvedIndex);
  const today = getTodayLocalISO();
  let nextDaily =
    store.dailyStats && store.dailyStats.date === today
      ? Object.assign({}, store.dailyStats)
      : { date: today, total: 0, ok: 0, err: 0 };
  const nextMeta = Object.assign({}, store.solvedIndexMeta);
  let nextView = store.currentView;

  if (!fullEvent.savedOnly && !fullEvent.recapture) {
    const pKey = makePlatformKey(fullEvent.platform, fullEvent.sourceId);
    const sKey = makeStemKey(stemHash);
    const wasNew = Boolean(pKey && !nextIndex[pKey]);

    if (pKey) nextIndex[pKey] = mergeIntoIndexEntry(nextIndex[pKey], fullEvent);
    if (sKey) nextIndex[sKey] = mergeIntoIndexEntry(nextIndex[sKey], fullEvent);
    if (wasNew) nextMeta.count = (Number(nextMeta.count) || 0) + 1;

    if (fullEvent.date === today) {
      nextDaily.total = (Number(nextDaily.total) || 0) + 1;
      if (fullEvent.correct && !fullEvent.doubt) {
        nextDaily.ok = (Number(nextDaily.ok) || 0) + 1;
      } else {
        nextDaily.err = (Number(nextDaily.err) || 0) + 1;
      }
    }

    // Atualiza também o mapa da página quando responder uma questão
    if (nextView && nextView.pageSummary && Array.isArray(nextView.pageSummary.items)) {
      nextView = Object.assign({}, nextView, {
        pageSummary: buildPageSummary(nextIndex, nextView.pageSummary.items, nextView.pageSummary.activeNum)
      });
    }

    // Marca a questão atual na tela como "acabou de responder" (para não disparar falso alarme de repetida)
    if (
      nextView &&
      ((nextView.platform === fullEvent.platform && String(nextView.sourceId) === String(fullEvent.sourceId)) ||
        (stemHash && nextView.stemHash === stemHash))
    ) {
      nextView = Object.assign({}, nextView, {
        match: lookupSolvedMatch(nextIndex, nextView),
        justAnswered: true,
        lastAnsweredCorrect: Boolean(fullEvent.correct),
        lastAnsweredDoubt: Boolean(fullEvent.doubt)
      });
    }
  }

  await chrome.storage.local.set({
    history: nextHistory,
    pendingQueue: store.pendingQueue,
    lastFullCapture: fullEvent,
    solvedIndex: nextIndex,
    solvedIndexMeta: nextMeta,
    dailyStats: nextDaily,
    currentView: nextView
  });

  if (!synced) {
    await flashBadge("...", "#D97706");
  } else if (fullEvent.savedOnly || fullEvent.recapture) {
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

  const wasAlreadyDoubt = Boolean(last.doubt);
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

  // Atualiza índice e contador do dia (passa de acerto para dúvida/erro)
  const nextIndex = Object.assign({}, store.solvedIndex);
  const pKey = makePlatformKey(last.platform, last.sourceId);
  const sKey = makeStemKey(last.stemHash);
  if (pKey && nextIndex[pKey]) nextIndex[pKey] = Object.assign({}, nextIndex[pKey], { lastDoubt: true });
  if (sKey && nextIndex[sKey]) nextIndex[sKey] = Object.assign({}, nextIndex[sKey], { lastDoubt: true });

  const today = getTodayLocalISO();
  let nextDaily = store.dailyStats;
  if (!wasAlreadyDoubt && last.correct && last.date === today && nextDaily && nextDaily.date === today) {
    nextDaily = Object.assign({}, nextDaily, {
      ok: Math.max(0, (Number(nextDaily.ok) || 0) - 1),
      err: (Number(nextDaily.err) || 0) + 1
    });
  }

  let nextView = store.currentView;
  if (nextView && nextView.platform === last.platform && String(nextView.sourceId) === String(last.sourceId)) {
    nextView = Object.assign({}, nextView, {
      match: lookupSolvedMatch(nextIndex, nextView),
      lastAnsweredDoubt: true
    });
  }

  await chrome.storage.local.set({
    lastFullCapture: last,
    history: store.history,
    pendingQueue: store.pendingQueue,
    solvedIndex: nextIndex,
    dailyStats: nextDaily,
    currentView: nextView
  });

  await flashBadge("!", "#D97706");
  return { ok: true, synced };
}

function buildPageSummary(solvedIndex, pageQuestions, activeNum) {
  if (!Array.isArray(pageQuestions) || !pageQuestions.length) return null;
  const items = pageQuestions.map((q) => {
    const match = lookupSolvedMatch(solvedIndex, q);
    const justAnswered = Boolean(
      match && match.lastTs && Date.now() - Number(match.lastTs) < JUST_ANSWERED_WINDOW_MS
    );
    return {
      num: Number(q.num) || 0,
      platform: q.platform || "",
      sourceId: String(q.sourceId || ""),
      stemHash: String(q.stemHash || ""),
      status: !match
        ? "new"
        : match.lastDoubt
          ? "doubt"
          : match.lastCorrect
            ? "ok"
            : "err",
      lastDate: match ? match.lastDate || "" : "",
      count: match ? Number(match.count) || 1 : 0,
      justAnswered
    };
  });
  const doneCount = items.filter((i) => i.status !== "new").length;
  return {
    total: items.length,
    doneCount,
    newCount: items.length - doneCount,
    activeNum: Number(activeNum) || 0,
    items
  };
}

/* ==================== CURRENT QUESTION VIEW (PASSIVO) ==================== */
async function handleCurrentQuestionView(msg, sender) {
  const store = await getStore();
  if (!store.settings.enabled) {
    return { ok: true, ignored: true };
  }

  const view = msg && msg.data ? msg.data : null;
  const pageQuestions = msg && Array.isArray(msg.pageQuestions) ? msg.pageQuestions : [];
  const activeNum = msg && msg.activeNum ? Number(msg.activeNum) : 0;

  const tabId = sender && sender.tab ? sender.tab.id : null;
  if (!view || (!view.sourceId && !view.stemHash)) {
    if (store.currentView && store.currentView.tabId === tabId) {
      await chrome.storage.local.set({ currentView: null });
      await refreshBaseBadge(true, null);
    }
    return { ok: true, match: null };
  }

  const match = lookupSolvedMatch(store.solvedIndex, view);
  const justAnswered = Boolean(
    match && match.lastTs && Date.now() - Number(match.lastTs) < JUST_ANSWERED_WINDOW_MS
  );
  const pageSummary = buildPageSummary(store.solvedIndex, pageQuestions, activeNum);

  const nextView = {
    tabId,
    pageNum: activeNum || Number(view.pageNum) || 0,
    platform: view.platform || "",
    sourceId: String(view.sourceId || ""),
    stemHash: String(view.stemHash || ""),
    stemPreview: String(view.stemPreview || "").slice(0, 110),
    rawSubj: String(view.rawSubj || ""),
    rawTopic: String(view.rawTopic || ""),
    banca: String(view.banca || ""),
    ano: Number(view.ano) || 0,
    ts: Date.now(),
    match,
    justAnswered,
    lastAnsweredCorrect: match ? Boolean(match.lastCorrect) : false,
    lastAnsweredDoubt: match ? Boolean(match.lastDoubt) : false,
    pageSummary
  };

  await chrome.storage.local.set({ currentView: nextView });
  await refreshBaseBadge(true, nextView);
  return { ok: true, match, justAnswered, pageSummary };
}

/* ==================== POPOUT WINDOW ==================== */
async function openOrFocusPopoutWindow() {
  const popoutUrl = chrome.runtime.getURL("src/popup/popup.html?mode=popout");
  if (popoutWindowId != null) {
    try {
      const existing = await chrome.windows.get(popoutWindowId);
      if (existing) {
        await chrome.windows.update(popoutWindowId, { focused: true });
        return { ok: true, windowId: popoutWindowId, reused: true };
      }
    } catch (_) {
      popoutWindowId = null;
    }
  }

  const win = await chrome.windows.create({
    url: popoutUrl,
    type: "popup",
    width: 390,
    height: 690,
    focused: true
  });
  popoutWindowId = win && win.id != null ? win.id : null;
  return { ok: true, windowId: popoutWindowId, reused: false };
}

chrome.windows.onRemoved.addListener((winId) => {
  if (winId === popoutWindowId) popoutWindowId = null;
});

/* ==================== LIFECYCLE & MESSAGES ==================== */
chrome.runtime.onInstalled.addListener(async () => {
  const { settings } = await getStore();
  await chrome.storage.local.set({ settings });
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
  await refreshBaseBadge(settings.enabled);
  syncSolvedIndexFromCloud(true).catch(() => {});
});

chrome.runtime.onStartup.addListener(async () => {
  await refreshBaseBadge();
  flushPendingQueue().catch(() => {});
  syncSolvedIndexFromCloud(false).catch(() => {});
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.settings && changes.settings.newValue) {
    const isNowEnabled = Boolean(changes.settings.newValue.enabled);
    refreshBaseBadge(isNowEnabled);
    if (isNowEnabled) {
      syncSolvedIndexFromCloud(false).catch(() => {});
    } else {
      chrome.storage.local.set({ currentView: null }).catch(() => {});
    }
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const store = await getStore();
  if (store.currentView && store.currentView.tabId === tabId) {
    await chrome.storage.local.set({ currentView: null });
    await refreshBaseBadge(undefined, null);
  }
});

/* Atalho (Alt+Q): tira o print e copia, sem precisar abrir a extensão */
chrome.commands.onCommand.addListener(async (cmd, tab) => {
  if (cmd !== "print-questao") return;
  const r = await fazerPrint(tab).catch((e) => ({ ok: false, error: String(e && e.message) }));
  let copiou = false;
  if (r.ok) {
    const c = await chrome.tabs.sendMessage(tab.id, { type: "PRINT_COPY", png: r.png }).catch(() => null);
    copiou = Boolean(c && c.ok);
  }
  chrome.runtime.sendMessage({ type: "PRINT_ATALHO", r: { ok: r.ok, error: r.error, falta: r.falta, copiou } }).catch(() => {});
  if (!r.ok || !copiou) await flashBadge("!", "#DC2626");
  else await flashBadge(r.falta ? (r.falta === "cima" ? "↑" : "↓") : "COP", r.falta ? "#D97706" : "#16A34A");
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "PRINT_FAZER") {
    chrome.tabs.get(msg.tabId)
      .then(fazerPrint)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "QUESTION_ANSWERED" && msg.data) {
    handleQuestionAnswered(msg.data, Boolean(msg.manual))
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "CURRENT_QUESTION_VIEW") {
    handleCurrentQuestionView(msg, sender)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "SYNC_SOLVED_INDEX") {
    syncSolvedIndexFromCloud(Boolean(msg.force))
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "OPEN_POPOUT") {
    openOrFocusPopoutWindow()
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

  if (msg.type === "AUTH_STATUS") {
    getAuthRecord()
      .then((rec) => sendResponse({ ok: true, email: rec ? rec.email : "" }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "AUTH_LOGIN") {
    authSignIn(String(msg.email || "").trim(), String(msg.password || ""))
      .then(async (rec) => {
        const fl = await flushPendingQueue().catch(() => ({ sent: 0 }));
        syncSolvedIndexFromCloud(true).catch(() => {});
        sendResponse({ ok: true, email: rec.email, flushed: fl.sent || 0 });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "AUTH_LOGOUT") {
    authSignOut().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === "CLEAR_HISTORY") {
    chrome.storage.local
      .set({ history: [], lastFullCapture: null })
      .then(() => sendResponse({ ok: true }));
    return true;
  }
});
