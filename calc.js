// 社務所レジの計算と記録の操作。画面には触れない（calc.test.js で確かめるため分離）。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Calc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DAYS = ['大晦日夜〜元日', '1月2日', '1月3日'];
  const DENOMS = [10000, 5000, 2000, 1000, 500, 100, 50, 10, 5, 1];
  // 会計を通さず、箱の中身を数えて記録するもの
  const BOXES = [['saisen', 'お賽銭'], ['omikuji', 'おみくじ']];
  const DEFAULT_PRODUCTS = [
    ['御守り', 800], ['神宮大麻', 1100], ['神社大麻', 800],
    ['神宮・神社大麻セット', 1900], ['神社木札', 1300], ['神札', 800],
  ];

  const newDay = () => ({ closedAt: null, float: 0, till: {}, saisen: [], omikuji: [] });
  function newState() {
    return {
      v: 1, mode: 'practice', day: 0, nextId: 1, nextPid: DEFAULT_PRODUCTS.length + 1,
      products: DEFAULT_PRODUCTS.map(([name, price], i) => ({ id: i + 1, name, price })),
      days: DAYS.map(newDay), sales: [], cart: {}, received: 0, saisenDraft: {}, omikujiDraft: {},
    };
  }

  // おみくじ欄がなかった頃の記録に、空の欄を足す
  function upgrade(st) {
    for (const [k] of BOXES) {
      st[`${k}Draft`] ??= {};
      for (const d of st.days) d[k] ??= [];
    }
    return st;
  }

  const denomTotal = (c) => DENOMS.reduce((s, d) => s + d * (c[d] || 0), 0);
  const isCounted = (c) => DENOMS.some((d) => c[d] !== undefined);

  function cartLines(st) {
    return st.products.filter((p) => st.cart[p.id] > 0)
      .map((p) => ({ pid: p.id, name: p.name, price: p.price, qty: st.cart[p.id] }));
  }
  const linesTotal = (lines) => lines.reduce((s, l) => s + l.price * l.qty, 0);

  function addToCart(st, pid, n) {
    const q = Math.min(999, Math.max(0, (st.cart[pid] || 0) + n));
    if (q) st.cart[pid] = q; else delete st.cart[pid];
  }

  function checkout(st, at) {
    const items = cartLines(st);
    const total = linesTotal(items);
    if (!items.length) return { error: '商品が選ばれていません' };
    if (st.received < total) return { error: '預かり額が足りません' };
    const sale = {
      id: st.nextId++, day: st.day, at, items, total,
      received: st.received, change: st.received - total, voidedAt: null,
    };
    st.sales.push(sale);
    st.cart = {};
    st.received = 0;
    return { sale };
  }

  function setVoid(st, id, at) {
    const s = st.sales.find((x) => x.id === id);
    if (s) s.voidedAt = at || null;
    return s;
  }

  // day に null を渡すと3日間の合計
  function summary(st, day) {
    const inDay = (d) => day === null || d === day;
    const rows = new Map();
    const order = (pid) => { const i = st.products.findIndex((p) => p.id === pid); return i < 0 ? 1e6 + pid : i; };
    let sales = 0, count = 0, voided = 0;
    for (const s of st.sales) {
      if (!inDay(s.day)) continue;
      if (s.voidedAt) { voided++; continue; }
      count++;
      sales += s.total;
      for (const l of s.items) {
        const key = JSON.stringify([l.pid, l.name, l.price]);
        const r = rows.get(key) || { pid: l.pid, name: l.name, price: l.price, qty: 0, amount: 0 };
        r.qty += l.qty;
        r.amount += l.qty * l.price;
        rows.set(key, r);
      }
    }
    const box = {};
    for (const [k] of BOXES) {
      box[k] = 0;
      st.days.forEach((d, i) => {
        if (inDay(i)) for (const e of d[k]) if (!e.voidedAt) box[k] += denomTotal(e.counts);
      });
    }
    const out = {
      rows: [...rows.values()].sort((a, b) => order(a.pid) - order(b.pid) || a.price - b.price),
      sales, count, voided, ...box, grand: BOXES.reduce((n, [k]) => n + box[k], sales),
    };
    if (day !== null) {
      const d = st.days[day];
      out.float = d.float;
      out.expected = d.float + sales;
      out.counted = isCounted(d.till);
      out.till = denomTotal(d.till);
      out.diff = out.counted ? out.till - out.expected : null;
    }
    return out;
  }

  // 実際の日付から見た区分。午前4時までは前日の続きとみなす。期間外は null。
  function expectedDay(date) {
    const t = new Date(date.getTime());
    t.setHours(t.getHours() - 4);
    const md = (t.getMonth() + 1) * 100 + t.getDate();
    return { 1231: 0, 101: 0, 102: 1, 103: 2 }[md] ?? null;
  }

  function closeDay(st, at) {
    if (st.day >= DAYS.length - 1) return false;
    st.days[st.day].closedAt = at;
    st.day++;
    return true;
  }
  function reopenPrevDay(st) {
    if (st.day === 0) return false;
    st.day--;
    st.days[st.day].closedAt = null;
    return true;
  }

  // 品目と釣銭準備金は残し、会計・賽銭・おみくじ・現金の記録だけ消す
  function clearRecords(st, mode) {
    const n = newState();
    n.mode = mode;
    n.products = st.products;
    n.nextPid = st.nextPid;
    n.days.forEach((d, i) => { d.float = st.days[i].float; });
    return n;
  }

  const pad = (n) => String(n).padStart(2, '0');
  function fmtTime(ms) {
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  const denomName = (d) => (d >= 1000 ? `${d}円札` : `${d}円玉`);

  const toCsv = (rows) => '\uFEFF' + rows.map((r) => r.map((v) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n') + '\r\n';

  // 取消分は金額0で残す。「金額」列を合計すると総計に一致する。
  function detailCsv(st) {
    const rows = [['区分', '種類', '番号', '日時', '状態', '品名', '単価', '数量', '金額']];
    DAYS.forEach((name, i) => {
      for (const s of st.sales) if (s.day === i) for (const l of s.items) {
        rows.push([name, '売上', s.id, fmtTime(s.at), s.voidedAt ? '取消' : '', l.name, l.price, l.qty, s.voidedAt ? 0 : l.price * l.qty]);
      }
      for (const [k, label] of BOXES) st.days[i][k].forEach((e, n) => {
        for (const d of DENOMS) if (e.counts[d]) {
          rows.push([name, label, n + 1, fmtTime(e.at), e.voidedAt ? '取消' : '', denomName(d), d, e.counts[d], e.voidedAt ? 0 : d * e.counts[d]]);
        }
      });
    });
    return toCsv(rows);
  }

  function summaryCsv(st) {
    const rows = [['区分', '項目', '単価', '数量', '金額']];
    [0, 1, 2, null].forEach((day) => {
      const name = day === null ? '3日間合計' : DAYS[day];
      const s = summary(st, day);
      for (const r of s.rows) rows.push([name, r.name, r.price, r.qty, r.amount]);
      rows.push([name, '売上計', '', '', s.sales], ...BOXES.map(([k, label]) => [name, `${label}計`, '', '', s[k]]), [name, '総計', '', '', s.grand]);
      if (day !== null) {
        rows.push([name, '釣銭準備金', '', '', s.float], [name, '手元の現金', '', '', s.counted ? s.till : '未入力'],
          [name, '現金の差額', '', '', s.counted ? s.diff : '未入力']);
      }
    });
    return toCsv(rows);
  }

  return { DAYS, DENOMS, BOXES, newState, upgrade, denomTotal, denomName, cartLines, linesTotal, addToCart, checkout, setVoid,
    summary, expectedDay, closeDay, reopenPrevDay, clearRecords, fmtTime, detailCsv, summaryCsv };
});
