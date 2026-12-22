/* Concurso escolhido no painel → concurso gravado em cada questão. Rede e Chrome simulados. Rode: node extension/tests/test-exam.mjs */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const store = {}, sent = [];
let onMsg = null, offline = false;
const ev = () => ({ addListener() {} });
const deep = new Proxy(function () {}, { get: (t, k) => (k === "then" ? undefined : deep), apply: () => Promise.resolve({}) });
globalThis.chrome = new Proxy({
  storage: {
    local: {
      async get(keys) { const o = {}; [].concat(keys || Object.keys(store)).forEach((k) => { if (k in store) o[k] = structuredClone(store[k]); }); return o; },
      async set(o) { Object.assign(store, structuredClone(o)); },
      async remove(k) { [].concat(k).forEach((x) => delete store[x]); }
    },
    onChanged: ev()
  },
  runtime: { onInstalled: ev(), onStartup: ev(), onMessage: { addListener: (f) => { onMsg = onMsg || f; } }, getURL: (x) => x },
  tabs: { onRemoved: ev(), onUpdated: ev(), onActivated: ev(), query: async () => [], sendMessage: async () => ({}) }
}, { get: (t, k) => (k in t ? t[k] : deep) });

let exams = [{ id: "SETEC", name: "SETEC" }, { id: "TJSP_X1", name: "TJ-SP" }, { id: "VELHO", name: "Velho", archived: true }];
globalThis.fetch = async (url, opt = {}) => {
  if (offline) throw new Error("sem rede");
  if ((opt.method || "GET") !== "GET") { sent.push({ url: String(url), body: String(opt.body || "") }); return { ok: true, status: 200, json: async () => ({}), text: async () => "" }; }
  if (/\/rapha_main\?/.test(url)) return { ok: true, status: 200, json: async () => ({ fields: { payload: { stringValue: JSON.stringify({ exams, customQuestions: [] }) } } }) };
  return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
};

// Copia para uma pasta "module" para o Node ler o background como módulo
const dir = mkdtempSync(join(tmpdir(), "ext-"));
cpSync(fileURLToPath(new URL("../src", import.meta.url)), dir, { recursive: true });
writeFileSync(join(dir, "package.json"), '{"type":"module"}');
await import(pathToFileURL(join(dir, "background.js")));
const send = (m) => new Promise((r) => onMsg(m, {}, r));
const answer = (n, extra) => send({ type: "QUESTION_ANSWERED", manual: !!(extra && extra.manual), data: Object.assign({ platform: "tec", sourceId: String(n), date: "2026-12-22", ts: Date.now(), correct: false, q: "Enunciado " + n, opts: ["a", "b"], ans: 1, rawSubj: "Direito", rawTopic: "Atos" }, extra) });
const lastExam = () => (sent.at(-1).body.match(/"exam":\{"stringValue":"([^"]*)"\}/) || [])[1];

await answer(1); assert.equal(lastExam(), "SETEC", "padrão = SETEC");
await send({ type: "SYNC_SOLVED_INDEX", force: true });
assert.deepEqual(store.examList, [{ id: "SETEC", name: "SETEC" }, { id: "TJSP_X1", name: "TJ-SP" }], "lista sem os arquivados");
await chrome.storage.local.set({ settings: Object.assign({}, store.settings, { exam: "TJSP_X1" }) });
await answer(2); assert.equal(lastExam(), "TJSP_X1", "vai para o escolhido");
assert.equal(store.history[0].exam, "TJSP_X1", "histórico guarda o concurso");
offline = true; await answer(3); offline = false;
assert.equal(store.pendingQueue.at(-1).exam, "TJSP_X1", "fila sem internet guarda o concurso");
await chrome.storage.local.set({ settings: Object.assign({}, store.settings, { exam: "SETEC" }) });
await answer(2, { manual: true }); assert.equal(lastExam(), "TJSP_X1", "recaptura continua no concurso em que contou");
await answer(4); assert.equal(lastExam(), "SETEC", "voltou para a SETEC");
await chrome.storage.local.set({ settings: Object.assign({}, store.settings, { exam: "TJSP_X1" }) });
exams = exams.map((e) => (e.id === "TJSP_X1" ? Object.assign({}, e, { archived: true }) : e));
await send({ type: "SYNC_SOLVED_INDEX", force: true });
await answer(5); assert.equal(lastExam(), "SETEC", "arquivado no site = SETEC");
console.log("TODOS OS TESTES DE CONCURSO PASSARAM!");
process.exit(0);
