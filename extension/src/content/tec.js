/* Parser 100% passivo para Tec Concursos (tecconcursos.com.br) */
(function () {
  const root = (globalThis.__StudyEraExt = globalThis.__StudyEraExt || {});
  const C = root.common || (typeof require === "function" ? require("./common.js") : null);

  function extractSourceId(card, url) {
    const idEl = card.querySelector(".id-questao, [class*='id-questao'], [class*='questao-cabecalho-numero']");
    if (idEl) {
      const m = C.cleanText(idEl).match(/(\d{4,10})/);
      if (m) return m[1];
    }
    const u = String(url || (typeof location !== "undefined" ? location.href : ""));
    const um = u.match(/\/questoes\/(\d{4,10})/i);
    if (um) return um[1];
    return "";
  }

  function extractMeta(card) {
    let rawSubj = "";
    let rawTopic = "";

    const subjEl = card.querySelector(
      ".questao-cabecalho-informacoes-materia, [class*='informacoes-materia'], a[href*='/materias/']"
    );
    const topicEl = card.querySelector(
      ".questao-cabecalho-informacoes-assunto, [class*='informacoes-assunto'], a[href*='/assuntos/']"
    );
    if (subjEl) rawSubj = C.cleanText(subjEl).replace(/^(?:matéria|materia)\s*[:\-–]\s*/i, "");
    if (topicEl) rawTopic = C.cleanText(topicEl).replace(/^(?:assunto)\s*[:\-–]\s*/i, "");

    const headerEl = card.querySelector(".questao-cabecalho, [class*='questao-cabecalho'], header") || card;
    const headerTxt = C.cleanText(headerEl).slice(0, 600);

    if (!rawSubj) {
      const sm = headerTxt.match(/(?:Matéria|Materia)\s*[:\-–]\s*([^\n|•·]{2,80})/i);
      if (sm) rawSubj = sm[1].trim();
    }
    if (!rawTopic) {
      const tm = headerTxt.match(/(?:Assunto)\s*[:\-–]\s*([^\n|•·]{2,140})/i);
      if (tm) rawTopic = tm[1].trim();
    }

    const meta = C.extractHeaderMeta(headerTxt);
    const bancaEl = card.querySelector(".questao-cabecalho-informacoes-banca, [class*='informacoes-banca'], a[href*='/bancas/']");
    if (bancaEl && !meta.banca) {
      const bt = C.cleanText(bancaEl);
      const bm = bt.match(/^([^\-\/\n(]{2,40})/);
      if (bm) meta.banca = bm[1].trim();
    }
    const orgaoEl = card.querySelector(".questao-cabecalho-informacoes-orgao, [class*='informacoes-orgao']");
    if (orgaoEl && !meta.orgao) {
      meta.orgao = C.cleanText(orgaoEl).slice(0, 90);
    }

    return { rawSubj, rawTopic, banca: meta.banca, ano: meta.ano, orgao: meta.orgao };
  }

  function extractAssociatedText(card) {
    const assoc = card.querySelector(".questao-enunciado-texto-associado, [class*='texto-associado']");
    if (assoc && C.isVisible(assoc)) {
      const at = C.cleanText(assoc);
      if (at && (at.length > 20 || at.includes("[[IMG:") || at.includes("[[TABLE]]"))) return at;
    }
    return "";
  }

  function extractStem(card) {
    const main = card.querySelector(".questao-enunciado-texto, [class*='enunciado-texto'], .questao-enunciado > p");
    if (!main) return "";
    if (typeof main.cloneNode === "function") {
      const clone = main.cloneNode(true);
      clone.querySelectorAll(".questao-enunciado-texto-associado, [class*='texto-associado'], button").forEach((el) => el.remove());
      return C.cleanText(clone);
    }
    return C.cleanText(main);
  }

  function extractAlternatives(card) {
    let items = Array.from(card.querySelectorAll(".questao-enunciado-alternativa"));
    if (items.length < 2) {
      items = Array.from(card.querySelectorAll("[class*='enunciado-alternativa']")).filter(
        (el) => !/alternativa-(?:texto|letra|marcacao|radio|botao|conteudo)/i.test(el.className || "")
      );
    }
    // Remove filhos aninhados caso um container pai já esteja na lista
    items = items.filter((el) => !items.some((other) => other !== el && other.contains(el)));

    if (items.length < 2) {
      const labels = Array.from(card.querySelectorAll("label[for^='alternativa-']"));
      if (labels.length >= 2) {
        items = labels.map((l) => l.closest("li, div") || l);
      }
    }

    const opts = [];
    let markedIdx = -1;
    let correctIdx = -1;

    items.forEach((item) => {
      const textEl = item.querySelector(".questao-enunciado-alternativa-texto, [class*='alternativa-texto']");
      let txt = C.cleanText(textEl || item);
      txt = txt.replace(/^\(?[A-E]\)?[\.\)\-:\s]+/i, "").trim();
      if (!txt || /^[A-E]$/i.test(txt)) return;
      const i = opts.length;
      opts.push(txt);

      const cls = C.norm(item.className || "");
      const radio = item.querySelector("input[type='radio']");
      const isChecked =
        (radio && radio.checked) ||
        /\b(selecionad|marcad|checked|selected|errou|errada)\b/.test(cls);
      const isCorrect =
        /\b(corret|gabarit|certa|acertou)\b/.test(cls) && !/\b(incorret)\b/.test(cls);

      if (isChecked) markedIdx = i;
      if (isCorrect) correctIdx = i;
    });

    return { opts, markedIdx, correctIdx };
  }

  function extractFeedback(card, opts, correctIdxFromOpts, markedIdxFromOpts) {
    let correct = null;
    let gab = "";
    let feedbackText = "";

    const rightEl = card.querySelector(
      ".questao-enunciado-resolucao-acertou, [class*='resolucao-acertou'], [class*='acertou']"
    );
    const wrongEl = card.querySelector(
      ".questao-enunciado-resolucao-errou, [class*='resolucao-errou'], [class*='errou']"
    );
    const resEl =
      wrongEl ||
      rightEl ||
      card.querySelector(".questao-enunciado-resolucao, [class*='questao-resolucao'], [class*='gabarito']");

    if (wrongEl && C.isVisible(wrongEl)) {
      correct = false;
      feedbackText = C.cleanText(wrongEl);
    } else if (rightEl && C.isVisible(rightEl)) {
      correct = true;
      feedbackText = C.cleanText(rightEl);
    } else if (resEl && C.isVisible(resEl)) {
      feedbackText = C.cleanText(resEl);
      correct = C.detectResultFromFeedbackText(feedbackText);
    }

    if (feedbackText) {
      gab = C.extractAnswerLetterFromFeedback(feedbackText, opts);
    }

    if (correct === null || !gab) {
      const fullTxt = C.cleanText(card);
      if (correct === null) correct = C.detectResultFromFeedbackText(fullTxt);
      if (!gab) gab = C.extractAnswerLetterFromFeedback(fullTxt, opts);
    }

    let ans = gab ? C.letterToIndex(gab, opts) : correctIdxFromOpts;
    if (!gab && ans >= 0) gab = C.indexToLetter(ans, opts);

    if (correct === null && correctIdxFromOpts >= 0 && markedIdxFromOpts >= 0) {
      correct = correctIdxFromOpts === markedIdxFromOpts;
    }

    return { correct, gab, ans, feedbackText };
  }

  function parseTec(card, optsArg) {
    const target = card || document.body;
    const url = (optsArg && optsArg.url) || (typeof location !== "undefined" ? location.href : "");
    const rememberedLetter = (optsArg && optsArg.lastClickedLetter) || "";
    const allowUnanswered = Boolean(optsArg && optsArg.allowUnanswered);

    const { opts, markedIdx: domMarkedIdx, correctIdx } = extractAlternatives(target);
    const { correct, gab, ans, feedbackText } = extractFeedback(target, opts, correctIdx, domMarkedIdx);

    if (correct === null && !allowUnanswered) return null;

    let q = extractStem(target);
    const assocText = extractAssociatedText(target);
    if (assocText && q.startsWith(assocText)) q = q.slice(assocText.length).trim();
    q = q.replace(/^(?:aten[cç][aã]o\s*:\s*leia\s+o\s+texto[^\n]*\n+|texto\s+associado\s*\n+)+/i, "").trim();
    if (allowUnanswered && (!q || opts.length < 2)) return null;

    let markedIdx = domMarkedIdx;
    if (markedIdx < 0 && rememberedLetter) {
      markedIdx = C.letterToIndex(rememberedLetter, opts);
    }
    if (markedIdx < 0 && correct === true && ans >= 0) {
      markedIdx = ans;
    }
    const marked = markedIdx >= 0 ? C.indexToLetter(markedIdx, opts) : rememberedLetter || "";

    const sourceId = extractSourceId(target, url) || "h_" + C.simpleHash(q.slice(0, 140));
    const stemHash = C.computeStemHash ? C.computeStemHash(q) : "";
    const meta = extractMeta(target);

    return {
      platform: "tec",
      sourceId: String(sourceId),
      stemHash,
      url,
      date: C.getTodayLocalISO(),
      ts: Date.now(),
      correct: correct === null ? false : Boolean(correct),
      savedOnly: allowUnanswered,
      doubt: false,
      rawSubj: meta.rawSubj,
      rawTopic: meta.rawTopic,
      banca: meta.banca,
      ano: meta.ano,
      orgao: meta.orgao,
      assocText,
      q,
      opts,
      ans: ans >= 0 ? ans : -1,
      gab,
      marked,
      markedIdx,
      exp: feedbackText ? feedbackText.slice(0, 350) : ""
    };
  }

  function inspectTecCard(card, urlArg) {
    const target = card || document.body;
    const url = urlArg || (typeof location !== "undefined" ? location.href : "");
    const q = extractStem(target);
    const sourceId = extractSourceId(target, url) || (q ? "h_" + C.simpleHash(q.slice(0, 140)) : "");
    const stemHash = C.computeStemHash ? C.computeStemHash(q) : "";
    if (!sourceId && !stemHash) return null;
    const meta = extractMeta(target);
    return {
      platform: "tec",
      sourceId: String(sourceId),
      stemHash,
      stemPreview: q ? q.replace(/\s+/g, " ").slice(0, 110) : "",
      rawSubj: meta.rawSubj,
      rawTopic: meta.rawTopic,
      banca: meta.banca,
      ano: meta.ano
    };
  }

  root.parseTec = parseTec;
  root.inspectTecCard = inspectTecCard;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { parseTec, inspectTecCard };
  }
})();
