const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('./calc.js');

const T = new Date(2026, 11, 31, 23, 50).getTime();
function sell(st, cart, received, at = T) {
  st.cart = { ...cart };
  st.received = received;
  return C.checkout(st, at);
}

test('合計と釣銭、会計後は空に戻る', () => {
  const st = C.newState();
  C.addToCart(st, 1, 1); C.addToCart(st, 1, 1); C.addToCart(st, 2, 1);
  st.received = 5000;
  const { sale } = C.checkout(st, T);
  assert.equal(sale.total, 2700);
  assert.equal(sale.change, 2300);
  assert.deepEqual(st.cart, {});
  assert.equal(st.received, 0);
});
test('数量は0より下がらない', () => {
  const st = C.newState();
  C.addToCart(st, 1, 1); C.addToCart(st, 1, -1); C.addToCart(st, 1, -1);
  assert.deepEqual(st.cart, {});
});
test('預かり不足と空の会計は確定できない', () => {
  const st = C.newState();
  assert.ok(sell(st, { 1: 1 }, 799).error);
  assert.ok(sell(st, {}, 1000).error);
  assert.equal(st.sales.length, 0);
  assert.equal(sell(st, { 1: 1 }, 800).sale.change, 0);
});
test('取消で減り、戻すと元どおり', () => {
  const st = C.newState();
  sell(st, { 1: 1 }, 800);
  const { sale } = sell(st, { 4: 2 }, 5000);
  C.setVoid(st, sale.id, T);
  let s = C.summary(st, 0);
  assert.equal(s.sales, 800); assert.equal(s.voided, 1); assert.equal(s.rows.length, 1);
  C.setVoid(st, sale.id, null);
  assert.equal(C.summary(st, 0).sales, 4600);
});
test('価格変更・品目削除をしても過去の会計は変わらない', () => {
  const st = C.newState();
  sell(st, { 1: 1 }, 800);
  st.products[0].price = 1000;
  sell(st, { 1: 1 }, 1000);
  let s = C.summary(st, 0);
  assert.equal(s.sales, 1800);
  assert.deepEqual(s.rows.map((r) => [r.price, r.qty]), [[800, 1], [1000, 1]]);
  st.products.shift();
  assert.equal(C.summary(st, 0).sales, 1800);
});
test('賽銭は複数回を足し、取消した分は除く。現金差額には混ざらない', () => {
  const st = C.newState();
  st.days[0].float = 20000;
  sell(st, { 1: 1 }, 1000);
  assert.equal(C.summary(st, 0).diff, null);
  st.days[0].saisen.push({ at: T, counts: { 1000: 2, 100: 3, 5: 7, 1: 4 }, voidedAt: null });
  st.days[0].saisen.push({ at: T, counts: { 10000: 1 }, voidedAt: null });
  st.days[0].saisen.push({ at: T, counts: { 500: 1 }, voidedAt: T });
  st.days[0].till = { 10000: 2, 500: 1, 100: 2 };
  const s = C.summary(st, 0);
  assert.equal(s.saisen, 12339);
  assert.equal(s.grand, 13139);
  assert.equal(s.expected, 20800);
  assert.equal(s.diff, -100);
});
test('おみくじは賽銭と別に集計し、総計とCSVに入り、現金差額には混ざらない', () => {
  const st = C.newState();
  sell(st, { 1: 1 }, 800);
  st.days[0].saisen.push({ at: T, counts: { 100: 1 }, voidedAt: null });
  st.days[0].omikuji.push({ at: T, counts: { 100: 12 }, voidedAt: null });
  st.days[1].omikuji.push({ at: T, counts: { 500: 1 }, voidedAt: T });
  const s = C.summary(st, null);
  assert.deepEqual([s.saisen, s.omikuji, s.grand], [100, 1200, 2100]);
  assert.equal(C.summary(st, 0).expected, 800);
  assert.match(C.summaryCsv(st), /3日間合計,おみくじ計,,,1200/);
  assert.match(C.detailCsv(st), /おみくじ,1,.*,100円玉,100,12,1200/);
  assert.deepEqual(C.clearRecords(st, 'live').days[0].omikuji, []);
});
test('おみくじ欄がない頃の記録も読める', () => {
  const st = C.newState();
  delete st.omikujiDraft;
  st.days.forEach((d) => delete d.omikuji);
  st.days[0].saisen.push({ at: T, counts: { 100: 1 }, voidedAt: null });
  C.upgrade(st);
  assert.deepEqual(st.omikujiDraft, {});
  assert.equal(C.summary(st, null).grand, 100);
});
test('大晦日と元日は同じ区分、日の切り替えは手動', () => {
  const st = C.newState();
  sell(st, { 1: 1 }, 800, T);
  sell(st, { 1: 1 }, 800, new Date(2027, 0, 1, 10).getTime());
  assert.equal(C.summary(st, 0).sales, 1600);
  assert.equal(C.expectedDay(new Date(2026, 11, 31, 22)), 0);
  assert.equal(C.expectedDay(new Date(2027, 0, 1, 0, 5)), 0);
  assert.equal(C.expectedDay(new Date(2027, 0, 2, 1)), 0);
  assert.equal(C.expectedDay(new Date(2027, 0, 2, 8)), 1);
  assert.equal(C.expectedDay(new Date(2027, 0, 3, 8)), 2);
  assert.equal(C.expectedDay(new Date(2026, 11, 28, 8)), null);
  assert.equal(C.expectedDay(new Date(2027, 0, 4, 8)), null);
});
test('日別の和が3日間合計と一致し、締めた日の取消も元の日に効く', () => {
  const st = C.newState();
  const a = sell(st, { 1: 3 }, 3000).sale;
  st.days[0].saisen.push({ at: T, counts: { 100: 5 }, voidedAt: null });
  assert.ok(C.closeDay(st, T)); sell(st, { 2: 1 }, 1100);
  assert.ok(C.closeDay(st, T)); sell(st, { 3: 1, 5: 1 }, 10000);
  assert.equal(C.closeDay(st, T), false);
  const eq = () => assert.equal([0, 1, 2].reduce((n, d) => n + C.summary(st, d).grand, 0), C.summary(st, null).grand);
  eq();
  assert.equal(C.summary(st, null).grand, 2400 + 500 + 1100 + 2100);
  C.setVoid(st, a.id, T);
  assert.equal(C.summary(st, 0).sales, 0);
  assert.equal(C.summary(st, 1).sales, 1100);
  eq();
  assert.ok(C.reopenPrevDay(st));
  assert.equal(st.day, 1);
  assert.equal(st.days[1].closedAt, null);
});
test('本番開始で記録だけ消え、品目と準備金は残る', () => {
  const st = C.newState();
  st.products[0].price = 1000; st.days[0].float = 30000;
  sell(st, { 1: 1 }, 1000);
  const n = C.clearRecords(st, 'live');
  assert.equal(n.mode, 'live'); assert.equal(n.sales.length, 0);
  assert.equal(n.products[0].price, 1000); assert.equal(n.days[0].float, 30000);
});
test('明細CSVの金額列の合計が総計と一致する', () => {
  const st = C.newState();
  st.products[0].name = '御守り,"大"';
  sell(st, { 2: 2 }, 5000);
  C.setVoid(st, sell(st, { 3: 1 }, 800).sale.id, T);
  st.days[0].saisen.push({ at: T, counts: { 10: 3 }, voidedAt: null });
  const csv = C.detailCsv(st);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  const sum = csv.trim().split('\r\n').slice(1).reduce((n, r) => n + Number(r.split(',').pop()), 0);
  assert.equal(sum, C.summary(st, null).grand);
  sell(st, { 1: 1 }, 800);
  assert.match(C.detailCsv(st), /"御守り,""大"""/);
  assert.match(C.summaryCsv(st), /3日間合計,総計,,,3030/);
});
