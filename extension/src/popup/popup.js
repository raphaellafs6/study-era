import { DEFAULT_SETTINGS, STUDYERA_URL } from "../config.js";

const els = {
  openStudyEra: document.getElementById("openStudyEra"),
  statusDot: document.getElementById("statusDot"),
  statusTitle: document.getElementById("statusTitle"),
  statusDesc: document.getElementById("statusDesc"),
  toggleEnabled: document.getElementById("toggleEnabled"),
  statTotal: document.getElementById("statTotal"),
  statOk: document.getElementById("statOk"),
  statErr: document.getElementById("statErr"),
  cfgExam: document.getElementById("cfgExam"),
  cfgSubj: document.getElementById("cfgSubj"),
  cfgCargo: document.getElementById("cfgCargo"),
  btnDoubt: document.getElementById("btnDoubt"),
  btnCaptureNow: document.getElementById("btnCaptureNow"),
  btnSaveOnly: document.getElementById("btnSaveOnly"),
  btnFlushQueue: document.getElementById("btnFlushQueue"),
  toast: document.getElementById("toast"),
  historyList: document.getElementById("historyList"),
  btnClearHist: document.getElementById("btnClearHist"),
  btnDiagnostic: document.getElementById("btnDiagnostic"),
  btnExport: document.getElementById("btnExport")
};

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 3200);
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function escHtml(s) {
  return String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

async function loadState() {
  const res = await chrome.storage.local.get(["settings", "history", "pendingQueue", "lastFullCapture"]);
  const settings = Object.assign({}, DEFAULT_SETTINGS, res.settings || {});
  const history = Array.isArray(res.history) ? res.history : [];
  const pendingQueue = Array.isArray(res.pendingQueue) ? res.pendingQueue : [];
  const lastFullCapture = res.lastFullCapture || null;

  els.toggleEnabled.checked = Boolean(settings.enabled);
  els.statusDot.classList.toggle("on", Boolean(settings.enabled));
  els.statusTitle.textContent = settings.enabled ? "Captura ativa" : "Pausada";
  els.statusDesc.textContent = settings.enabled
    ? "Salvando automaticamente ao responder no Gran ou Tec."
    : "Ligue quando for resolver questões no Gran ou Tec.";

  els.cfgExam.value = settings.exam || "SETEC";
  els.cfgSubj.value = settings.subjOverride || "";
  els.cfgCargo.value = settings.cargoOverride || "";

  const today = todayISO();
  const todayItems = history.filter((h) => h.date === today && !h.savedOnly);
  const okCount = todayItems.filter((h) => h.correct && !h.doubt).length;
  const errCount = todayItems.filter((h) => !h.correct || h.doubt).length;
  els.statTotal.textContent = String(todayItems.length);
  els.statOk.textContent = String(okCount);
  els.statErr.textContent = String(errCount);

  const canMarkDoubt = Boolean(lastFullCapture && !lastFullCapture.savedOnly && lastFullCapture.correct && !lastFullCapture.doubt);
  els.btnDoubt.disabled = !canMarkDoubt;

  if (pendingQueue.length > 0) {
    els.btnFlushQueue.classList.remove("hidden");
    els.btnFlushQueue.textContent = `Reenviar fila (${pendingQueue.length})`;
  } else {
    els.btnFlushQueue.classList.add("hidden");
  }

  if (!history.length) {
    els.historyList.innerHTML = '<div class="empty">Nenhuma questão capturada ainda.</div>';
  } else {
    els.historyList.innerHTML = history
      .slice(0, 12)
      .map((h) => {
        const badgeCls = h.savedOnly ? "doubt" : h.doubt ? "doubt" : h.correct ? "ok" : "err";
        const badgeTxt = h.savedOnly ? "Banco" : h.doubt ? "Dúvida" : h.correct ? "Acerto" : "Erro";
        const plat = h.platform === "gran" ? "Gran" : h.platform === "tec" ? "Tec" : "Ext";
        const time = h.ts ? new Date(h.ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
        const sub = [plat, h.rawTopic || h.banca || h.sourceId, time].filter(Boolean).join(" · ");
        const sync = h.synced ? '<span class="sync-tag">✓ nuvem</span>' : '<span class="sync-tag pending">⏳ fila</span>';
        return `<div class="item">
          <div class="item-main">
            <div class="item-top"><span class="badge ${badgeCls}">${badgeTxt}</span><strong>${escHtml(h.rawSubj)}</strong></div>
            <div class="item-sub">${escHtml(sub)}</div>
          </div>
          ${sync}
        </div>`;
      })
      .join("");
  }
}

async function saveSettingsPatch(patch) {
  const res = await chrome.storage.local.get(["settings"]);
  const next = Object.assign({}, DEFAULT_SETTINGS, res.settings || {}, patch);
  await chrome.storage.local.set({ settings: next });
  await loadState();
}

els.openStudyEra.addEventListener("click", (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: STUDYERA_URL });
});

els.toggleEnabled.addEventListener("change", () => {
  saveSettingsPatch({ enabled: els.toggleEnabled.checked });
});

els.cfgExam.addEventListener("change", () => saveSettingsPatch({ exam: els.cfgExam.value }));
els.cfgSubj.addEventListener("change", () => saveSettingsPatch({ subjOverride: els.cfgSubj.value }));
els.cfgCargo.addEventListener("change", () => saveSettingsPatch({ cargoOverride: els.cfgCargo.value }));

els.btnDoubt.addEventListener("click", async () => {
  els.btnDoubt.disabled = true;
  const res = await chrome.runtime.sendMessage({ type: "MARK_LAST_DOUBT" });
  if (res && res.ok) {
    showToast("Enviada completa para o Caderno de Erros!");
  } else {
    showToast((res && res.error) || "Não foi possível marcar.");
  }
  await loadState();
});

els.btnCaptureNow.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return showToast("Nenhuma aba ativa encontrada.");
  const url = tab.url || "";
  if (!url.includes("grancursosonline.com.br") && !url.includes("tecconcursos.com.br")) {
    return showToast("Abra uma questão no Gran Questões ou Tec Concursos.");
  }
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "MANUAL_CAPTURE" });
    if (res && res.ok) {
      showToast(res.data.correct ? "Acerto registrado no StudyEra!" : "Erro enviado ao Caderno de Erros!");
      setTimeout(loadState, 350);
    } else {
      showToast((res && res.error) || "Questão ainda não respondida nesta tela.");
    }
  } catch (_) {
    showToast("Recarregue a aba do Gran/Tec após instalar a extensão.");
  }
});

els.btnSaveOnly.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return showToast("Nenhuma aba ativa encontrada.");
  const url = tab.url || "";
  if (!url.includes("grancursosonline.com.br") && !url.includes("tecconcursos.com.br")) {
    return showToast("Abra uma questão no Gran Questões ou Tec Concursos.");
  }
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "SAVE_UNANSWERED" });
    if (res && res.ok) {
      showToast("Salva no Banco de Questões (sem contar na Nota Prevista)!");
      setTimeout(loadState, 350);
    } else {
      showToast((res && res.error) || "Não foi possível ler a questão.");
    }
  } catch (_) {
    showToast("Recarregue a aba do Gran/Tec após atualizar a extensão.");
  }
});

els.btnFlushQueue.addEventListener("click", async () => {
  const res = await chrome.runtime.sendMessage({ type: "FLUSH_QUEUE" });
  if (res && res.ok) {
    showToast(`Sincronizadas: ${res.sent} · Pendentes: ${res.remaining}`);
    await loadState();
  }
});

els.btnClearHist.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "CLEAR_HISTORY" });
  showToast("Lista local limpa (seus dados no StudyEra continuam salvos).");
  await loadState();
});

els.btnDiagnostic.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return showToast("Abra uma aba do Gran ou Tec.");
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "GET_DIAGNOSTIC" });
    if (res && res.ok && res.snapshot) {
      await navigator.clipboard.writeText(res.snapshot);
      showToast("Diagnóstico estrutural copiado! Pode colar no chat se precisar ajustar seletores.");
    } else {
      showToast("Não foi possível ler esta aba.");
    }
  } catch (_) {
    showToast("Abra uma página do Gran Questões ou Tec Concursos (e recarregue a aba).");
  }
});

els.btnExport.addEventListener("click", async () => {
  const res = await chrome.storage.local.get(["history", "pendingQueue"]);
  const text = JSON.stringify({ exportedAt: new Date().toISOString(), ...res }, null, 2);
  await navigator.clipboard.writeText(text);
  showToast("JSON copiado para a área de transferência!");
});

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === "local") loadState();
});

loadState();
