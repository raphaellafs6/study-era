/* Observador 100% passivo (ISOLATED world)
   - NUNCA injeta elementos, estilos ou scripts na página
   - NUNCA faz requisições HTTP para o Gran ou para o Tec
   - NUNCA simula cliques, navegação ou preenchimento
   - Só lê o HTML já renderizado depois que a própria usuária responde à questão */
(function () {
  const root = globalThis.__StudyEraExt;
  if (!root || !root.common) return;
  const C = root.common;

  const host = (location.hostname || "").toLowerCase();
  const platform = host.includes("grancursosonline")
    ? "gran"
    : host.includes("tecconcursos")
      ? "tec"
      : null;

  if (!platform) return;

  let enabled = false;
  let lastSentMap = new Map(); // sourceId -> timestamp (evita duplicatas no mesmo clique)
  const lastClickedLetterByCard = new WeakMap();
  let cardInfoCache = new WeakMap();
  let lastActiveCard = null;
  let activeWatcher = null;
  let lastReportedSignature = "";
  let viewScanTimer = null;
  let lastScrollCheckTs = 0;
  let passiveDomObserver = null;

  function detectPageOffset(totalCards) {
    // 1) Tenta ler ?page=N ou ?pagina=N da URL
    try {
      const sp = new URLSearchParams(location.search || "");
      const p = Number(sp.get("page") || sp.get("pagina") || sp.get("p") || 0);
      if (p > 1 && totalCards > 0) return (p - 1) * totalCards;
    } catch (_) {}

    // 2) Fallback: botão/item ativo de paginação no Gran/Tec
    try {
      const activePageEl = document.querySelector(
        ".pagination .active, [class*='pagination'] [aria-current='page'], [class*='pagination'] [class*='active'], nav[aria-label*='pagin'] [aria-current='page']"
      );
      if (activePageEl) {
        const m = C.cleanText(activePageEl).trim().match(/^(\d{1,4})$/);
        if (m) {
          const p = Number(m[1]);
          if (p > 1 && totalCards > 0) return (p - 1) * totalCards;
        }
      }
    } catch (_) {}

    return 0;
  }

  function inspectCard(card) {
    if (!card) return null;
    const cached = cardInfoCache.get(card);
    if (cached && cached.url === location.href && (cached.sourceId || cached.stemHash)) {
      return cached.info;
    }
    let info = null;
    if (platform === "gran" && typeof root.inspectGranCard === "function") {
      info = root.inspectGranCard(card, location.href);
    } else if (platform === "tec" && typeof root.inspectTecCard === "function") {
      info = root.inspectTecCard(card, location.href);
    }
    if (info && (info.sourceId || info.stemHash)) {
      cardInfoCache.set(card, { url: location.href, sourceId: info.sourceId, stemHash: info.stemHash, info });
    }
    return info;
  }

  function scanPageQuestions() {
    const cards = findAllRealQuestionCards();
    if (!cards.length) return { active: null, activeNum: 0, pageQuestions: [] };

    const vh = window.innerHeight || 800;
    const pageOffset = detectPageOffset(cards.length);
    let bestIdx = 0;
    let bestScore = -1;
    const pageQuestions = [];

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const info = inspectCard(card);
      const rect = card.getBoundingClientRect ? card.getBoundingClientRect() : null;
      let score = 0;
      if (rect) {
        const visibleTop = Math.max(0, rect.top);
        const visibleBottom = Math.min(vh, rect.bottom);
        score = Math.max(0, visibleBottom - visibleTop);
      }
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
      if (info) {
        const num = info.displayNum > 0 ? info.displayNum : pageOffset + i + 1;
        pageQuestions.push({
          num,
          platform: info.platform,
          sourceId: info.sourceId,
          stemHash: info.stemHash
        });
      }
    }

    const activeCard = cards[bestIdx] || cards[0];
    const activeInfo = inspectCard(activeCard);
    const activeNum =
      activeInfo && activeInfo.displayNum > 0 ? activeInfo.displayNum : pageOffset + bestIdx + 1;
    return {
      active: activeInfo ? Object.assign({ pageNum: activeNum }, activeInfo) : null,
      activeNum,
      pageQuestions
    };
  }

  function reportCurrentVisibleQuestion(force) {
    if (!enabled) return;
    if (document.visibilityState === "hidden" && !force) return;
    if (force) cardInfoCache = new WeakMap();
    const snap = scanPageQuestions();
    const activeKey = snap.active
      ? `${snap.activeNum}:${snap.active.platform}:${snap.active.sourceId}:${snap.active.stemHash}`
      : "";
    const pageKey = snap.pageQuestions.map((q) => `${q.num}:${q.sourceId}`).join("|");
    const nextSig = `${activeKey}##${pageKey}`;

    if (!force && nextSig === lastReportedSignature) return;
    lastReportedSignature = nextSig;
    try {
      chrome.runtime.sendMessage({
        type: "CURRENT_QUESTION_VIEW",
        data: snap.active,
        pageQuestions: snap.pageQuestions,
        activeNum: snap.activeNum
      });
    } catch (_) {}
  }

  function scheduleViewScan(delayMs = 100, force = false) {
    if (!enabled) return;
    if (viewScanTimer) clearTimeout(viewScanTimer);
    viewScanTimer = setTimeout(() => {
      viewScanTimer = null;
      reportCurrentVisibleQuestion(force);
    }, delayMs);
  }

  function onFastScroll() {
    if (!enabled) return;
    const now = Date.now();
    if (now - lastScrollCheckTs >= 85) {
      lastScrollCheckTs = now;
      reportCurrentVisibleQuestion(false);
    } else {
      scheduleViewScan(90, false);
    }
  }

  function startPassiveViewTracking() {
    if (!enabled || platform === "tec") return;
    if (!passiveDomObserver && document.body) {
      try {
        passiveDomObserver = new MutationObserver(() => {
          cardInfoCache = new WeakMap();
          scheduleViewScan(180, false);
        });
        passiveDomObserver.observe(document.body, {
          childList: true,
          subtree: true
        });
      } catch (_) {}
    }
    reportCurrentVisibleQuestion(true);
    scheduleViewScan(250, true);
  }

  function stopPassiveViewTracking() {
    if (viewScanTimer) {
      clearTimeout(viewScanTimer);
      viewScanTimer = null;
    }
    if (passiveDomObserver) {
      try { passiveDomObserver.disconnect(); } catch (_) {}
      passiveDomObserver = null;
    }
    lastReportedSignature = "";
  }

  function loadEnabled() {
    try {
      chrome.storage.local.get(["settings"], (res) => {
        enabled = Boolean(res && res.settings && res.settings.enabled);
        if (enabled) startPassiveViewTracking();
        else stopPassiveViewTracking();
      });
    } catch (_) {}
  }

  loadEnabled();

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.settings && changes.settings.newValue) {
        enabled = Boolean(changes.settings.newValue.enabled);
        if (enabled) startPassiveViewTracking();
        else stopPassiveViewTracking();
      }
    });
  } catch (_) {}

  window.addEventListener("scroll", onFastScroll, { passive: true });
  window.addEventListener("hashchange", () => scheduleViewScan(120, true), { passive: true });
  window.addEventListener("popstate", () => scheduleViewScan(120, true), { passive: true });
  window.addEventListener("focus", () => reportCurrentVisibleQuestion(true), { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") reportCurrentVisibleQuestion(true);
  });

  function parseCard(card, extraOpts) {
    const remembered = card ? lastClickedLetterByCard.get(card) || "" : "";
    const opts = Object.assign({ url: location.href, lastClickedLetter: remembered }, extraOpts || {});
    return platform === "gran" ? root.parseGran(card, opts) : root.parseTec(card, opts);
  }

  function inferClickedOptionLetter(target) {
    if (!target || target.nodeType !== 1) return "";
    const optEl = target.closest(
      ".ds-question__body__options__option, .questao-enunciado-alternativa, label, li, [class*='alternativ'], [class*='option'], [role='radio']"
    );
    if (!optEl) return "";
    const granLabel = optEl.querySelector(".ds-question__body__options__option__label, [class*='option__label']");
    if (granLabel) {
      const gl = C.cleanText(granLabel);
      if (/^[A-E]$/i.test(gl)) return gl.toUpperCase();
    }
    const txt = C.cleanText(optEl);
    if (!txt || txt.length > 1500) return "";
    const n = C.norm(txt);
    if (n === "certo" || n.startsWith("certo ")) return "Certo";
    if (n === "errado" || n.startsWith("errado ")) return "Errado";
    const m = txt.match(/^\(?([A-E])\)?(?:\s|[\.\)\-:]|$)/i);
    if (m) return m[1].toUpperCase();
    const forAttr = optEl.getAttribute("for") || "";
    const fm = forAttr.match(/alternativa-(\d)/i);
    if (fm) return String.fromCharCode(65 + Number(fm[1]));
    return "";
  }

  function tryEmit(card, isManual) {
    const parsed = parseCard(card);
    if (!parsed) return false;

    const dedupKey = `${parsed.platform}:${parsed.sourceId}:${parsed.correct ? 1 : 0}:${parsed.marked}`;
    const prevTs = lastSentMap.get(dedupKey) || 0;
    if (!isManual && Date.now() - prevTs < 12000) {
      return true; // Já capturado nesta tentativa
    }
    lastSentMap.set(dedupKey, Date.now());
    if (lastSentMap.size > 80) {
      const oldest = lastSentMap.keys().next().value;
      lastSentMap.delete(oldest);
    }

    try {
      chrome.runtime.sendMessage({
        type: "QUESTION_ANSWERED",
        data: parsed,
        manual: Boolean(isManual)
      });
    } catch (_) {}
    return true;
  }

  function watchForAnswerFeedback(card) {
    if (activeWatcher) {
      activeWatcher.stop();
      activeWatcher = null;
    }

    let finished = false;
    const timers = [];
    let obs = null;

    function stop() {
      if (finished) return;
      finished = true;
      timers.forEach((t) => clearTimeout(t));
      if (obs) {
        try { obs.disconnect(); } catch (_) {}
        obs = null;
      }
      activeWatcher = null;
    }

    function check() {
      if (finished) return;
      if (tryEmit(card, false)) {
        stop();
      }
    }

    try {
      obs = new MutationObserver(() => check());
      obs.observe(card || document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "aria-checked"]
      });
    } catch (_) {}

    // Verificações espaçadas leves como rede de segurança (encerra sozinho em 6s)
    [350, 900, 1800, 3200, 5000].forEach((ms) => {
      timers.push(setTimeout(check, ms));
    });
    timers.push(setTimeout(stop, 6200));

    activeWatcher = { stop };
  }

  // Listener passivo de clique (não altera nada, não bloqueia nada)
  document.addEventListener(
    "click",
    (ev) => {
      if (!enabled) return;
      const target = ev.target;
      if (!target || target.nodeType !== 1) return;

      const card = C.findQuestionCardFromTrigger(target, document);
      if (card) lastActiveCard = card;

      const clickedLetter = inferClickedOptionLetter(target);
      if (clickedLetter && card) {
        lastClickedLetterByCard.set(card, clickedLetter);
      }

      if (C.isRespondButton(target)) {
        watchForAnswerFeedback(card || document.body);
      }
    },
    { capture: true, passive: true }
  );

  // Suporte a quem responde apertando Enter no teclado
  document.addEventListener(
    "keydown",
    (ev) => {
      if (!enabled) return;
      if (ev.key !== "Enter") return;
      const tag = (ev.target && ev.target.tagName) || "";
      if (tag === "TEXTAREA" || tag === "INPUT" && ev.target.type === "text") return;
      const card = lastActiveCard || C.findQuestionCardFromTrigger(ev.target, document);
      watchForAnswerFeedback(card || document.body);
    },
    { capture: true, passive: true }
  );

  function findAllRealQuestionCards() {
    const cards = [];
    const seen = new Set();
    const addCard = (el) => {
      if (!el || seen.has(el)) return;
      seen.add(el);
      cards.push(el);
    };
    if (platform === "gran") {
      // 1) Raiz .ds-question que realmente contém enunciado ou alternativas
      document.querySelectorAll(".ds-question").forEach((el) => {
        if (el.querySelector(".ds-question__body__statement, .ds-question__body__options")) {
          addCard(el);
        }
      });
      // 2) Fallback: sobe a partir de cada .ds-question__body__statement até o container do card
      if (!cards.length) {
        document.querySelectorAll(".ds-question__body__statement").forEach((stmt) => {
          const body = stmt.closest(".ds-question__body");
          const card = (body && body.parentElement) || stmt.parentElement;
          if (card && card !== document.body) addCard(card);
        });
      }
    } else if (platform === "tec") {
      document.querySelectorAll(".questao, .questao-card").forEach((el) => {
        if (el.querySelector(".questao-enunciado-texto, .questao-enunciado-alternativa")) addCard(el);
      });
      if (!cards.length) {
        document.querySelectorAll(".questao-enunciado-texto").forEach((st) => {
          const card = st.closest("section, article, div") || document.body;
          addCard(card);
        });
      }
    }
    return cards;
  }

  function findVisibleQuestionCard(requireAnswered) {
    const cards = findAllRealQuestionCards();
    if (!cards.length) return null;
    const vh = window.innerHeight || 800;
    let best = null;
    let bestScore = -1;
    cards.forEach((card) => {
      if (requireAnswered && !parseCard(card)) return;
      const rect = card.getBoundingClientRect ? card.getBoundingClientRect() : null;
      let score = 0;
      if (rect) {
        const visibleTop = Math.max(0, rect.top);
        const visibleBottom = Math.min(vh, rect.bottom);
        score = Math.max(0, visibleBottom - visibleTop);
      }
      if (score > bestScore) {
        bestScore = score;
        best = card;
      }
    });
    return best || (requireAnswered ? null : cards[0]);
  }

  function findBestAnsweredCard() {
    const visibleAnswered = findVisibleQuestionCard(true);
    if (visibleAnswered) return visibleAnswered;
    if (lastActiveCard && document.contains(lastActiveCard)) {
      const rootCard = lastActiveCard.closest ? lastActiveCard.closest(".ds-question, .questao") || lastActiveCard : lastActiveCard;
      if (parseCard(rootCard)) return rootCard;
    }
    return findVisibleQuestionCard(false);
  }

  /* Onde a questão está na tela. Só mede: não rola, não clica e não muda nada na página. */
  function measurePrintArea() {
    const card = findVisibleQuestionCard(false);
    if (!card) return { ok: false, error: "Não encontrei uma questão na tela agora." };
    const r = card.getBoundingClientRect();
    let bottom = 0;
    card.querySelectorAll(
      ".ds-question__body__options, .ds-question__body__actions__feedback, .questao-enunciado-alternativa, .questao-enunciado-resolucao"
    ).forEach((el) => {
      const b = el.getBoundingClientRect();
      if (b.height > 0) bottom = Math.max(bottom, b.bottom);
    });
    // Comentários e fórum abaixo da questão ficam de fora
    bottom = bottom > r.top ? Math.min(r.bottom, bottom + 6) : r.bottom;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(0, r.left);
    const right = Math.min(document.documentElement.clientWidth || vw, r.right);
    // Cabeçalho fixo do site por cima da questão não conta como parte visível
    const livre = (y) => {
      let n = 0;
      [0.2, 0.5, 0.8].forEach((f) => {
        const el = document.elementFromPoint(left + (right - left) * f, y);
        if (el && card.contains(el)) n++;
      });
      return n >= 2;
    };
    let a = Math.max(0, r.top);
    let b = Math.min(vh, bottom);
    const a0 = a;
    const b0 = b;
    while (a < b && !livre(Math.min(a + 1, vh - 1))) a += 3;
    while (b > a && !livre(Math.max(b - 2, 0))) b -= 3;
    if (b - a < 40) { a = a0; b = b0; }
    if (b - a < 40 || right - left < 80) return { ok: false, error: "Deixe a questão aparecendo na tela e tente de novo." };
    const info = inspectCard(card) || {};
    return {
      ok: true,
      key: `${platform}:${info.sourceId || info.stemHash || location.href}`,
      left, width: right - left, top: r.top, height: bottom - r.top, from: a, to: b, vw, vh
    };
  }

  // Mensagens vindas exclusivamente da extensão
  try {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "MANUAL_CAPTURE") {
        const card = findBestAnsweredCard();
        const parsed = card ? parseCard(card) : null;
        if (parsed) {
          tryEmit(card, true);
          sendResponse({ ok: true, data: parsed });
        } else {
          sendResponse({
            ok: false,
            error: "Não encontrei uma questão já respondida visível nesta tela. Responda a questão primeiro e tente novamente."
          });
        }
        return true;
      }
      if (msg.type === "SAVE_UNANSWERED") {
        const card = findVisibleQuestionCard(false);
        const parsed = card ? parseCard(card, { allowUnanswered: true }) : null;
        if (parsed) {
          try {
            chrome.runtime.sendMessage({ type: "QUESTION_ANSWERED", data: parsed, manual: true });
          } catch (_) {}
          sendResponse({ ok: true, data: parsed });
        } else {
          sendResponse({ ok: false, error: "Não encontrei uma questão com alternativas visível na tela agora." });
        }
        return true;
      }
      if (msg.type === "PRINT_AREA") {
        sendResponse(measurePrintArea());
        return true;
      }
      if (msg.type === "PRINT_COPY") {
        // Atalho do teclado: o foco está na página, então a cópia sai daqui (nada é colocado na página)
        (async () => {
          const bin = atob(String(msg.png).split(",")[1]);
          const buf = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
          await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([buf], { type: "image/png" }) })]);
        })().then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, error: String(e && e.message) }));
        return true;
      }
      if (msg.type === "GET_DIAGNOSTIC") {
        const card = findVisibleQuestionCard(false) || findBestAnsweredCard() || document.body;
        sendResponse({
          ok: true,
          platform,
          snapshot: C.buildDiagnosticSnapshot(card)
        });
        return true;
      }
      if (msg.type === "PING_CURRENT_VIEW") {
        reportCurrentVisibleQuestion(true);
        sendResponse({ ok: true });
        return true;
      }
    });
  } catch (_) {}
})();
