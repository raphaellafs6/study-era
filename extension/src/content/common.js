/* Helpers puros de leitura DOM — 100% passivos (NUNCA modificam o DOM da página) */
(function () {
  const root = (globalThis.__StudyEraExt = globalThis.__StudyEraExt || {});

  function norm(s) {
    return String(s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function cleanText(elOrStr) {
    if (!elOrStr) return "";
    let raw = "";
    if (typeof elOrStr === "string") {
      raw = elOrStr;
    } else {
      raw = readNodeText(elOrStr);
    }
    return raw
      .replace(/\u00a0/g, " ")
      .replace(/(?:^|[ \t])\\,(?=[ \t]|$|\n)/gm, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  const BLOCK_TAGS = new Set([
    "P", "DIV", "BR", "LI", "TR", "H1", "H2", "H3", "H4", "H5", "H6",
    "BLOCKQUOTE", "PRE", "SECTION", "ARTICLE", "HEADER", "FOOTER", "FIGURE", "FIGCAPTION"
  ]);

  function extractImgSrc(node) {
    if (!node || node.nodeType !== 1) return "";
    let src = "";
    if (typeof node.getAttribute === "function") {
      src =
        node.getAttribute("src") ||
        node.getAttribute("data-src") ||
        node.getAttribute("data-lazy-src") ||
        node.getAttribute("data-original") ||
        "";
    }
    if (!src && node.currentSrc) src = node.currentSrc;
    if (!src && node.src) src = node.src;
    src = String(src || "").trim();
    if (!src) return "";

    if (src.startsWith("//")) src = "https:" + src;
    const isHttp = /^https?:\/\//i.test(src);
    const isSmallDataImg = /^data:image\/(?:png|jpe?g|gif|webp|svg\+xml);base64,/i.test(src) && src.length <= 45000;
    if (!isHttp && !isSmallDataImg) return "";

    // Ignora ícones/avatares/emojis minúsculos de interface
    const lower = src.toLowerCase();
    if (/(?:favicon|avatar|emoji|spacer|pixel|1x1|sprite)/.test(lower)) return "";
    const w = Number(node.naturalWidth || node.width || (node.getAttribute && node.getAttribute("width")) || 0);
    const h = Number(node.naturalHeight || node.height || (node.getAttribute && node.getAttribute("height")) || 0);
    if (w > 0 && h > 0 && w < 22 && h < 22) return "";

    return src;
  }

  function readTableMarkup(tableNode) {
    if (!tableNode || typeof tableNode.querySelectorAll !== "function") return "";
    const trs = Array.from(tableNode.querySelectorAll("tr")).filter((tr) => {
      if (typeof tr.closest === "function") {
        return tr.closest("table") === tableNode;
      }
      return true;
    });
    const rows = [];
    for (const tr of trs) {
      const cells = Array.from(tr.querySelectorAll("th, td")).filter((c) => {
        if (typeof c.closest === "function") return c.closest("tr") === tr;
        return true;
      });
      if (!cells.length) continue;
      const vals = cells.map((c) =>
        readNodeText(c)
          .replace(/\u00a0/g, " ")
          .replace(/\s+/g, " ")
          .replace(/\|/g, "/")
          .trim()
      );
      if (vals.some((v) => v.length > 0)) {
        rows.push(vals.join(" | "));
      }
    }
    if (!rows.length) return "";
    return `\n[[TABLE]]\n${rows.join("\n")}\n[[/TABLE]]\n`;
  }

  function readNodeText(node) {
    if (!node) return "";
    if (node.nodeType === 3) return node.nodeValue || "";
    if (node.nodeType !== 1) return "";
    const tag = node.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "SVG") return "";
    if (tag === "BR") return "\n";
    if (tag === "IMG") {
      const src = extractImgSrc(node);
      return src ? `\n[[IMG:${src}]]\n` : "";
    }
    if (tag === "TABLE") {
      const tbl = readTableMarkup(node);
      if (tbl) return tbl;
    }
    if (tag === "INPUT") {
      const t = String(node.getAttribute && node.getAttribute("type") || "text").toLowerCase();
      if (!["hidden", "radio", "checkbox", "button", "submit", "reset", "file", "image"].includes(t)) {
        return " _____ ";
      }
    }
    if (["SPAN", "U", "INS", "MARK"].includes(tag)) {
      const rawTxt = String(node.textContent || "").replace(/\u00a0/g, " ").trim();
      if (!rawTxt && !node.querySelector("img, table, svg")) {
        const cls = String(node.className || "");
        const inlineStyle = String((node.getAttribute && node.getAttribute("style")) || "");
        let isBlank = tag === "U" || /lacuna|blank|gap|fill/i.test(cls) || /border-bottom|underline/i.test(inlineStyle);
        if (!isBlank && typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
          try {
            const cs = window.getComputedStyle(node);
            const hasBorderBottom = cs.borderBottomStyle && cs.borderBottomStyle !== "none" && parseFloat(cs.borderBottomWidth) > 0;
            const hasUnderline = String(cs.textDecorationLine || cs.textDecoration || "").includes("underline");
            if (hasBorderBottom || hasUnderline) isBlank = true;
          } catch (_) {}
        }
        if (isBlank) return " _____ ";
      }
    }
    let out = "";
    const children = node.childNodes;
    for (let i = 0; i < children.length; i++) {
      out += readNodeText(children[i]);
    }
    if (BLOCK_TAGS.has(tag)) return "\n" + out + "\n";
    return out;
  }

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.hidden) return false;
    if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
      try {
        const cs = window.getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
      } catch (_) {}
    }
    return true;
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
    const plain = String(stemText || "")
      .replace(/\[\[IMG:[^\]]+\]\]/g, " ")
      .replace(/\[\[\/?TABLE\]\]/g, " ");
    const cleaned = norm(plain)
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);
    if (cleaned.length < 25) return "";
    return "s_" + simpleHash(cleaned);
  }

  function getTodayLocalISO(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function isCertoErradoOpts(opts) {
    if (!Array.isArray(opts) || opts.length !== 2) return false;
    const a = norm(opts[0]);
    const b = norm(opts[1]);
    return (a === "certo" && b === "errado") || (a === "verdadeiro" && b === "falso");
  }

  function letterToIndex(letter, opts) {
    if (!letter) return -1;
    const u = norm(letter);
    if (isCertoErradoOpts(opts)) {
      if (u === "certo" || u === "c" || u === "verdadeiro" || u === "v") return 0;
      if (u === "errado" || u === "e" || u === "falso" || u === "f") return 1;
    }
    const m = u.match(/^([a-e])$/);
    if (m) return m[1].charCodeAt(0) - 97;
    return -1;
  }

  function indexToLetter(idx, opts) {
    if (idx == null || idx < 0) return "";
    if (isCertoErradoOpts(opts)) {
      return idx === 0 ? "Certo" : idx === 1 ? "Errado" : "";
    }
    if (idx <= 4) return String.fromCharCode(65 + idx);
    return "";
  }

  function extractAnswerLetterFromFeedback(text, opts) {
    const n = norm(text);
    if (!n) return "";
    if (isCertoErradoOpts(opts)) {
      const mce = n.match(/(?:gabarito|opcao\s+correta|resposta\s+correta|alternativa\s+correta|correto\s+e|gabarito\s+oficial)\s*[:\-–]?\s*(?:e\s+)?(?:a\s+)?(certo|errado)/i);
      if (mce) return mce[1] === "certo" ? "Certo" : "Errado";
    }
    const patterns = [
      /(?:gabarito(?:\s+oficial)?|opcao\s+correta|resposta\s+correta|alternativa\s+correta|letra\s+correta)\s*[:\-–]?\s*(?:e\s+)?(?:a\s+)?(?:letra\s+|alternativa\s+|opcao\s+)?([a-e])\b/i,
      /(?:gabarito|correta)\s*[:\-–]\s*\(?([a-e])\)?(?:\b|$)/i,
      /\bletra\s+([a-e])\s+(?:e\s+a\s+)?correta\b/i
    ];
    for (const re of patterns) {
      const m = n.match(re);
      if (m) return m[1].toUpperCase();
    }
    return "";
  }

  function detectResultFromFeedbackText(text) {
    // Remove histórico de tentativas antigas ("Última resposta em 18/11/2026: Errada...")
    const stripped = String(text || "").replace(/ultima\s+resposta\s+em[\s\S]*/i, "").replace(/última\s+resposta\s+em[\s\S]*/i, "");
    const n = norm(stripped);
    if (!n) return null;
    if (
      /\bvoce\s+errou\b/.test(n) ||
      /\bque\s+pena\b/.test(n) ||
      /\bresposta\s+errada\b/.test(n) ||
      /\bresposta\s+incorreta\b/.test(n) ||
      /\balternativa\s+incorreta\b/.test(n) ||
      /\berrou[!.,\s]/.test(n) ||
      /^errou$/.test(n) ||
      /^errada[!.,\s]?/.test(n) ||
      /\berrada!/.test(n) ||
      /^incorreta[!.,\s]?/.test(n) ||
      /\bincorreta!/.test(n)
    ) {
      return false;
    }
    if (
      /\bvoce\s+acertou\b/.test(n) ||
      /\bparabens\b/.test(n) ||
      /\bresposta\s+correta\b/.test(n) ||
      /\balternativa\s+correta\b/.test(n) ||
      /\bacertou[!.,\s]/.test(n) ||
      /^acertou$/.test(n) ||
      /^certa[!.,\s]?/.test(n) ||
      /\bcerta!/.test(n) ||
      /^correta[!.,\s]?/.test(n) ||
      /\bcorreta!/.test(n)
    ) {
      return true;
    }
    return null;
  }

  function extractHeaderMeta(headerText) {
    const raw = String(headerText || "");
    const anoMatch = raw.match(/\b(199\d|20[0-3]\d)\b/);
    const ano = anoMatch ? Number(anoMatch[1]) : 0;

    let banca = "";
    const bancaLabel = raw.match(/Banca\s*[:\-–]\s*([^|\n•·/]{2,40})/i);
    if (bancaLabel) {
      banca = bancaLabel[1].trim();
    } else {
      const knownBancas = [
        "INDEPAC", "VUNESP", "FGV", "FCC", "CESPE", "CEBRASPE", "IBFC",
        "IDECAN", "QUADRIX", "AOCP", "INSTITUTO AOCP", "CONSULPLAN",
        "FUNDATEC", "IADES", "CESGRANRIO", "FUVEST", "AVANÇA SP", "AVANCA SP",
        "SHDIAS", "NOSSO RUMO", "INSTITUTO MAIS", "RBO", "CETRO", "FUNCAB"
      ];
      const upper = raw.toUpperCase();
      for (const b of knownBancas) {
        if (upper.includes(b)) {
          banca = b;
          break;
        }
      }
    }

    let orgao = "";
    const orgaoLabel = raw.match(/(?:Órgão|Orgao|Instituição|Instituicao)\s*[:\-–]\s*([^|\n•·]{2,80})/i);
    if (orgaoLabel) orgao = orgaoLabel[1].trim();

    return { ano, banca, orgao };
  }

  function isRespondButton(el) {
    if (!el || el.nodeType !== 1) return false;
    const btn = el.closest("button, input[type='submit'], input[type='button'], a[role='button'], [role='button']");
    if (!btn) return false;
    if (btn.id === "btnAnswerQuestion") return true;
    const label = norm(btn.textContent || btn.value || btn.getAttribute("aria-label") || "");
    const cls = norm(btn.className || "");
    if (cls.includes("botao-resolver")) return true;
    return /^(responder|resolver|confirmar resposta|responder questao|verificar resposta)$/.test(label);
  }

  function findQuestionCardFromTrigger(triggerEl, doc) {
    const d = doc || document;
    if (triggerEl && triggerEl.nodeType === 1) {
      // 1) Containers canônicos do Gran Questões e Tec Concursos (pega o card completo COM cabeçalho)
      const granCard = triggerEl.closest(".ds-question, [data-question-id], [data-questao-id]");
      if (granCard) return granCard;
      const tecCard = triggerEl.closest(".questao, .questao-card");
      if (tecCard) return tecCard;

      // 2) Busca genérica subindo até o maior container de UMA única questão (nunca para em sub-blocos __body)
      let cur = triggerEl.parentElement;
      let best = null;
      let steps = 0;
      while (cur && cur !== d.body && cur !== d.documentElement && steps < 14) {
        const buttons = cur.querySelectorAll("button, input[type='submit'], [role='button']");
        let respondCount = 0;
        buttons.forEach((b) => {
          if (isRespondButton(b)) respondCount++;
        });
        if (respondCount > 1) break;
        const textLen = (cur.textContent || "").length;
        const hasInputsOrOpts =
          cur.querySelectorAll("input[type='radio'], [role='radio'], .ds-question__body__options__option, .questao-enunciado-alternativa, li").length >= 2;
        if (hasInputsOrOpts && textLen > 80) {
          best = cur;
          const classes = String(cur.className || "").split(/\s+/);
          const isExactCardClass = classes.some((c) => /^(ds-question|question-card|questao-card|questao)$/.test(c));
          if (cur.tagName === "ARTICLE" || isExactCardClass) {
            return cur;
          }
        }
        cur = cur.parentElement;
        steps++;
      }
      if (best) return best;
    }
    return d.querySelector(".ds-question, .questao, article, [class*='questao-card'], [class*='question-card'], main") || d.body;
  }

  function buildDiagnosticSnapshot(card) {
    const target = card || document.body;
    const lines = [];
    lines.push(`host: ${typeof location !== "undefined" ? location.hostname : "offline"}`);
    lines.push(`path: ${typeof location !== "undefined" ? location.pathname : "/"}`);
    const cardCls = typeof target.className === "string" ? target.className.trim().slice(0, 80) : "";
    lines.push(`card: <${target.tagName.toLowerCase()}${cardCls ? "." + cardCls.replace(/\s+/g, ".") : ""}>`);
    const interesting = target.querySelectorAll(
      ".ds-question__header, .ds-question__header *, .ds-question__body__group, .ds-question__body__group *, .ds-question__body > div, header, h1, h2, h3, nav, a, button, [role='status'], [role='alert'], [class*='quest'], [class*='enunciad'], [class*='alternat'], [class*='option'], [class*='gabarit'], [class*='resoluc'], [class*='feedback'], [class*='bread'], [class*='assunt'], [class*='disciplin'], [class*='materi'], [class*='associad'], [class*='associated']"
    );
    let count = 0;
    interesting.forEach((el) => {
      if (count >= 55) return;
      const txt = cleanText(el).replace(/\s+/g, " ").slice(0, 95);
      if (!txt && el.tagName !== "INPUT") return;
      const cls = typeof el.className === "string" ? el.className.trim().slice(0, 85) : "";
      const role = el.getAttribute("role") || "";
      const id = el.id || "";
      lines.push(
        `<${el.tagName.toLowerCase()}${id ? "#" + id : ""}${cls ? "." + cls.replace(/\s+/g, ".") : ""}${role ? `[role=${role}]` : ""}> ${txt}`
      );
      count++;
    });
    return lines.join("\n");
  }

  root.common = {
    norm,
    cleanText,
    isVisible,
    simpleHash,
    computeStemHash,
    getTodayLocalISO,
    isCertoErradoOpts,
    letterToIndex,
    indexToLetter,
    extractAnswerLetterFromFeedback,
    detectResultFromFeedbackText,
    extractHeaderMeta,
    isRespondButton,
    findQuestionCardFromTrigger,
    buildDiagnosticSnapshot
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = root.common;
  }
})();
