import { DEFAULT_SETTINGS, STUDYERA_URL } from "../config.js";

const urlParams = new URLSearchParams(location.search);
const uiMode = urlParams.get("mode") || "popup"; // "popup" | "sidepanel" | "popout"

if (uiMode === "sidepanel" || uiMode === "popout") {
  document.body.classList.add("mode-wide");
}

const els = {
  openStudyEra: document.getElementById("openStudyEra"),
  modeSubtitle: document.getElementById("modeSubtitle"),
  modeBar: document.getElementById("modeBar"),
  btnSidePanel: document.getElementById("btnSidePanel"),
  btnPopout: document.getElementById("btnPopout"),
  statusDot: document.getElementById("statusDot"),
  statusTitle: document.getElementById("statusTitle"),
  recPill: document.getElementById("recPill"),
  statusDesc: document.getElementById("statusDesc"),
  toggleEnabled: document.getElementById("toggleEnabled"),
  liveCard: document.getElementById("liveCard"),
  liveBody: document.getElementById("liveBody"),
  pageMap: document.getElementById("pageMap"),
  indexSummary: document.getElementById("indexSummary"),
  btnSyncIndex: document.getElementById("btnSyncIndex"),
  statPct: document.getElementById("statPct"),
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

if (uiMode === "sidepanel") {
  els.modeSubtitle.textContent = "Painel lateral · sempre visível";
  els.btnSidePanel.classList.add("hidden");
  els.btnPopout.textContent = "⧉ Soltar em janela (Popout)";
} else if (uiMode === "popout") {
  els.modeSubtitle.textContent = "Janela Popout · arraste para onde quiser";
  els.modeBar.classList.add("hidden");
}

/* ==================== LOGIN ==================== */
const authEls = {
  out: document.getElementById("authOut"), inn: document.getElementById("authIn"), form: document.getElementById("authForm"),
  email: document.getElementById("authEmail"), pass: document.getElementById("authPass"), btn: document.getElementById("authBtn"),
  msg: document.getElementById("authMsg"), emailTxt: document.getElementById("authEmailTxt"), logout: document.getElementById("authLogout")
};
function renderAuth(email) {
  authEls.out.classList.toggle("hidden", Boolean(email));
  authEls.inn.classList.toggle("hidden", !email);
  authEls.emailTxt.textContent = email || "";
}
chrome.runtime.sendMessage({ type: "AUTH_STATUS" }, (res) => renderAuth(res && res.ok ? res.email : ""));
authEls.form.addEventListener("submit", (ev) => {
  ev.preventDefault();
  authEls.msg.textContent = "";
  authEls.btn.disabled = true;
  authEls.btn.textContent = "Entrando...";
  chrome.runtime.sendMessage({ type: "AUTH_LOGIN", email: authEls.email.value, password: authEls.pass.value }, (res) => {
    authEls.btn.disabled = false;
    authEls.btn.textContent = "Entrar";
    authEls.pass.value = "";
    if (res && res.ok) { renderAuth(res.email); showToast(res.flushed ? `Conectada! ${res.flushed} questão(ões) da fila enviada(s).` : "Conectada!"); }
    else authEls.msg.textContent = (res && res.error) || "Não deu certo.";
  });
});
authEls.logout.addEventListener("click", () => {
  if (!confirm("Sair da conta nesta extensão? As próximas questões ficam na fila até você entrar de novo.")) return;
  chrome.runtime.sendMessage({ type: "AUTH_LOGOUT" }, () => renderAuth(""));
});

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

function formatDateBR(iso) {
  if (!iso || typeof iso !== "string") return "";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function escHtml(s) {
  return String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function platformLabel(p) {
  if (p === "gran") return "Gran";
  if (p === "tec") return "Tec";
  return "StudyEra";
}

async function getTargetStudyTab(currentView) {
  // 1) Se já sabemos qual aba está exibindo uma questão agora, tenta ela primeiro
  if (currentView && currentView.tabId != null) {
    try {
      const t = await chrome.tabs.get(currentView.tabId);
      if (t && t.url && (t.url.includes("grancursosonline.com.br") || t.url.includes("tecconcursos.com.br"))) {
        return t;
      }
    } catch (_) {}
  }

  // 2) No popup ou sidepanel, tenta a aba ativa da janela atual
  if (uiMode !== "popout") {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (active && active.url && (active.url.includes("grancursosonline.com.br") || active.url.includes("tecconcursos.com.br"))) {
      return active;
    }
  }

  // 3) Fallback (especialmente útil no Popout solto): busca qualquer aba ativa do Gran/Tec em outras janelas
  const allTabs = await chrome.tabs.query({});
  const studyTabs = allTabs.filter(
    (t) => t.url && (t.url.includes("grancursosonline.com.br") || t.url.includes("tecconcursos.com.br"))
  );
  if (!studyTabs.length) return null;
  return studyTabs.find((t) => t.active) || studyTabs[0];
}

function renderPageMap(pageSummary) {
  if (!pageSummary || !Array.isArray(pageSummary.items) || !pageSummary.items.length) {
    els.pageMap.classList.add("hidden");
    els.pageMap.innerHTML = "";
    return;
  }

  const items = pageSummary.items;
  const activeNum = Number(pageSummary.activeNum) || 0;

  const chipsHtml = items
    .map((it) => {
      const sym = it.status === "ok" ? "✓" : it.status === "err" ? "✕" : it.status === "doubt" ? "★" : "";
      const activeCls = it.num === activeNum ? " active" : "";
      const idHint = it.sourceId && !it.sourceId.startsWith("h_") ? ` · Q${it.sourceId}` : "";
      const statusLabel =
        it.status === "ok"
          ? "Já feita (Acertou)"
          : it.status === "err"
            ? "Já feita (Errou)"
            : it.status === "doubt"
              ? "Já feita (Dúvida)"
              : "Não feita";
      const dateHint = it.lastDate ? ` em ${formatDateBR(it.lastDate)}` : "";
      return `<span class="q-chip ${it.status}${activeCls}" title="Questão #${it.num}${idHint}: ${statusLabel}${dateHint}">#${it.num}${sym ? ` ${sym}` : ""}</span>`;
    })
    .join("");

  els.pageMap.innerHTML = `
    <div class="page-map-head">
      <span>Mapa desta página (${pageSummary.total})</span>
      <span class="page-map-counts">${pageSummary.newCount} nova(s) · ${pageSummary.doneCount} feita(s)</span>
    </div>
    <div class="page-map-chips">${chipsHtml}</div>
  `;
  els.pageMap.classList.remove("hidden");
}

function renderLiveCard(enabled, currentView, solvedIndexMeta) {
  if (!enabled) {
    els.liveCard.classList.add("hidden");
    return;
  }

  els.liveCard.classList.remove("hidden", "state-ok", "state-err", "state-doubt", "state-new");

  const idxCount = Number(solvedIndexMeta && solvedIndexMeta.count) || 0;
  const syncErr = solvedIndexMeta && solvedIndexMeta.syncError;
  els.indexSummary.textContent = syncErr
    ? `Índice local: ${idxCount} (erro nuvem)`
    : `Índice sincronizado: ${idxCount} questão(ões)`;

  if (!currentView || (!currentView.sourceId && !currentView.stemHash)) {
    els.liveCard.classList.add("state-new");
    els.liveBody.classList.add("hidden");
    els.liveBody.innerHTML = "";
    renderPageMap(null);
    return;
  }

  renderPageMap(currentView.pageSummary || null);

  if (currentView.justAnswered) {
    const ok = Boolean(currentView.lastAnsweredCorrect) && !Boolean(currentView.lastAnsweredDoubt);
    const doubt = Boolean(currentView.lastAnsweredDoubt);
    const cls = doubt ? "doubt" : ok ? "ok" : "err";
    const statusTxt = doubt
      ? "★ Respondida agora (Dúvida / Chute)"
      : ok
        ? "✓ Respondida agora — Você acertou!"
        : "✕ Respondida agora — Enviada ao Caderno de Erros";
    els.liveCard.classList.add(`state-${cls}`);
    els.liveBody.innerHTML = `<div class="live-alert-title ${cls}">${statusTxt}</div>`;
    els.liveBody.classList.remove("hidden");
    return;
  }

  if (currentView.match) {
    const m = currentView.match;
    const isOk = Boolean(m.lastCorrect) && !Boolean(m.lastDoubt);
    const isDoubt = Boolean(m.lastDoubt);
    const cls = isDoubt ? "doubt" : isOk ? "ok" : "err";
    const resultPill = isDoubt
      ? "★ ACERTOU COM DÚVIDA"
      : isOk
        ? "✓ VOCÊ ACERTOU"
        : "✕ VOCÊ ERROU";
    const dateStr = formatDateBR(m.lastDate);
    const countStr = Number(m.count) > 1 ? `${m.count}x` : "1x";
    const originPlat = platformLabel(m.platform);
    const numTag = currentView.pageNum ? ` (#${currentView.pageNum})` : "";

    els.liveCard.classList.add(`state-${cls}`);
    els.liveBody.innerHTML = `
      <div class="live-alert-title ${cls}">⚠️ QUESTÃO JÁ REALIZADA${escHtml(numTag)}</div>
      <div class="live-result-pill ${cls}">${resultPill}</div>
      <div class="live-detail">
        Última vez${dateStr ? ` em <strong>${escHtml(dateStr)}</strong>` : ""} · ${countStr} · via ${escHtml(originPlat)}
      </div>
    `;
    els.liveBody.classList.remove("hidden");
    return;
  }

  // Questão inédita: não exibe aviso extra para não poluir (o chip azul no mapa já mostra!)
  els.liveCard.classList.add("state-new");
  els.liveBody.classList.add("hidden");
  els.liveBody.innerHTML = "";
}

async function loadState() {
  const res = await chrome.storage.local.get([
    "settings",
    "history",
    "pendingQueue",
    "lastFullCapture",
    "dailyStats",
    "currentView",
    "solvedIndexMeta",
    "examList"
  ]);
  const settings = Object.assign({}, DEFAULT_SETTINGS, res.settings || {});
  const history = Array.isArray(res.history) ? res.history : [];
  const pendingQueue = Array.isArray(res.pendingQueue) ? res.pendingQueue : [];
  const lastFullCapture = res.lastFullCapture || null;
  const dailyStats = res.dailyStats || null;
  const currentView = res.currentView || null;
  const solvedIndexMeta = res.solvedIndexMeta || { count: 0, lastSyncTs: 0, syncError: "" };

  els.toggleEnabled.checked = Boolean(settings.enabled);
  els.statusDot.classList.toggle("on", Boolean(settings.enabled));
  els.recPill.classList.toggle("hidden", !settings.enabled);
  els.statusTitle.textContent = settings.enabled ? "Captura ativa" : "Pausada";
  // Concurso em que as próximas questões serão contadas (um que foi arquivado no site volta para SETEC)
  const exams = Array.isArray(res.examList) && res.examList.length ? res.examList : [{ id: "SETEC", name: "SETEC" }];
  const examId = exams.some((e) => e.id === settings.exam) ? settings.exam : "SETEC";
  const examNames = Object.fromEntries(exams.map((e) => [e.id, e.name]));
  const examOpts = exams.map((e) => `<option value="${escHtml(e.id)}">${escHtml(e.name)}</option>`).join("");
  if (els.cfgExam.dataset.opts !== examOpts) { els.cfgExam.innerHTML = examOpts; els.cfgExam.dataset.opts = examOpts; } // não remonta com a lista aberta
  els.cfgExam.value = examId;
  els.cfgCargo.closest(".cfg-row").style.display = examId === "SETEC" ? "" : "none"; // os cargos da lista são os da SETEC
  els.statusDesc.textContent = settings.enabled
    ? `Gravando em ${examNames[examId] || examId} e avisando repetidas no Gran/Tec.`
    : "Ligue quando for resolver questões no Gran ou Tec.";

  renderLiveCard(Boolean(settings.enabled), currentView, solvedIndexMeta);

  els.cfgSubj.value = settings.subjOverride || "";
  els.cfgCargo.value = settings.cargoOverride || "";

  const today = todayISO();
  let totalNum = 0, okNum = 0, errNum = 0;
  if (dailyStats && dailyStats.date === today) {
    totalNum = Number(dailyStats.total) || 0;
    okNum = Number(dailyStats.ok) || 0;
    errNum = Number(dailyStats.err) || 0;
  } else {
    const todayItems = history.filter((h) => h.date === today && !h.savedOnly && !h.recapture);
    okNum = todayItems.filter((h) => h.correct && !h.doubt).length;
    errNum = todayItems.filter((h) => !h.correct || h.doubt).length;
    totalNum = todayItems.length;
  }
  els.statTotal.textContent = String(totalNum);
  els.statOk.textContent = String(okNum);
  els.statErr.textContent = String(errNum);
  if (els.statPct) {
    const pct = totalNum > 0 ? Math.round((okNum / totalNum) * 100) : null;
    els.statPct.textContent = pct === null ? "—" : `${pct}%`;
    els.statPct.className = "stats-pct " + (pct === null ? "pct-neutral" : pct >= 80 ? "pct-ok" : pct >= 60 ? "pct-warn" : "pct-err");
  }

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
      .slice(0, 15)
      .map((h) => {
        const badgeCls = (h.savedOnly || h.recapture) ? "doubt" : h.doubt ? "doubt" : h.correct ? "ok" : "err";
        const badgeTxt = h.savedOnly ? "Banco" : h.recapture ? "→ Banco" : h.doubt ? "Dúvida" : h.correct ? "Acerto" : "Erro";
        const plat = h.platform === "gran" ? "Gran" : h.platform === "tec" ? "Tec" : "Ext";
        const time = h.ts ? new Date(h.ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
        const sub = [h.exam && h.exam !== "SETEC" ? examNames[h.exam] || h.exam : "", plat, h.rawTopic || h.banca || h.sourceId, time].filter(Boolean).join(" · ");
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

async function pingActiveStudyTab() {
  try {
    const res = await chrome.storage.local.get(["currentView"]);
    const tab = await getTargetStudyTab(res.currentView);
    if (tab && tab.id != null) {
      await chrome.tabs.sendMessage(tab.id, { type: "PING_CURRENT_VIEW" });
    }
  } catch (_) {}
}

els.openStudyEra.addEventListener("click", (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: STUDYERA_URL });
});

els.btnSidePanel.addEventListener("click", async () => {
  try {
    const win = await chrome.windows.getCurrent();
    if (chrome.sidePanel && chrome.sidePanel.open && win && win.id != null) {
      await chrome.sidePanel.open({ windowId: win.id });
      if (uiMode === "popup") window.close();
    } else {
      showToast("Atualize o Chrome para usar o Painel Lateral.");
    }
  } catch (err) {
    showToast("Não foi possível abrir o Painel Lateral.");
  }
});

els.btnPopout.addEventListener("click", async () => {
  const res = await chrome.runtime.sendMessage({ type: "OPEN_POPOUT" });
  if (res && res.ok) {
    if (uiMode === "popup") window.close();
  } else {
    showToast("Não foi possível abrir a janela Popout.");
  }
});

els.btnSyncIndex.addEventListener("click", async () => {
  els.btnSyncIndex.disabled = true;
  els.btnSyncIndex.textContent = "Sincronizando…";
  try {
    const res = await chrome.runtime.sendMessage({ type: "SYNC_SOLVED_INDEX", force: true });
    if (res && res.ok) {
      showToast(`Índice atualizado: ${res.count} questão(ões) do StudyEra!`);
      await pingActiveStudyTab();
    } else {
      showToast((res && res.error) || "Erro ao sincronizar índice.");
    }
  } finally {
    els.btnSyncIndex.disabled = false;
    els.btnSyncIndex.textContent = "↻ Sincronizar";
    await loadState();
  }
});

els.toggleEnabled.addEventListener("change", async () => {
  const checked = els.toggleEnabled.checked;
  await saveSettingsPatch({ enabled: checked });
  if (checked) {
    setTimeout(pingActiveStudyTab, 350);
  }
});

els.cfgExam.addEventListener("change", () => saveSettingsPatch({ exam: els.cfgExam.value || "SETEC" }));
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

/* ==================== PRINT DA QUESTÃO ==================== */
const printEls = { btn: document.getElementById("btnPrint"), txt: document.getElementById("btnPrintTxt"), msg: document.getElementById("printMsg"), img: document.getElementById("printImg") };
let printTecla = "";
function printAviso(r) {
  const onde = r.falta === "cima" ? "para cima" : r.falta === "ambos" ? "para ver o resto" : "para baixo";
  printEls.btn.classList.toggle("falta", Boolean(r.ok && r.falta));
  printEls.txt.textContent = r.ok && r.falta ? "Juntar o resto da questão" : "Copiar print da questão";
  if (!r.ok) printEls.msg.textContent = r.liberar ? `O Chrome ainda não liberou o print nesta aba. Clique na página${printTecla ? ` e aperte ${printTecla}` : " e depois no ícone da extensão"} uma vez. Depois o botão funciona.` : r.error || "Não deu certo.";
  else if (r.copiou === false) printEls.msg.textContent = "Print pronto, mas não deu para copiar. Clique no botão para tentar de novo.";
  else printEls.msg.textContent = r.falta ? `Copiei a parte que aparece. Falta um pedaço: role a página ${onde} e clique de novo que eu junto.` : "Print copiado! Agora é só colar na IA.";
}
function printInicio() { printEls.btn.classList.remove("falta"); printEls.txt.textContent = "Copiar print da questão"; printEls.msg.textContent = printTecla ? `Ou aperte ${printTecla} na página da questão.` : ""; }
chrome.commands.getAll().then((l) => { printTecla = ((l || []).find((c) => c.name === "print-questao") || {}).shortcut || ""; if (!printEls.msg.textContent) printInicio(); }).catch(() => {});
/* No painel e no popup vale a aba que está na frente; na janela solta, a aba de questões vista por último */
async function abaDoPrint() {
  if (uiMode !== "popout") return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  const { currentView } = await chrome.storage.local.get(["currentView"]);
  const abas = (await chrome.tabs.query({ active: true, windowType: "normal" })).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return abas.find((t) => currentView && t.id === currentView.tabId) || abas[0];
}
printEls.btn.addEventListener("click", async () => {
  const tab = await abaDoPrint();
  if (!tab) return printAviso({ ok: false, error: "Abra uma questão no Gran Questões ou Tec Concursos." });
  printEls.btn.disabled = true;
  try {
    const r = await chrome.runtime.sendMessage({ type: "PRINT_FAZER", tabId: tab.id });
    if (r && r.ok) {
      printEls.img.classList.add("hidden");
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": await (await fetch(r.png)).blob() })]);
      } catch (_) {
        r.copiou = false;
      }
    }
    printAviso(r || { ok: false });
  } catch (_) {
    printAviso({ ok: false, error: "Não deu certo. Recarregue a página da questão e tente de novo." });
  } finally {
    printEls.btn.disabled = false;
  }
});
async function printDoAtalho(r) {
  const p = r.ok ? (await chrome.storage.session.get(["print"])).print : null;
  if (p) { printEls.img.src = p.png; printEls.img.classList.remove("hidden"); }
  printAviso(r);
}
// Sem "async" aqui: senão esta janela responderia, vazia, às mensagens das outras
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "PRINT_ATALHO" && msg.r) printDoAtalho(msg.r);
});

els.btnCaptureNow.addEventListener("click", async () => {
  const store = await chrome.storage.local.get(["currentView"]);
  const tab = await getTargetStudyTab(store.currentView);
  if (!tab || !tab.id) {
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
    showToast("Recarregue a aba do Gran/Tec após atualizar a extensão.");
  }
});

els.btnSaveOnly.addEventListener("click", async () => {
  const store = await chrome.storage.local.get(["currentView"]);
  const tab = await getTargetStudyTab(store.currentView);
  if (!tab || !tab.id) {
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
  const store = await chrome.storage.local.get(["currentView"]);
  const tab = await getTargetStudyTab(store.currentView);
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
  const res = await chrome.storage.local.get(["history", "pendingQueue", "solvedIndexMeta"]);
  const text = JSON.stringify({ exportedAt: new Date().toISOString(), ...res }, null, 2);
  await navigator.clipboard.writeText(text);
  showToast("JSON copiado para a área de transferência!");
});

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === "local") loadState();
});

loadState().then(async () => {
  pingActiveStudyTab();
  try {
    const st = await chrome.storage.local.get(["solvedIndexMeta", "history"]);
    const cnt = Number(st.solvedIndexMeta && st.solvedIndexMeta.count) || 0;
    const histLen = Array.isArray(st.history) ? st.history.length : 0;
    const lastSync = Number(st.solvedIndexMeta && st.solvedIndexMeta.lastSyncTs) || 0;
    if (cnt === 0 || histLen === 0 || Date.now() - lastSync > 2 * 60 * 1000) {
      chrome.runtime.sendMessage({ type: "SYNC_SOLVED_INDEX", force: cnt === 0 || histLen === 0 }).catch(() => {});
    }
  } catch (_) {}
});
