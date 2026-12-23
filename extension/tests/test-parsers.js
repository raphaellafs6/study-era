/* Testes automatizados offline — execute a partir da raiz do repo: node extension/tests/test-parsers.js (ou jsc) */
if (typeof print === "undefined") { globalThis.print = console.log; globalThis.readFile = (f) => require("fs").readFileSync(f, "utf8"); globalThis.load = (f) => require("vm").runInThisContext(readFile(f), f); }
const EXT_DIR = "extension";
const STUDYERA_HTML = "index.html";

function assert(cond, msg) {
  if (!cond) throw new Error("ASSERT FALHOU: " + msg);
}
function assertEqual(actual, expected, msg) {
  if (actual !== expected) {
    let a = String(actual), e = String(expected);
    try { a = JSON.stringify(actual); } catch (_) {}
    try { e = JSON.stringify(expected); } catch (_) {}
    throw new Error(`ASSERT FALHOU (${msg}): esperado ${e}, veio ${a}`);
  }
}

/* ==================== 1. MANIFEST ==================== */
print("1) Validando manifest.json...");
const manifest = JSON.parse(readFile(EXT_DIR + "/manifest.json"));
assertEqual(manifest.manifest_version, 3, "manifest_version");
assertEqual(manifest.content_scripts[0].world, "ISOLATED", "content script ISOLATED world");
assert(manifest.host_permissions.includes("https://firestore.googleapis.com/*"), "firestore host_permission");
assert(!manifest.host_permissions.some((h) => h.includes("tecconcursos") || h.includes("grancursos")), "no gran/tec host_permissions");
assert(!JSON.stringify([manifest.permissions, manifest.host_permissions]).includes("all_urls") && !manifest.permissions.includes("tabs"), "print sem permissão ampla");
print("   OK manifest.json");

/* ==================== 2. MINI DOM SIMULADO ==================== */
class MiniEl {
  constructor(tag, attrs = {}, children = []) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.attrs = Object.assign({}, attrs);
    this.className = attrs.class || "";
    this.id = attrs.id || "";
    this.checked = Boolean(attrs.checked);
    this.hidden = Boolean(attrs.hidden);
    this.parentElement = null;
    this.childNodes = [];
    for (const ch of children) {
      if (typeof ch === "string") {
        this.childNodes.push({ nodeType: 3, nodeValue: ch, parentElement: this });
      } else {
        ch.parentElement = this;
        this.childNodes.push(ch);
      }
    }
  }
  get textContent() {
    return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join("");
  }
  getAttribute(k) {
    if (k === "class") return this.className;
    if (k === "id") return this.id;
    return this.attrs[k] !== undefined ? this.attrs[k] : null;
  }
  hasAttribute(k) {
    return this.getAttribute(k) !== null;
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  matchesSingle(sel) {
    sel = sel.trim();
    if (!sel) return false;
    if (sel.includes(":has(")) return false;
    if (sel.includes(">")) {
      const parts = sel.split(">").map((s) => s.trim());
      if (parts.length === 2) {
        return this.matchesSingle(parts[1]) && Boolean(this.parentElement && this.parentElement.matchesSingle(parts[0]));
      }
    }
    if (/\s+/.test(sel)) {
      const parts = sel.split(/\s+/);
      const last = parts[parts.length - 1];
      if (!this.matchesSingle(last)) return false;
      let p = this.parentElement;
      const prefix = parts.slice(0, -1).join(" ");
      while (p) {
        if (p.matchesSingle(prefix)) return true;
        p = p.parentElement;
      }
      return false;
    }
    const tagM = sel.match(/^([a-zA-Z0-9]+)/);
    if (tagM && this.tagName !== tagM[1].toUpperCase()) return false;
    const idM = sel.match(/#([a-zA-Z0-9_-]+)/);
    if (idM && this.id !== idM[1]) return false;
    const clsMatches = [...sel.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
    const classes = this.className.split(/\s+/).filter(Boolean);
    for (const m of clsMatches) {
      if (!classes.includes(m[1])) return false;
    }
    const attrMatches = [...sel.matchAll(/\[([a-zA-Z0-9_-]+)(?:(\*|\^)?=['"]([^'"]+)['"])?\]/g)];
    for (const m of attrMatches) {
      if (m[3] === undefined) {
        if (!this.hasAttribute(m[1])) return false;
      } else {
        const val = String(this.getAttribute(m[1]) || "");
        if (m[2] === "*" && !val.includes(m[3])) return false;
        if (m[2] === "^" && !val.startsWith(m[3])) return false;
        if (!m[2] && val !== m[3]) return false;
      }
    }
    return true;
  }
  matches(selectorList) {
    return selectorList.split(",").some((s) => this.matchesSingle(s));
  }
  querySelectorAll(selectorList) {
    const out = [];
    const walk = (el) => {
      for (const ch of el.childNodes) {
        if (ch.nodeType === 1) {
          if (ch.matches(selectorList)) out.push(ch);
          walk(ch);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(selectorList) {
    return this.querySelectorAll(selectorList)[0] || null;
  }
  closest(selectorList) {
    let cur = this;
    while (cur) {
      if (cur.nodeType === 1 && cur.matches(selectorList)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
}

const el = (tag, attrs, children) => new MiniEl(tag, attrs, children);

load(EXT_DIR + "/src/content/common.js");
load(EXT_DIR + "/src/content/gran.js");
load(EXT_DIR + "/src/content/tec.js");
const { parseGran, parseTec } = globalThis.__StudyEraExt;

/* ==================== 3. GRAN QUESTÕES ==================== */
print("2) Testando parser Gran Questões...");
const granWrongCard = el("article", { class: "ds-question", "data-question-id": "2849102" }, [
  el("header", { class: "question-header" }, [
    el("span", { class: "question-id" }, ["Q2849102"]),
    el("a", { href: "/disciplina/portugues" }, ["Língua Portuguesa"]),
    el("a", { href: "/assunto/crase" }, ["Crase"]),
    el("span", {}, ["Ano: 2024 · Banca: VUNESP · Órgão: Prefeitura de Campinas"])
  ]),
  el("div", { class: "question-body enunciado" }, [
    el("p", {}, ["Assinale a alternativa em que o acento indicativo de crase está empregado corretamente."])
  ]),
  el("ul", { class: "options-list" }, [
    el("li", { class: "option-item wrong selected" }, [
      el("input", { type: "radio", checked: true }),
      el("span", { class: "letter" }, ["A"]),
      el("span", { class: "text" }, ["Fui à Campinas ontem."])
    ]),
    el("li", { class: "option-item correct" }, [
      el("input", { type: "radio" }),
      el("span", { class: "letter" }, ["B"]),
      el("span", { class: "text" }, ["Entreguei o relatório à diretora."])
    ]),
    el("li", { class: "option-item" }, [
      el("input", { type: "radio" }),
      el("span", { class: "letter" }, ["C"]),
      el("span", { class: "text" }, ["Começou à chover forte."])
    ])
  ]),
  el("div", { role: "alert", class: "feedback-box error" }, [
    "Que pena! Você errou. Gabarito oficial: B"
  ])
]);

const gWrong = parseGran(granWrongCard, { url: "https://questoes.grancursosonline.com.br/questoes/2849102" });
assert(gWrong, "gWrong parsed");
assertEqual(gWrong.platform, "gran", "platform");
assertEqual(gWrong.sourceId, "2849102", "sourceId");
assertEqual(gWrong.correct, false, "correct=false");
assertEqual(gWrong.rawSubj, "Língua Portuguesa", "rawSubj");
assertEqual(gWrong.rawTopic, "Crase", "rawTopic");
assertEqual(gWrong.banca, "VUNESP", "banca");
assertEqual(gWrong.ano, 2024, "ano");
assertEqual(gWrong.gab, "B", "gab");
assertEqual(gWrong.ans, 1, "ans");
assertEqual(gWrong.marked, "A", "marked");
assertEqual(gWrong.opts.length, 3, "opts.length");

const granOkCard = el("article", { class: "ds-question", "data-question-id": "2849103" }, [
  el("header", { class: "question-header" }, [
    el("a", { href: "/disciplina/matematica" }, ["Matemática"]),
    el("a", { href: "/assunto/porcentagem" }, ["Porcentagem"]),
    el("span", {}, ["2025 · INDEPAC"])
  ]),
  el("div", { class: "enunciado" }, [el("p", {}, ["Quanto é 20% de 150?"])]),
  el("ul", { class: "options-list" }, [
    el("li", { class: "option-item" }, [el("span", { class: "letter" }, ["A"]), el("span", { class: "text" }, ["25"])]),
    el("li", { class: "option-item correct selected" }, [el("span", { class: "letter" }, ["B"]), el("span", { class: "text" }, ["30"])])
  ]),
  el("div", { class: "feedback-box success" }, ["Parabéns! Você acertou! Gabarito: B"])
]);
const gOk = parseGran(granOkCard, { url: "https://questoes.grancursosonline.com.br/questoes/2849103" });
assert(gOk && gOk.correct === true && gOk.banca === "INDEPAC", "gOk parsed");

const granCECard = el("article", { class: "ds-question", "data-question-id": "990011" }, [
  el("header", {}, [el("a", { href: "/disciplina/informatica" }, ["Informática"]), el("span", {}, ["2024 · CEBRASPE"])]),
  el("div", { class: "enunciado" }, [el("p", {}, ["O protocolo HTTPS utiliza criptografia na camada de transporte."])]),
  el("ul", { class: "options-list" }, [
    el("li", { class: "option-item correct" }, [el("span", { class: "text" }, ["Certo"])]),
    el("li", { class: "option-item wrong selected" }, [el("span", { class: "text" }, ["Errado"])])
  ]),
  el("div", { class: "feedback-box" }, ["Você errou! Gabarito: Certo"])
]);
const gCE = parseGran(granCECard, { url: "https://questoes.grancursosonline.com.br/questoes/990011" });
assert(gCE && gCE.correct === false && gCE.gab === "Certo" && gCE.ans === 0 && gCE.marked === "Errado", "gCE parsed");

// Fixture EXATA baseada no HTML real do Gran Questões (/aluno/filtro/concursos)
const granRealWrong = el("div", { class: "ds-question" }, [
  el("div", { class: "ds-question__header" }, [
    el("span", { class: "ds-question__header__code" }, ["Q3412890"]),
    el("a", { href: "/aluno/filtro/concursos?disciplina=1" }, ["Língua Portuguesa"]),
    el("a", { href: "/aluno/filtro/concursos?assunto=2" }, ["Pontuação"]),
    el("span", {}, ["Ano: 2024 · Banca: VUNESP"])
  ]),
  el("div", { class: "ds-question__body" }, [
    el("div", { class: "ds-question__body__group" }, [
      el("button", { class: "transparent small ds-question__body__group__trigger" }, ["Texto associado"]),
      el("div", { class: "ds-question__body__group__content" }, [
        el("p", {}, ["Estudo recente publicado por paleontólogos comparou pegadas de galinhas em diferentes tipos de solo com trilhas fósseis de dinossauros."])
      ])
    ]),
    el("div", { class: "ds-question__body__statement" }, [
      "Assinale a alternativa cuja pontuação alterada do trecho não causou prejuízo gramatical."
    ]),
    el("div", { class: "ds-question__body__options" }, [
      el("div", { class: "ds-question__body__options__option ds-question__body__options__option--neutral" }, [
        el("span", { class: "ds-question__body__options__option__label" }, ["A"]),
        el("div", { class: "ds-question__body__options__option__description" }, ["Opção A texto"])
      ]),
      el("div", { class: "ds-question__body__options__option ds-question__body__options__option--selected ds-question__body__options__option--wrong" }, [
        el("span", { class: "ds-question__body__options__option__label" }, ["B"]),
        el("div", { class: "ds-question__body__options__option__description" }, ["Isso fortaleceu, a teoria..."])
      ]),
      el("div", { class: "ds-question__body__options__option ds-question__body__options__option--right" }, [
        el("span", { class: "ds-question__body__options__option__label" }, ["C"]),
        el("div", { class: "ds-question__body__options__option__description" }, ["Comparando os resultados..."]),
        el("div", { class: "status-badge correct-option-badge opcao-correta" }, ["OPÇÃO CORRETA"])
      ]),
      el("div", { class: "ds-question__body__options__option ds-question__body__options__option--neutral" }, [
        el("span", { class: "ds-question__body__options__option__label" }, ["D"]),
        el("div", { class: "ds-question__body__options__option__description" }, ["Dinos que deixaram..."])
      ])
    ]),
    el("div", { class: "ds-question__body__actions" }, [
      el("button", { id: "btnAnswerQuestion", class: "blue-500 p-0 disabled" }, ["Responder"]),
      el("div", { class: "ds-question__body__actions__feedback" }, [
        el("section", { role: "status" }, [
          el("span", { class: "text-error" }, ["Errada!"]),
          " Opção correta: C"
        ]),
        el("section", {}, ["Última resposta em 18/11/2026: Errada"])
      ])
    ])
  ])
]);

// Testa começando a partir do clique no #btnAnswerQuestion (deve subir até .ds-question COM header!)
const btnReal = granRealWrong.querySelector("#btnAnswerQuestion");
const foundCard = globalThis.__StudyEraExt.common.findQuestionCardFromTrigger(btnReal, { body: granRealWrong });
assertEqual(foundCard, granRealWrong, "sobe ate .ds-question completo (com header)");

const gReal = parseGran(foundCard, { url: "https://questoes.grancursosonline.com.br/aluno/filtro/concursos" });
assert(gReal, "gReal parsed");
assertEqual(gReal.sourceId, "3412890", "gReal sourceId");
assertEqual(gReal.rawSubj, "Língua Portuguesa", "gReal rawSubj");
assertEqual(gReal.rawTopic, "Pontuação", "gReal rawTopic");
assertEqual(gReal.correct, false, "gReal correct=false");
assertEqual(gReal.gab, "C", "gReal gab=C");
assertEqual(gReal.ans, 2, "gReal ans=2");
assertEqual(gReal.marked, "B", "gReal marked=B");
assertEqual(gReal.opts.length, 4, "gReal 4 opts");
assertEqual(gReal.opts[2], "Comparando os resultados...", "gReal opt C limpa sem OPCAO CORRETA");
assert(gReal.assocText.includes("Estudo recente publicado por paleontólogos"), "gReal captura Texto associado aberto separado do enunciado");
assert(!gReal.q.includes("Estudo recente publicado"), "enunciado fica limpo sem misturar texto associado");

// Questão NÃO respondida agora, mas com histórico "Última resposta em 18/11/2026: Errada", NÃO deve disparar
const granUnansweredOldHist = el("div", { class: "ds-question" }, [
  el("div", { class: "ds-question__body" }, [
    el("div", { class: "ds-question__body__statement" }, ["Enunciado teste"]),
    el("div", { class: "ds-question__body__actions__feedback" }, [
      el("section", {}, ["Última resposta em 18/11/2026: Errada"])
    ])
  ])
]);
assertEqual(parseGran(granUnansweredOldHist, { url: "https://questoes.grancursosonline.com.br/aluno/filtro/concursos" }), null, "ignora historico antigo sem resposta atual");

print("   OK Gran Questões (erro, acerto, Certo/Errado + HTML real Gran)");

/* ==================== 4. TEC CONCURSOS ==================== */
print("3) Testando parser Tec Concursos...");
const tecWrongCard = el("div", { class: "questao" }, [
  el("div", { class: "questao-cabecalho" }, [
    el("span", { class: "id-questao" }, ["#1987654"]),
    el("a", { class: "questao-cabecalho-informacoes-materia", href: "/materias/administracao" }, ["Administração Pública"]),
    el("a", { class: "questao-cabecalho-informacoes-assunto", href: "/assuntos/licitacoes" }, ["Lei 14.133/2021"]),
    el("span", { class: "questao-cabecalho-informacoes-banca" }, ["FCC - 2024"])
  ]),
  el("div", { class: "questao-enunciado-texto" }, [
    el("p", {}, ["Segundo a Lei nº 14.133/2021, a modalidade de licitação obrigatória para aquisição de bens e serviços comuns é:"])
  ]),
  el("ul", { class: "alternativas" }, [
    el("li", { class: "questao-enunciado-alternativa selecionada errou" }, [
      el("span", { class: "questao-enunciado-alternativa-texto" }, ["A) Concorrência."])
    ]),
    el("li", { class: "questao-enunciado-alternativa correta" }, [
      el("span", { class: "questao-enunciado-alternativa-texto" }, ["B) Pregão."])
    ]),
    el("li", { class: "questao-enunciado-alternativa" }, [
      el("span", { class: "questao-enunciado-alternativa-texto" }, ["C) Leilão."])
    ])
  ]),
  el("div", { class: "questao-enunciado-resolucao-errou" }, ["Você errou! Gabarito: B"])
]);
const tWrong = parseTec(tecWrongCard, { url: "https://www.tecconcursos.com.br/questoes/1987654" });
assert(tWrong, "tWrong parsed");
assertEqual(tWrong.platform, "tec", "tec platform");
assertEqual(tWrong.sourceId, "1987654", "tec sourceId");
assertEqual(tWrong.correct, false, "tec correct");
assertEqual(tWrong.banca, "FCC", "tec banca");
assertEqual(tWrong.gab, "B", "tec gab");
assertEqual(tWrong.ans, 1, "tec ans");
assertEqual(tWrong.marked, "A", "tec marked");
assertEqual(tWrong.opts[1], "Pregão.", "tec opt B");
print("   OK Tec Concursos");

/* ==================== 5. RECEPTOR STUDY-ERA ==================== */
print("4) Validando script completo do study-era/index.html e importExternalQuestions...");
const html = readFile(STUDYERA_HTML);
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert(scripts.length >= 1, "script tag encontrada");
const mainScript = scripts[scripts.length - 1][1];
// Compila para verificar 100% de sintaxe JS válida
new Function(mainScript);

const startIdx = mainScript.indexOf("function normExtSubj");
const endIdx = mainScript.indexOf("let _unsubInbox = null;");
assert(startIdx > 0 && endIdx > startIdx, "bloco de importação encontrado");
const importBlock = mainScript.slice(startIdx, endIdx);

let reviewsScheduled = 0;
globalThis.state = { extImported: {}, customSessions: [], customQuestions: [], customErrors: [], wrongQIds: [], qLog: [] };
globalThis.normTxt = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
globalThis.getTodayISO = () => "2026-12-09";
globalThis.getTopics = () => [{ id: "tp_crase", name: "Crase", subj: "Português", cargo: "Ambos", exam: "SETEC" }];
globalThis.getTopicById = (id) => getTopics().find((t) => t.id === id) || null;
globalThis.matchEditalTid = () => ""; // o reconhecimento do assunto tem teste próprio: tests/test-assunto.js
globalThis.detectSessionMeta = (txt) => {
  const t = txt.toLowerCase();
  if (t.includes("crase")) return { subj: "Português", topic: { id: "tp_crase", name: "Crase", subj: "Português", cargo: "Ambos" }, cargo: "ambos" };
  if (t.includes("porcentagem")) return { subj: "Matemática", topic: null, cargo: "ambos" };
  return { subj: "Específicos", topic: null, cargo: "ambos" };
};
// Regras de concurso: usa as funções de verdade do index.html
state.exams = [{ id: "SETEC", name: "SETEC" }, { id: "TJSP_X1", name: "TJ-SP" }];
globalThis.DEFAULT_EXAM = "SETEC";
const realFn = (name) => {
  const i = mainScript.indexOf("\nfunction " + name + "(");
  assert(i >= 0, "função " + name + " existe no index.html");
  let j = mainScript.indexOf("{", mainScript.indexOf(")", i)), depth = 0, k = j;
  for (; k < mainScript.length; k++) { if (mainScript[k] === "{") depth++; else if (mainScript[k] === "}" && !--depth) break; }
  globalThis[name] = (0, eval)("(" + mainScript.slice(i + 1, k + 1) + ")");
};
["examById", "examOf", "isExamActive", "curExam", "inExam", "examKey", "resolveExamId", "extExam", "extSourceKey", "findExtTwinErrors", "isErrOpen", "getErrorStage", "cleanTopicLabel", "isGenericTopic", "classKey", "getClassRule"].forEach(realFn);
globalThis.setErrorStage = (id, st) => { const e = state.customErrors.find((x) => x.id === id); if (e) e.stage = st; };
globalThis.recordErrorAttempt = () => {};
globalThis.scheduleErrorReviews = () => { reviewsScheduled++; return true; };
globalThis.notaGroup = (s) => (s === "Informática" ? "Específicos" : s);
globalThis.CLOUD_DOCS = { col: "studyera_users", main: "rapha_main", inbox: "rapha_inbox", qinbox: "rapha_questions_inbox" };

eval(importBlock);

const r1 = importExternalQuestions({
  evt_ok_1: { id: "evt_ok_1", platform: "gran", sourceId: "2849103", date: "2026-12-09", ts: 1000, correct: true, doubt: false, hasFull: false, rawSubj: "Matemática", rawTopic: "Porcentagem", banca: "INDEPAC", ano: 2025, exam: "SETEC" },
  evt_err_1: Object.assign({}, gWrong, { id: "evt_err_1", date: "2026-12-09", ts: 2000, hasFull: true, exam: "SETEC" })
});
assertEqual(r1.added, 2, "r1.added");
assertEqual(r1.correct, 1, "r1.correct");
assertEqual(r1.errors, 1, "r1.errors");
assertEqual(state.qLog.length, 2, "qLog.length");
assertEqual(state.qLog.every((x) => x.real === true), true, "qLog real=true");
assertEqual(state.qLog.every((x) => x.src === "sessao"), true, "qLog src=sessao (entra em todos os graficos)");
assertEqual(state.qLog.find((x) => x.subj === "Português").tid, "tp_crase", "qLog preserva tid do erro");
assertEqual(state.qLog.find((x) => x.subj === "Português").n, 1, "erro conta n=1 na Nota Prevista");
assertEqual(state.qLog.find((x) => x.subj === "Português").a, 0, "erro conta a=0 na Nota Prevista");
assertEqual(state.customQuestions.length, 1, "customQuestions.length");
assertEqual(state.customQuestions[0].selfCheck, false, "clickable selfCheck=false");
assertEqual(state.customQuestions[0].ans, 1, "customQuestions ans");
assertEqual(state.customErrors.length, 1, "customErrors.length");
assertEqual(state.wrongQIds.length, 1, "wrongQIds.length");
assertEqual(reviewsScheduled, 1, "reviewsScheduled");

const r2 = importExternalQuestions({
  evt_ok_1: { id: "evt_ok_1", platform: "gran", sourceId: "2849103", date: "2026-12-09", ts: 1000, correct: true, doubt: false, hasFull: false, rawSubj: "Matemática", rawTopic: "Porcentagem", banca: "INDEPAC", ano: 2025, exam: "SETEC" }
});
assertEqual(r2.added, 0, "idempotencia added");
assertEqual(r2.upgraded, 0, "idempotencia upgraded");

const r3 = importExternalQuestions({
  evt_ok_1: Object.assign({}, gOk, { id: "evt_ok_1", date: "2026-12-09", ts: 1000, correct: true, doubt: true, hasFull: true, exam: "SETEC" })
});
assertEqual(r3.added, 0, "upgrade sem duplicar contagem");
assertEqual(r3.upgraded, 1, "upgrade contado");
assertEqual(state.qLog.reduce((a, x) => a + x.n, 0), 2, "total qLog preservado");
assertEqual(state.customErrors.length, 2, "customErrors atualizado com duvida");
assertEqual(state.customErrors[0].mot, "Acertei com dúvida / chute", "motivo duvida");

// Salvar questão SEM responder (savedOnly: true): entra APENAS no Banco (real: true), sem entrar em qLog, Nota Prevista ou Erros
const r4 = importExternalQuestions({
  evt_bank_only: Object.assign({}, gReal, { id: "evt_bank_only", date: "2026-12-09", ts: 3000, savedOnly: true, hasFull: true, exam: "SETEC" })
});
assertEqual(r4.savedOnly, 1, "r4.savedOnly");
assertEqual(r4.added, 0, "savedOnly nao entra em added");
assertEqual(state.qLog.reduce((a, x) => a + x.n, 0), 2, "savedOnly nao altera qLog/Nota Prevista");
assertEqual(state.customErrors.length, 2, "savedOnly nao entra em Caderno de Erros");
assertEqual(state.customQuestions[0].real, true, "savedOnly entra no Banco como real=true");
assertEqual(state.customQuestions[0].savedOnly, true, "savedOnly marcado no Banco");

print("   OK StudyEra index.html e importExternalQuestions");

/* ==================== 6. CONCURSO DE CADA QUESTÃO ==================== */
print("5) Validando o concurso de cada questão...");
const setecAntes = JSON.stringify([state.qLog, state.customErrors, state.customSessions]);
const mk = (id, exam, extra) => Object.assign({}, gWrong, { id, date: "2026-12-10", ts: 5000, hasFull: true, exam }, extra || {});
importExternalQuestions({ a: mk("tec_777001_a", "TJSP_X1"), b: mk("tec_777001_b", "SETEC") });
const errs777 = state.customErrors.filter((e) => /777001/.test(e.qid));
assertEqual(errs777.map((e) => e.exam).sort().join(), "SETEC,TJSP_X1", "mesma questão em 2 concursos = 1 erro em cada");
assertEqual(state.qLog.filter((x) => x.exam === "TJSP_X1").reduce((s, x) => s + x.n, 0), 1, "contagem no TJ-SP");
assertEqual(state.customSessions.filter((x) => x.exam === "TJSP_X1").length, 1, "sessão no TJ-SP");
importExternalQuestions({ c: mk("tec_777001_c", "TJSP_X1", { ts: 6000, correct: true, hasFull: false }) });
assertEqual(errs777.find((e) => e.exam === "TJSP_X1").stage, "cons", "acerto no TJ-SP baixa o erro do TJ-SP");
assert(errs777.find((e) => e.exam === "SETEC").stage !== "cons", "e não mexe no erro da SETEC");
importExternalQuestions({ d: mk("tec_777009_a", ""), e: mk("tec_777010_a", "NAO_EXISTE") });
assertEqual(state.customErrors.filter((e) => /77701?0?9?_/.test(e.qid) || /7770(09|10)/.test(e.qid)).every((e) => e.exam === "SETEC"), true, "sem concurso ou desconhecido = SETEC");
const old = JSON.parse(setecAntes);
assertEqual(old[1].every((e) => state.customErrors.some((x) => x.id === e.id && JSON.stringify(x) === JSON.stringify(e))), true, "erros antigos intactos");
print("   OK concurso de cada questão");
print("\nTODOS OS TESTES PASSARAM!");
