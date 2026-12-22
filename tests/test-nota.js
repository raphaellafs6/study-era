// Confere a nota prevista por edital com exemplos feitos à mão. Rodar: node tests/test-nota.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r/g, '');
const fn = n => { const a = html.indexOf('\nfunction ' + n + '('); assert(a >= 0, 'não achei ' + n); const l = html.indexOf('\n', a + 1), one = html.slice(a + 1, l < 0 ? undefined : l); return /\}\s*$/.test(one) ? one : html.slice(a + 1, html.indexOf('\n}\n', a) + 2); };
const src = ['normTxt', 'edKey', 'edFmt', 'edMinTxt', 'edSoArredondou', 'edNaoZerar', 'calcNotaEdital', 'edTemDesconto'].map(fn).join('\n');
const { calc, desc, zero } = new Function(`const ED_MIN_TIPOS = { acertos: 'acertos', pontos: 'pontos', pct: '%' }, NOTA_SHRINK_K = 10, NOTA_SOLID_N = 30;\n${src}\nreturn { calc: calcNotaEdital, desc: edTemDesconto, zero: edNaoZerar };`)();
const L = (nome, q, peso, extra) => Object.assign({ nome, prova: '', materias: [], q, peso, min: null }, extra);
const R = (p, n = 100, cov = 1) => ({ p, n, cov }), perto = (a, b, m) => assert(Math.abs(a - b) < 0.005, `${m}: deu ${a}, esperado ${b}`);
let n = 0; const t = (nome, f) => { f(); n++; console.log('ok  ' + nome); };

t('valor por questão: 6 + 7 + 16 = 29 acertos × 2,5 = 72,5', () => {
  const x = calc({ pesoModo: 'questao', totalPts: 100, dist: [L('Port', 10, 2.5), L('Mat', 10, 2.5), L('Esp', 20, 2.5)] }, [R(.6), R(.7), R(.8)]);
  perto(x.nota, 72.5, 'nota'); perto(x.acertos, 29, 'acertos'); perto(x.max, 100, 'máximo'); assert.equal(x.conf, 'alta');
});
t('valores diferentes: 10×1×0,5 + 20×2×0,75 = 5 + 30 = 35 de 50', () => {
  const x = calc({ pesoModo: 'questao', dist: [L('A', 10, 1), L('B', 20, 2)] }, [R(.5), R(.75)]); perto(x.nota, 35, 'nota'); perto(x.max, 50, 'máximo');
});
t('média com pesos 1 e 2, escala 0 a 10: (12/18 + 2×0,8) / 3 × 10 = 7,56', () => {
  const x = calc({ pesoModo: 'media', totalPts: 10, dist: [L('Port', 12, 1, { prova: 'Básicos' }), L('RL', 6, 1, { prova: 'Básicos' }), L('Esp', 30, 2, { prova: 'Específicos' })] }, [R(.5), R(1), R(.8)]);
  perto(x.nota, 7.5556, 'nota'); perto(x.acertos, 36, 'acertos'); perto(x.k.reduce((a, b) => a + b, 0), 1, 'pesos somam 1');
});
t('tudo certo = nota máxima; tudo errado = zero; margem nunca passa dos limites', () => {
  const c = { pesoModo: 'questao', dist: [L('A', 40, 2.5)] }, a = calc(c, [R(1)]), b = calc(c, [R(0)]);
  perto(a.nota, 100, 'máxima'); perto(b.nota, 0, 'zero'); assert(a.hi <= 100 && a.lo < 100 && b.lo >= 0 && b.hi > 0);
});
t('mínimos: pontos na prova geral, acertos e porcentagem na matéria', () => {
  const x = calc({ pesoModo: 'questao', min: { valor: 50, tipo: 'pontos' }, dist: [L('A', 20, 2.5, { min: { valor: 12, tipo: 'acertos' } }), L('B', 20, 2.5, { min: { valor: 40, tipo: 'pct' } })] }, [R(.4), R(.95, 500)]);
  assert.deepEqual(x.mins.map(m => [m.nome, +m.v.toFixed(2), m.st]), [['Nota geral', 67.5, 'ok'], ['A', 8, 'abaixo'], ['B', 95, 'ok']]);
});
t('mínimo com pouca folga vira risco', () => assert.equal(calc({ pesoModo: 'questao', min: { valor: 50, tipo: 'pct' }, dist: [L('A', 40, 2.5)] }, [R(.53)]).mins[0].st, 'risco'));
t('na média, mínimo em pontos é da prova inteira e aparece uma vez', () => {
  const m = { valor: 5, tipo: 'pontos' }, x = calc({ pesoModo: 'media', totalPts: 10, dist: [L('P', 10, 1, { prova: 'X', min: m }), L('Q', 10, 1, { prova: 'X', min: m }), L('E', 20, 3, { prova: 'Y' })] }, [R(.2), R(.6), R(.9)]);
  assert.deepEqual(x.mins.map(a => [a.nome, +a.v.toFixed(2), a.st]), [['X', 4, 'abaixo']]);
});
t('regra faltando: não inventa nota, mas diz o que falta', () => {
  const x = calc({ pesoModo: '', dist: [L('A', 10, null), L('B', 10, 2)] }, [R(.5), R(.5)]); assert.equal(x.nota, undefined); assert.equal(x.falta.length, 2); perto(x.acertos, 10, 'acertos');
  assert.equal(calc({ pesoModo: 'questao', dist: [] }, []).nota, undefined); assert.equal(calc({ pesoModo: 'questao', dist: [L('A', null, 1)] }, [R(.5)]).acertos, null);
  assert(calc({ pesoModo: 'media', dist: [L('A', 10, 1, { prova: 'X' }), L('B', 10, 2, { prova: 'X' })] }, [R(.5), R(.5)]).falta.length);
});
t('poucas questões ou poucos assuntos = confiança menor e margem maior', () => {
  const c = { pesoModo: 'questao', dist: [L('A', 40, 2.5)] }, a = calc(c, [R(.7, 300, 1)]), b = calc(c, [R(.7, 5, 1)]), m = calc(c, [R(.7, 15, .6)]), s = calc(c, [R(.7, 300, .2)]);
  assert.deepEqual([a.conf, b.conf, m.conf, s.conf], ['alta', 'baixa', 'media', 'baixa']); assert(b.hi - b.lo > a.hi - a.lo);
});
t('desconto por erro: reconhece, sem confundir com questão anulada', () => {
  ['Cada resposta errada anula uma certa.', 'Será descontado 0,5 ponto por questão errada', 'Item com erro terá pontuação negativa'].forEach(s => assert(desc(s), s));
  ['Questões anuladas serão consideradas certas para todos.', 'Não haverá desconto por questão errada.', 'Dividir 100 pelo número de questões.', ''].forEach(s => assert(!desc(s), s));
});
t('70 questões valendo 100 pontos (100/70 = 1,43 arredondado): a nota é acertos x 100 / 70', () => {
  const D = [['LP', 15], ['MAT', 10], ['RL', 5], ['NAP', 10], ['ESP', 30]].map(([m, q]) => L(m, q, 1.43, { min: { valor: 1, tipo: 'acertos' } })), c = { pesoModo: 'questao', totalQ: 70, totalPts: 100, min: { valor: 50, tipo: 'pontos' }, dist: D };
  const r = calc(c, [R(.8), R(.6), R(.6), R(.5), R(.4)]); perto(r.acertos, 38, 'acertos'); perto(r.max, 100, 'máximo'); perto(r.nota, 38 * 100 / 70, 'nota'); assert.equal(r.mins.length, 6);
  assert.equal(calc(c, [R(.8), R(0), R(.6), R(.5), R(.4)]).mins.find(m => m.nome === 'MAT').st, 'abaixo');
});
t('não pode zerar: reconhece a regra, sem confundir', () => {
  ['nota igual ou superior a 50 e não zerar em nenhum dos componentes dessa prova', 'Será eliminado o candidato que zerar qualquer disciplina', 'no mínimo 1 (um) acerto em cada matéria'].forEach(s => assert(zero(s), s));
  ['A prova será avaliada na escala de 0 (zero) a 100 (cem) pontos.', 'Dividir 100 pelo número de questões.', ''].forEach(s => assert(!zero(s), s));
});
console.log(`\n${n} exemplos conferidos.`);
