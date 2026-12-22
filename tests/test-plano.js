// Confere as sugestões de estudo com exemplos feitos à mão. Rodar: node tests/test-plano.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r/g, '');
const fn = n => { const a = html.indexOf('\nfunction ' + n + '('); assert(a >= 0, 'não achei ' + n); return html.slice(a + 1, html.indexOf('\n}\n', a) + 2); };
const { T, F, S } = new Function(`${/const AD_MIN = .*/.exec(html)[0]}\n${fn('adaptTopic')}\n${fn('adaptFill')}\n${fn('splitQuestions')}\nreturn { T: adaptTopic, F: adaptFill, S: splitQuestions };`)();
const x = o => Object.assign({ base: 50, n: 0, a: 0, rn: 0, ra: 0, pend: 0, recorr: 0, real: 0, revs: 0, studied: true, nivel: null, peso: 0.7, left: 60, idle: 5, nome: 'crase' }, o);
let n = 0; const t = (nome, f) => { f(); n++; console.log('ok  ' + nome); };
t('aprendeu: sai das sugestões', () => { assert(T(x({ n: 40, a: 36 })).learned); assert(T(x({ nivel: 'Domino' })).learned); });
t('não aprendeu se há erro, revisão, poucas questões ou nível Fraco marcado', () => {
  [{ pend: 1 }, { revs: 1 }, { nivel: 'Fraco' }, { n: 10, a: 10 }, { rn: 20, ra: 12 }].forEach(o => assert(!T(x(Object.assign({ n: 40, a: 36 }, o))).learned, JSON.stringify(o)));
});
t('evolução recente conta: 72% no total e 90% nas últimas = aprendeu', () => assert(T(x({ n: 50, a: 36, rn: 20, ra: 18 })).learned));
t('quem já sabe volta com poucas questões depois de 10 dias parado', () => { const r = T(x({ n: 40, a: 36, idle: 12 })); assert(r.manter && r.min === 20 && r.tipo === 'Questões reais' && /12 dias/.test(r.why)); assert(T(x({ n: 40, a: 36, idle: 9 })).learned); });
t('tipo certo para cada situação', () => {
  assert.equal(T(x({ studied: false })).tipo, 'Teoria'); assert.equal(T(x({ n: 30, a: 15, pend: 4 })).tipo, 'Caderno de erros'); assert.equal(T(x({ n: 30, a: 20, pend: 1, recorr: 1 })).tipo, 'Caderno de erros');
  assert.equal(T(x({ n: 30, a: 21, revs: 1 })).tipo, 'Revisão'); assert.equal(T(x({ n: 20, a: 10 })).tipo, 'Revisão'); assert.equal(T(x({ n: 12, a: 9 })).tipo, 'Questões reais');
});
t('erro repetido, erro em questão real e piora sobem; melhora e estudo de hoje descem', () => {
  const b = T(x({ n: 40, a: 26, pend: 2 })).score;
  assert(T(x({ n: 40, a: 26, pend: 2, recorr: 1 })).score > b); assert(T(x({ n: 40, a: 26, pend: 2, real: 1 })).score > b); assert(T(x({ n: 40, a: 26, pend: 2, rn: 20, ra: 8 })).score > b);
  assert(T(x({ n: 40, a: 26, pend: 2, rn: 20, ra: 18 })).score < b); assert(T(x({ n: 40, a: 26, pend: 2, idle: 0 })).score < b);
});
t('perto da prova: assunto novo que cai pouco desce, erro pendente sobe', () => {
  assert(T(x({ studied: false, peso: 0.3, left: 7 })).score < T(x({ studied: false, peso: 0.3 })).score); assert(T(x({ n: 30, a: 20, pend: 3, left: 7 })).score > T(x({ n: 30, a: 20, pend: 3 })).score);
});
t('toda sugestão tem motivo', () => [{}, { studied: false }, { n: 30, a: 22 }, { revs: 1 }].forEach(o => assert(T(x(o)).why)));
const c = (key, score, min, subj, last) => ({ key, score, min, subj, last: last || '', tipo: 'Questões reais' }), sum = (l, d) => l.filter(y => y.date === d).reduce((s, y) => s + y.min, 0);
t('respeita o tempo livre, não repete assunto e varia a matéria', () => {
  const r = F([c('a', 90, 45, 'P'), c('b', 80, 45, 'P'), c('c', 70, 45, 'P'), c('d', 60, 45, 'M')], [{ date: '1', free: 120 }, { date: '2', free: 60 }]);
  assert(sum(r, '1') <= 120 && sum(r, '2') <= 60); assert.equal(new Set(r.map(y => y.key)).size, r.length); assert(r.filter(y => y.date === '1').some(y => y.subj === 'M'));
});
t('dia cheio não recebe nada; depois da prova também não', () => { assert.equal(F([c('a', 9, 45, 'P')], [{ date: '1', free: 10 }]).length, 0); assert.equal(F([c('a', 9, 45, 'P', '2027-01-16')], [{ date: '2027-01-17', free: 300 }]).length, 0); });
const q = (key, g, w, o) => Object.assign({ key, g, w, score: 50, sabe: false, idleQ: 5, qn: 20 }, o), tot = l => l.reduce((s, y) => s + y.n, 0), de = (l, g) => tot(l.filter(y => y.g === g));
const banco = ['P', 'M', 'E'].flatMap(g => [1, 2, 3, 4, 5, 6, 7, 8].map(i => q(g + i, g, g === 'E' ? 20 : 10, { score: 40 + i })));
t('questões do dia: total exato e divisão pelo peso (10, 10, 20)', () => { const r = S(banco, 40); assert.equal(tot(r), 40); assert.deepEqual([de(r, 'P'), de(r, 'M'), de(r, 'E')], [10, 10, 20]); [1, 7, 23, 30, 200].forEach(n => assert.equal(tot(S(banco, n)), n)); });
t('questões do dia: o que já sabe entra no rodízio quando está há mais tempo parado', () => { const r = S([q('a', 'P', 10, { score: 90 }), q('b', 'P', 10, { score: 80 }), q('c', 'P', 10, { sabe: true, idleQ: 20, score: 0 })], 10); assert.deepEqual(r.map(y => y.key).sort(), ['a', 'c']); });
t('questões do dia: assunto feito ontem dá a vez para outro', () => assert.equal(S([q('a', 'P', 10, { score: 60, idleQ: 0 }), q('b', 'P', 10, { score: 50, idleQ: 9 })], 5)[0].key, 'b'));
t('questões do dia: sempre cabe um assunto que já sabe', () => { const l = S(banco.concat(q('z', 'E', 20, { sabe: true, idleQ: 4, score: 0 })).map(y => y.key === 'z' ? y : Object.assign({}, y, { idleQ: null })), 30); assert(l.some(y => y.key === 'z')); assert.equal(tot(l), 30); assert.equal(de(l, 'E'), 15); });
t('questões do dia: não repete assunto e aceita lista vazia', () => { const r = S(banco, 100); assert.equal(new Set(r.map(y => y.key)).size, r.length); assert.equal(S([], 30).length, 0); assert.equal(S(banco, 0).length, 0); });
console.log(`\n${n} exemplos conferidos.`);
