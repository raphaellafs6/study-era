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
  let lastActiveCard = null;
  let activeWatcher = null;

  function loadEnabled() {
    try {
      chrome.storage.local.get(["settings"], (res) => {
        enabled = Boolean(res && res.settings && res.settings.enabled);
      });
    } catch (_) {}
  }

  loadEnabled();

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.settings && changes.settings.newValue) {
        enabled = Boolean(changes.settings.newValue.enabled);
      }
    });
  } catch (_) {}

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

  // Mensagens vindas exclusivamente do popup da extensão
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
      if (msg.type === "GET_DIAGNOSTIC") {
        const card = findVisibleQuestionCard(false) || findBestAnsweredCard() || document.body;
        sendResponse({
          ok: true,
          platform,
          snapshot: C.buildDiagnosticSnapshot(card)
        });
        return true;
      }
    });
  } catch (_) {}
})();
