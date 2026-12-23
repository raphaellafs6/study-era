/* Print da questão — rode na raiz: node tests/test-print.mjs */
import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert/strict';
import { podeJuntar, oQueFalta } from '../extension/src/print.js';
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const pega = n => { const i = html.indexOf(`\nfunction ${n}(`); assert.ok(i >= 0, 'não achei ' + n); const f = html.indexOf('\n}\n', i); return html.slice(i, f + 3); };
const ctx = { normTxt: s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim() };
vm.createContext(ctx); vm.runInContext(pega('printMarcada') + pega('printLinhas'), ctx);
let n = 0; const t = (nome, f) => { f(); n++; console.log('ok', nome); };
const op = ['um', 'dois', 'A casa é bela.', 'quatro'];
t('acha a marcada pelo texto, pela letra e pela letra com texto', () => {
  assert.equal(ctx.printMarcada('Enunciado\nMarquei: dois', op), 1);
  assert.equal(ctx.printMarcada('x\nMarquei: D', op), 3);
  assert.equal(ctx.printMarcada('x\nMarquei: B — a casa é bela.', op), 2, 'o texto vale mais que a letra');
  assert.equal(ctx.printMarcada('x\nMarquei: A — texto que mudou', op), 0);
  assert.equal(ctx.printMarcada('x\nMarquei: A casa é bela.', op), 2, 'não confunde o artigo A com a letra');
  assert.equal(ctx.printMarcada('x\nMarquei: A casa feia', op), -1);
  assert.equal(ctx.printMarcada('sem marcação', op), -1);
  assert.equal(ctx.printMarcada('Marquei: E', op), -1, 'letra que não existe na questão');
});
t('quebra linhas sem perder texto', () => {
  const m = s => s.length;
  assert.deepEqual([...ctx.printLinhas('aa bb cc', 5, m)], ['aa bb', 'cc']);
  assert.equal([...ctx.printLinhas('palavramuitogrande x', 6, m)].join('').replace(/ /g, ''), 'palavramuitograndex');
  assert.ok([...ctx.printLinhas('palavramuitogrande x', 6, m)].every(l => l.length <= 6));
});
const p = o => Object.assign({ key: 'tec:1', k: 1, w: 700, h: 1000, a: 0, b: 500, ts: 1000 }, o);
t('extensão: só junta partes seguidas da mesma questão', () => {
  assert.equal(podeJuntar(p(), p({ a: 400, b: 900 }), 2000), true);
  assert.equal(podeJuntar(p(), p({ a: 600, b: 1000 }), 2000), false, 'buraco no meio');
  assert.equal(podeJuntar(p(), p({ key: 'tec:2', a: 400, b: 900 }), 2000), false, 'outra questão');
  assert.equal(podeJuntar(p({ b: 1000 }), p({ a: 0, b: 1000 }), 2000), false, 'já estava completa');
  assert.equal(podeJuntar(p(), p({ a: 400, b: 900, h: 1100 }), 2000), false, 'a questão mudou de tamanho');
  assert.equal(podeJuntar(p(), p({ a: 400, b: 900, k: 1.25 }), 2000), false, 'o zoom mudou');
  assert.equal(podeJuntar(p(), p({ a: 400, b: 900 }), 1000 + 11 * 60000), false, 'faz tempo');
  assert.equal(podeJuntar(null, p(), 1), false);
});
t('extensão: diz de que lado falta', () => { assert.equal(oQueFalta(p()), 'baixo'); assert.equal(oQueFalta(p({ a: 300, b: 1000 })), 'cima'); assert.equal(oQueFalta(p({ a: 300, b: 700 })), 'ambos'); assert.equal(oQueFalta(p({ b: 999 })), ''); });
console.log(`\n${n} exemplos conferidos.`);
