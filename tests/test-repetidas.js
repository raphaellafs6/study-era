// Confere que a mesma questão do Tec/Gran não conta duas vezes. Rodar: node tests/test-repetidas.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r/g, '');
const a0 = html.indexOf('\nfunction tirarQuestoesRepetidas('); assert(a0 >= 0);
const tirar = new Function(html.slice(a0, html.indexOf('\n}\n', a0) + 2) + '\nreturn tirarQuestoesRepetidas;')();
let n = 0; const t = (nome, f) => { f(); n++; console.log('ok  ' + nome); };
const D = '2026-12-23', ql = (tid, n, a, x) => Object.assign({ id: `extql_${D}_tec_portugues_${tid || 'none'}_ambos_SETEC`, d: D, subj: 'Português', tid, n, a, ts: 7, exam: 'SETEC' }, x);
const se = (nome, n, a, x) => Object.assign({ id: `extqs_${D}_tec_portugues_${nome}_SETEC`, date: D, subj: 'Português', n, a, min: 0, exam: 'SETEC' }, x);
const v = st => st.qLog.map(e => [e.tid, e.a + '/' + e.n]);
t('caso de 23/12: a mesma errada com e sem assunto vira uma só, e rodar de novo não muda nada', () => { const st = { qLog: [ql('', 1, 0), ql('pb2', 1, 0), ql('p5', 5, 4, { ts: 9 })], customSessions: [se('x', 1, 0), se('y', 5, 4)] }; assert(tirar(st, D)); assert.deepEqual(v(st), [['pb2', '0/1'], ['p5', '4/5']]); assert.equal(st.qLog[0].repetida.n, 1); assert.equal(tirar(st, D), false); });
t('contador igual ao histórico: não mexe', () => { const st = { qLog: [ql('', 1, 0), ql('pb2', 1, 0)], customSessions: [se('x', 2, 0)] }, j = JSON.stringify(st); assert.equal(tirar(st, D), false); assert.equal(JSON.stringify(st), j); });
t('horário diferente, ou sessão apagada por você: não mexe', () => { assert.equal(tirar({ qLog: [ql('', 1, 0), ql('pb2', 1, 0, { ts: 8 })], customSessions: [se('x', 1, 0)] }, D), false); assert.equal(tirar({ qLog: [ql('', 1, 0), ql('pb2', 1, 0)], customSessions: [] }, D), false); });
t('com a lista de questões: tira só a repetida, fica o registro com assunto', () => { const st = { qLog: [ql('', 3, 2, { qs: { a: 1, b: 1, c: 0 } }), ql('pb2', 1, 1, { qs: { a: 1 }, ts: 3 })], customSessions: [se('x', 3, 2)] }; assert(tirar(st, D)); assert.deepEqual(v(st), [['', '1/2'], ['pb2', '1/1']]); assert.equal(tirar(st, D), false); });
t('dois aparelhos chegam ao mesmo resultado, em qualquer ordem', () => { const mk = () => [ql('p3', 1, 1, { qs: { a: 1 } }), ql('p5', 2, 1, { qs: { a: 1, b: 0 } })], x = { qLog: mk(), customSessions: [] }, y = { qLog: mk().reverse(), customSessions: [] }; tirar(x, D); tirar(y, D); assert.deepEqual(v(x).sort(), v(y).sort()); assert.equal(x.qLog.reduce((s, e) => s + e.n, 0), 2); });
t('a mesma questão em outro concurso conta nos dois', () => { const st = { qLog: [ql('p3', 1, 1, { qs: { a: 1 } }), ql('p3', 1, 1, { id: `extql_${D}_tec_portugues_p3_ambos_X`, exam: 'X', qs: { a: 1 } })], customSessions: [] }; assert.equal(tirar(st, D), false); });
t('sessão repetida com tempo anotado não é apagada; lista antiga é limpa', () => { const st = { qLog: [ql('p3', 1, 1, { d: '2026-12-01', qs: { a: 1 } })], customSessions: [se('x', 1, 1, { qs: { a: 1 }, tid: 'p3' }), se('y', 1, 1, { qs: { a: 1 }, min: 30 })] }; assert(tirar(st, D)); assert.equal(st.customSessions[1].n, 0); assert.equal(st.customSessions[1].min, 30); assert(!st.qLog[0].qs); assert.equal(st.qLog[0].n, 1); });
console.log(`\n${n} exemplos conferidos.`);
