/* Parser 100% passivo calibrado para Gran Questões (questoes.grancursosonline.com.br) */
(function () {
  const root = (globalThis.__StudyEraExt = globalThis.__StudyEraExt || {});
  const C = root.common || (typeof require === "function" ? require("./common.js") : null);

  function stripOptionPrefix(text, letter) {
    let t = String(text || "").trim();
    if (letter && letter.length === 1) {
      const re = new RegExp(`^\\(?${letter}\\)?[\\.)\\-:\\s]+`, "i");
      t = t.replace(re, "").trim();
    } else {
      t = t.replace(/^\(?([A-E])\)?[\.\)\-:\s]+/i, "").trim();
    }
    return t;
  }

  function getHeaderRoot(card) {
    return (
      card.querySelector(".ds-question__header") ||
      card.querySelector("[class*='ds-question__header']") ||
      card.querySelector("header") ||
      card
    );
  }

  function readHeaderText(header) {
    const pieces = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        const t = String(node.nodeValue || "").trim();
        if (t) pieces.push(t);
        return;
      }
      if (node.nodeType !== 1) return;
      if (node.tagName === "SCRIPT" || node.tagName === "STYLE" || node.tagName === "SVG") return;
      for (let i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i]);
    };
    walk(header);
    return pieces.join(" · ");
  }

  function extractSourceId(card, url) {
    const attrId =
      card.getAttribute("data-question-id") ||
      card.getAttribute("data-questao-id") ||
      card.getAttribute("data-id") ||
      "";
    if (/^\d{4,10}$/.test(attrId)) return attrId;

    const header = getHeaderRoot(card);
    const idEl = header.querySelector(
      "[class*='question-id'], [class*='questao-id'], [class*='codigo'], [class*='code']"
    );
    if (idEl) {
      const im = C.cleanText(idEl).match(/Q?#?(\d{4,9})(?!\d)/i);
      if (im) return im[1];
    }
    const headerText = readHeaderText(header).slice(0, 500);
    const m =
      headerText.match(/\bQ(\d{4,9})(?!\d)/i) ||
      headerText.match(/#(\d{4,9})(?!\d)/) ||
      headerText.match(/\b(\d{6,9})\b/);
    if (m) return m[1];

    const u = String(url || (typeof location !== "undefined" ? location.href : ""));
    const um = u.match(/(?:questoes|codigo|id)[\/=](\d{4,10})/i);
    if (um) return um[1];

    return "";
  }

  const KNOWN_SUBJ_PATTERNS = [
    [/l[ií]ngua\s+portuguesa|portugu[eê]s/i, "Língua Portuguesa"],
    [/matem[aá]tica|racioc[ií]nio\s+l[oó]gico/i, "Matemática"],
    [/no[çc][oõ]es\s+de\s+inform[aá]tica|inform[aá]tica/i, "Informática"],
    [/reda[çc][aã]o\s+oficial/i, "Redação Oficial"],
    [/administra[çc][aã]o\s+p[uú]blica|administra[çc][aã]o\s+geral|no[çc][oõ]es\s+de\s+administra[çc][aã]o/i, "Administração Pública"],
    [/direito\s+administrativo/i, "Direito Administrativo"],
    [/direito\s+constitucional/i, "Direito Constitucional"],
    [/arquivologia/i, "Arquivologia"],
    [/legisla[çc][aã]o/i, "Legislação"],
    [/[eé]tica\s+no\s+servi[çc]o\s+p[uú]blico|[eé]tica/i, "Ética"]
  ];

  function extractHeaderInfo(card) {
    const header = getHeaderRoot(card);
    // Se caiu no card inteiro (sem __header dedicado), pega só a parte anterior ao __body
    let rawHeader = "";
    if (header !== card) {
      rawHeader = readHeaderText(header).slice(0, 450);
    } else {
      const bodyEl = card.querySelector(".ds-question__body, [class*='ds-question__body']");
      if (bodyEl) {
        const parts = [];
        for (let i = 0; i < card.childNodes.length; i++) {
          const ch = card.childNodes[i];
          if (ch === bodyEl || (ch.contains && ch.contains(bodyEl))) break;
          const t = C.cleanText(ch);
          if (t) parts.push(t);
        }
        rawHeader = parts.join(" · ").slice(0, 450);
      } else {
        rawHeader = C.cleanText(card).slice(0, 450);
      }
    }

    let rawSubj = "";
    let rawTopic = "";

    // 1) Seletores explícitos de disciplina/assunto no cabeçalho
    const subjEl = header.querySelector("a[href*='disciplina'], [class*='disciplin'], [class*='subject'], [class*='matter']");
    const topicEl = header.querySelector("a[href*='assunto'], [class*='assunt'], [class*='topic']");
    if (subjEl) rawSubj = C.cleanText(subjEl).replace(/^(?:disciplina|matéria|materia)\s*[:\-–]\s*/i, "");
    if (topicEl) rawTopic = C.cleanText(topicEl).replace(/^(?:assunto|tópico|topico)\s*[:\-–]\s*/i, "");

    // 2) Links / breadcrumbs dentro do cabeçalho do Gran (ex: "Q123456 · Língua Portuguesa > Pontuação > Vírgula")
    if (!rawSubj || !rawTopic) {
      const crumbs = [];
      const seen = new Set();
      header.querySelectorAll("a, [class*='breadcrumb'] span, [class*='tag'], [class*='chip']").forEach((el) => {
        const t = C.cleanText(el).replace(/\s+/g, " ");
        if (!t || t.length < 2 || t.length > 100) return;
        if (/^Q?\d{4,}$/i.test(t) || /^\d{4}$/.test(t)) return;
        const k = C.norm(t);
        if (seen.has(k) || /^(inicio|home|questoes|filtro|filtros|simulados?|texto associado|comentar|favoritar|anotar|imprimir|estatisticas)$/.test(k)) return;
        seen.add(k);
        crumbs.push(t);
      });
      if (!rawSubj && crumbs.length) {
        // Prioriza item que bata com nome de disciplina conhecida
        const knownIdx = crumbs.findIndex((c) => KNOWN_SUBJ_PATTERNS.some(([re]) => re.test(c)));
        if (knownIdx >= 0) {
          rawSubj = crumbs[knownIdx];
          if (!rawTopic && crumbs[knownIdx + 1]) {
            rawTopic = crumbs.slice(knownIdx + 1, knownIdx + 3).join(" > ").slice(0, 140);
          }
        } else {
          rawSubj = crumbs[0];
          if (!rawTopic && crumbs[1]) rawTopic = crumbs.slice(1, 3).join(" > ").slice(0, 140);
        }
      } else if (rawSubj && !rawTopic && crumbs.length > 1) {
        const idx = crumbs.findIndex((c) => C.norm(c) === C.norm(rawSubj));
        if (idx >= 0 && crumbs[idx + 1]) rawTopic = crumbs.slice(idx + 1, idx + 3).join(" > ").slice(0, 140);
      }
    }

    // 3) Padrão textual direto no cabeçalho (ex.: "Língua Portuguesa > Pontuação" ou "Disciplina: Língua Portuguesa")
    if (!rawSubj) {
      const dm = rawHeader.match(/(?:Disciplina|Matéria|Materia)\s*[:\-–]\s*([^\n|•·>]{2,80})/i);
      if (dm) rawSubj = dm[1].trim();
    }
    if (!rawSubj) {
      for (const [re, label] of KNOWN_SUBJ_PATTERNS) {
        const m = rawHeader.match(re);
        if (m) {
          rawSubj = label;
          // Tenta capturar o assunto logo após "Língua Portuguesa > Assunto" ou "Língua Portuguesa - Assunto"
          if (!rawTopic) {
            const after = rawHeader.slice(m.index + m[0].length);
            const tm = after.match(/^\s*(?:>|\/|»|·|•|\-|–|\|)\s*([^\n|•·]{3,120})/);
            if (tm && !/^(?:ano|banca|orgao|órgão|prova|q\d)/i.test(tm[1].trim())) {
              rawTopic = tm[1].trim();
            }
          }
          break;
        }
      }
    }
    if (!rawTopic) {
      const am = rawHeader.match(/(?:Assunto|Tópico|Topico)\s*[:\-–]\s*([^\n|•·]{2,120})/i);
      if (am) rawTopic = am[1].trim();
    }

    const meta = C.extractHeaderMeta(rawHeader);
    return {
      rawSubj: rawSubj.trim(),
      rawTopic: rawTopic.trim(),
      rawHeader: rawHeader.replace(/\s+/g, " ").trim().slice(0, 260),
      banca: meta.banca,
      ano: meta.ano,
      orgao: meta.orgao
    };
  }

  function extractAlternatives(card) {
    // 1) Seletor canônico atual do Gran Questões: .ds-question__body__options__option
    let nodes = Array.from(card.querySelectorAll(".ds-question__body__options__option"));

    // 2) Fallbacks genéricos caso o Gran mude o nome da classe
    if (nodes.length < 2) {
      const fallbackSelectors = [
        "[class*='options__option']",
        "[class*='option-item']",
        "[class*='question-option']",
        "[class*='alternativ']",
        "ul[class*='option'] > li"
      ];
      for (const sel of fallbackSelectors) {
        try {
          const found = Array.from(card.querySelectorAll(sel)).filter(
            (el) => el.querySelectorAll(sel).length === 0 && C.cleanText(el).length > 0
          );
          if (found.length >= 2 && found.length <= 6) {
            nodes = found;
            break;
          }
        } catch (_) {}
      }
    }

    if (nodes.length < 2) {
      const radios = Array.from(card.querySelectorAll("input[type='radio']"));
      if (radios.length >= 2 && radios.length <= 6) {
        nodes = radios.map((r) => r.closest("label, li, div") || r.parentElement).filter(Boolean);
      }
    }

    const opts = [];
    const letters = [];
    let markedIdx = -1;
    let correctIdx = -1;

    nodes.forEach((node, i) => {
      const cls = C.norm(node.className || "");

      const letterEl = node.querySelector(
        ".ds-question__body__options__option__label, [class*='option__label'], [class*='letter'], [class*='letra']"
      );
      let letter = "";
      if (letterEl) {
        const lt = C.cleanText(letterEl);
        if (/^[A-E]\)?$/i.test(lt)) letter = lt[0].toUpperCase();
      }
      letters.push(letter || String.fromCharCode(65 + i));

      // Pega especificamente a descrição limpa (sem a letra nem o badge "OPÇÃO CORRETA")
      const descEl = node.querySelector(
        ".ds-question__body__options__option__description, [class*='option__description'], [class*='descricao'], [class*='text']"
      );
      let txt = descEl && descEl !== letterEl ? C.cleanText(descEl) : C.cleanText(node);
      txt = txt.replace(/\bOPÇÃO CORRETA\b/gi, "").replace(/\bOPCAO CORRETA\b/gi, "").trim();
      txt = stripOptionPrefix(txt, letter || String.fromCharCode(65 + i));
      opts.push(txt);

      const radio = node.querySelector("input[type='radio']") || (node.tagName === "INPUT" ? node : null);
      const isSelected =
        cls.includes("--selected") ||
        cls.includes("--wrong") ||
        (radio && radio.checked) ||
        node.getAttribute("aria-checked") === "true" ||
        /\b(selected|checked|marcad|escolhid|wrong|errad|incorret)\b/.test(cls);

      const hasCorrectBadge = Boolean(
        node.querySelector(".correct-option-badge, .opcao-correta, [class*='correct-option']")
      );
      const isRight =
        cls.includes("--right") ||
        cls.includes("--correct") ||
        hasCorrectBadge ||
        (/\b(correct|corret|gabarit|right|certa)\b/.test(cls) && !/\b(incorrect|incorret)\b/.test(cls));

      if (isSelected) markedIdx = i;
      if (isRight) correctIdx = i;
    });

    return { opts, letters, markedIdx, correctIdx, nodes };
  }

  function extractAssociatedText(card) {
    const parts = [];
    const seen = new Set();
    const pushIfValid = (txt) => {
      const t = String(txt || "").trim();
      const nt = C.norm(t);
      const hasMedia = t.includes("[[IMG:") || t.includes("[[TABLE]]");
      if (!t || (!hasMedia && t.length <= 20)) return;
      if (nt === "texto associado" || nt === "ocultar texto associado" || nt === "ver texto associado") return;
      if (seen.has(nt)) return;
      seen.add(nt);
      parts.push(t);
    };

    // 1) Conteúdo dentro de .ds-question__body__group (exceto o botão trigger)
    const group = card.querySelector(".ds-question__body__group, [class*='texto-associado'], [class*='associated-text']");
    if (group) {
      for (let i = 0; i < group.childNodes.length; i++) {
        const ch = group.childNodes[i];
        if (ch.nodeType === 1) {
          const cls = C.norm(ch.className || "");
          if (ch.tagName === "BUTTON" || cls.includes("trigger")) continue;
          if (!C.isVisible(ch)) continue;
        }
        pushIfValid(C.cleanText(ch));
      }
    }

    // 2) Qualquer irmão de .ds-question__body__group antes de .ds-question__body__statement
    if (!parts.length) {
      const body = card.querySelector(".ds-question__body");
      const stmt = card.querySelector(".ds-question__body__statement");
      if (body && stmt) {
        for (let i = 0; i < body.childNodes.length; i++) {
          const ch = body.childNodes[i];
          if (ch === stmt || (ch.contains && ch.contains(stmt))) break;
          if (ch.nodeType === 1 && !C.isVisible(ch)) continue;
          if (ch === group) continue;
          pushIfValid(C.cleanText(ch));
        }
      }
    }

    // 3) Modal ou drawer aberto na página contendo o texto associado
    if (!parts.length && typeof document !== "undefined" && document.querySelectorAll) {
      const modals = document.querySelectorAll("[role='dialog'], [class*='modal'], [class*='drawer'], [class*='associated'], [class*='associad']");
      modals.forEach((m) => {
        if (!C.isVisible(m)) return;
        const txt = C.cleanText(m);
        const nt = C.norm(txt);
        if (nt.includes("assinatura ilimitada") || nt.includes("proximo nivel")) return;
        if (txt.length > 100 && (nt.includes("texto associado") || m.getAttribute("role") === "dialog")) {
          pushIfValid(txt.replace(/^texto\s+associado\s*/i, ""));
        }
      });
    }

    return parts.join("\n\n").trim();
  }

  function extractStem(card, optionNodes) {
    const stemSelectors = [
      ".ds-question__body__statement",
      "[class*='body__statement']",
      "[class*='enunciado']",
      "[class*='question-body']",
      "[class*='question-statement']",
      "[class*='question-text']"
    ];

    for (const sel of stemSelectors) {
      const el = card.querySelector(sel);
      if (el) {
        const txt = C.cleanText(el);
        if (txt.length >= 10 || txt.includes("[[IMG:") || txt.includes("[[TABLE]]")) {
          return txt;
        }
      }
    }

    const optSet = new Set(optionNodes || []);
    const paras = [];
    card.querySelectorAll("p").forEach((p) => {
      for (const on of optSet) {
        if (on.contains(p)) return;
      }
      const cls = C.norm(p.className || "") + " " + C.norm(p.parentElement?.className || "");
      if (/(feedback|gabarito|alert|comentario|header|footer|breadcrumb|actions|group)/.test(cls)) return;
      const t = C.cleanText(p);
      if (t.length >= 8) paras.push(t);
    });
    if (paras.length) return paras.join("\n");

    return "";
  }

  function extractFeedback(card, opts, correctIdxFromOpts, markedIdxFromOpts) {
    let correct = null;
    let gab = "";
    let feedbackText = "";

    // 1) Bloco canônico atual do Gran Questões: .ds-question__body__actions__feedback section[role="status"]
    const statusEl =
      card.querySelector(".ds-question__body__actions__feedback section[role='status']") ||
      card.querySelector(".ds-question__body__actions__feedback [role='status']") ||
      card.querySelector("section[role='status']") ||
      card.querySelector("[role='alert']");

    if (statusEl) {
      const txt = C.cleanText(statusEl);
      if (txt) {
        feedbackText = txt;
        correct = C.detectResultFromFeedbackText(txt);
        gab = C.extractAnswerLetterFromFeedback(txt, opts);
        if (correct === null) {
          if (statusEl.querySelector(".text-error, [class*='error'], [class*='danger']")) correct = false;
          else if (statusEl.querySelector(".text-success, [class*='success']")) correct = true;
        }
      }
    }

    // 2) Fallback: bloco de feedback completo (removendo histórico "Última resposta em ...")
    if (correct === null || !gab) {
      const fbEl = card.querySelector(".ds-question__body__actions__feedback, [class*='actions__feedback'], [class*='feedback'], [class*='gabarit']");
      if (fbEl) {
        const rawFb = C.cleanText(fbEl).replace(/última\s+resposta\s+em[\s\S]*/i, "").replace(/ultima\s+resposta\s+em[\s\S]*/i, "").trim();
        if (rawFb) {
          if (!feedbackText) feedbackText = rawFb;
          if (correct === null) correct = C.detectResultFromFeedbackText(rawFb);
          if (!gab) gab = C.extractAnswerLetterFromFeedback(rawFb, opts);
        }
      }
    }

    let ans = gab ? C.letterToIndex(gab, opts) : correctIdxFromOpts;
    if (!gab && ans >= 0) {
      gab = C.indexToLetter(ans, opts);
    }

    // 3) Se a opção correta (--right / OPÇÃO CORRETA) já apareceu na tela + existe opção selecionada
    if (correct === null && correctIdxFromOpts >= 0) {
      if (markedIdxFromOpts >= 0) {
        correct = correctIdxFromOpts === markedIdxFromOpts;
      }
    }

    return { correct, gab, ans, feedbackText };
  }

  function parseGran(card, optsArg) {
    // Sempre garante que estamos na raiz .ds-question (incluindo o cabeçalho!)
    let target = card || document.body;
    if (target && target.closest) {
      const dsRoot = target.closest(".ds-question");
      if (dsRoot) target = dsRoot;
    }

    const url = (optsArg && optsArg.url) || (typeof location !== "undefined" ? location.href : "");
    const rememberedLetter = (optsArg && optsArg.lastClickedLetter) || "";
    const allowUnanswered = Boolean(optsArg && optsArg.allowUnanswered);

    const { opts, markedIdx: domMarkedIdx, correctIdx, nodes } = extractAlternatives(target);
    const { correct, gab, ans, feedbackText } = extractFeedback(target, opts, correctIdx, domMarkedIdx);

    if (correct === null && !allowUnanswered) return null; // Ainda não respondida / feedback atual não apareceu

    const q = extractStem(target, nodes);
    const assocText = extractAssociatedText(target);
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
    const headerInfo = extractHeaderInfo(target);

    return {
      platform: "gran",
      sourceId: String(sourceId),
      stemHash,
      url,
      date: C.getTodayLocalISO(),
      ts: Date.now(),
      correct: correct === null ? false : Boolean(correct),
      savedOnly: allowUnanswered,
      doubt: false,
      rawSubj: headerInfo.rawSubj,
      rawTopic: headerInfo.rawTopic,
      rawHeader: headerInfo.rawHeader,
      banca: headerInfo.banca,
      ano: headerInfo.ano,
      orgao: headerInfo.orgao,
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

  function extractDisplayNumber(card) {
    const header = getHeaderRoot(card);
    if (!header) return 0;
    // 1) Seletores específicos de índice/número da questão na lista
    const numEl = header.querySelector(
      "[class*='index'], [class*='order'], [class*='numero'], [class*='number'], [class*='position']"
    );
    if (numEl) {
      const t = C.cleanText(numEl).trim();
      const m = t.match(/^#?(\d{1,4})[.)º°]?$/);
      if (m) {
        const n = Number(m[1]);
        if (n >= 1 && n <= 9999 && !(n >= 1990 && n <= 2039)) return n;
      }
    }
    // 2) Primeiro span/div/strong curto no cabeçalho contendo apenas o número ordinal (ex: "21" ou "21.")
    const candidates = header.querySelectorAll("span, strong, b, div, p");
    for (let i = 0; i < Math.min(candidates.length, 12); i++) {
      const el = candidates[i];
      if (el.children && el.children.length > 0) continue;
      const t = C.cleanText(el).trim();
      const m = t.match(/^#?(\d{1,4})[.)º°]?$/);
      if (m) {
        const n = Number(m[1]);
        if (n >= 1 && n <= 9999 && !(n >= 1990 && n <= 2039)) return n;
      }
    }
    return 0;
  }

  function inspectGranCard(card, urlArg) {
    let target = card || document.body;
    if (target && target.closest) {
      const dsRoot = target.closest(".ds-question");
      if (dsRoot) target = dsRoot;
    }
    const url = urlArg || (typeof location !== "undefined" ? location.href : "");
    const q = extractStem(target, []);
    const sourceId = extractSourceId(target, url) || (q ? "h_" + C.simpleHash(q.slice(0, 140)) : "");
    const stemHash = C.computeStemHash ? C.computeStemHash(q) : "";
    if (!sourceId && !stemHash) return null;
    const headerInfo = extractHeaderInfo(target);
    const displayNum = extractDisplayNumber(target);
    return {
      platform: "gran",
      sourceId: String(sourceId),
      displayNum,
      stemHash,
      stemPreview: q ? q.replace(/\s+/g, " ").slice(0, 110) : "",
      rawSubj: headerInfo.rawSubj,
      rawTopic: headerInfo.rawTopic,
      banca: headerInfo.banca,
      ano: headerInfo.ano
    };
  }

  root.parseGran = parseGran;
  root.inspectGranCard = inspectGranCard;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { parseGran, inspectGranCard };
  }
})();
