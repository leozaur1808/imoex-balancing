/* Индексное инвестирование — логика дашборда (ванильный JS) */

const $ = (id) => document.getElementById(id);

const fmtNum = (v, digits = 2) =>
  Number(v).toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/* экранируем динамические значения перед подстановкой в innerHTML */
const esc = (v) => String(v).replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let me = null;   // { email, is_admin, commission_percent, index_id, spend_leftover }

async function api(path, opts = {}) {
  const r = await fetch(path, opts);
  if (r.status === 401) {
    window.location.href = '/login.html';
    throw new Error('Не аутентифицировано');
  }
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new Error(body.detail || `HTTP ${r.status}`);
  }
  return r.json();
}

const post = (path, body) => api(path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const patch = (path, body) => api(path, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/* ---------- уведомления (тосты) ---------- */

function toast(msg, kind = 'error') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  $('toasts').appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 350);
  }, 4000);
}

/* ---------- карточки-сводки ---------- */

function renderCards(p) {
  $('c-value').textContent = fmtNum(p.portfolio_value) + ' ₽';
  $('c-cost').textContent = fmtNum(p.cost_basis) + ' ₽';
  const pl = p.portfolio_value - p.cost_basis;
  const el = $('c-pl');
  const pct = p.cost_basis > 0 ? (pl / p.cost_basis) * 100 : 0;
  el.textContent = `${pl >= 0 ? '+' : ''}${fmtNum(pl)} ₽ (${pct.toFixed(2).replace('.', ',')}%)`;
  el.classList.toggle('pos', pl >= 0);
  el.classList.toggle('neg', pl < 0);
  $('c-held').textContent = `${p.n_held} / ${p.n_index}`;
  $('c-l1').textContent =
    p.l1_error === null || p.l1_error === undefined ? '—' : p.l1_error.toFixed(4).replace('.', ',') + ' %';
  $('trade-date').textContent = 'Котировки от ' + p.trade_date;
  $('empty-hint').hidden = p.n_held > 0;
}

/* Подпись L1-карточки: ошибка после последнего взноса (из отчёта). */
async function loadL1Subline() {
  const sub = $('c-l1-sub');
  try {
    const { rows } = await api('/api/report');
    // отчёт пуст, если последний прогон — импорт, или в нём не было покупок
    if (!rows.length || !rows.some((r) => r.buy_shares > 0)) { sub.hidden = true; return; }
    let l1 = 0;
    for (const r of rows) l1 += Math.abs((r.post_weight ?? 0) - (r.target_w ?? 0));
    sub.textContent = `после последнего взноса: ${(l1 / 2).toFixed(4).replace('.', ',')} %`;
    sub.hidden = false;
  } catch { sub.hidden = true; }
}

async function loadPortfolio() {
  const p = await api('/api/portfolio');
  renderCards(p);
  loadL1Subline();
  if (activeTab === 'holdings') renderTab(p.rows);
}

/* ---------- настройки ---------- */

function renderSettings() {
  $('settings-panel').hidden = false;
  $('set-commission').value = me.commission_percent;
  $('set-index').value = me.index_id;
  $('set-spend-leftover').checked = me.spend_leftover !== false;
  if (me.is_admin) $('admin-link').hidden = false;
}

function flashSettingsSaved() {
  $('settings-msg').hidden = false;
  setTimeout(() => { $('settings-msg').hidden = true; }, 2000);
}

async function saveSettings() {
  const commission = parseFloat($('set-commission').value);
  const indexId = $('set-index').value.trim();
  if (!(commission >= 0 && commission < 100)) {
    toast('Комиссия должна быть числом в диапазоне [0, 100).');
    return;
  }
  if (!/^[A-Za-z0-9]{1,32}$/.test(indexId)) {
    toast('ID индекса: 1–32 латинские буквы/цифры (например, IMOEX, MOEXBMI).');
    return;
  }
  const spendLeftover = $('set-spend-leftover').checked;
  try {
    await patch('/api/settings',
      { commission_percent: commission, index_id: indexId, spend_leftover: spendLeftover });
    me.commission_percent = commission;
    me.index_id = indexId;
    me.spend_leftover = spendLeftover;
    flashSettingsSaved();
    $('settings-details').removeAttribute('open');
    await loadPortfolio();
    if (activeTab === 'holdings') await loadTab();
  } catch (e) {
    toast(e.message);
  }
}

/* ---------- вкладки данных ---------- */

const RUN_STATUS_RU = { applied: 'применён', undone: 'отменён', imported: 'импорт' };
const TX_ACTION_RU = { BUY: 'Покупка', UNDO: 'Отмена' };

const TABS = {
  holdings: {
    load: async () => {
      const p = await api('/api/portfolio');
      const rows = p.rows;
      const total = rows.reduce((s, r) => s + r.value, 0);
      const wSum = rows.reduce((s, r) => s + r.weight, 0);
      for (const r of rows) {
        r.cur_w = total > 0 ? r.value / total * 100 : 0;
        r.dw = r.cur_w - (wSum > 0 ? r.weight / wSum * 100 : 0);
        // перевес — красный, недовес — синий
        r.__cls_dw = r.dw > 0.05 ? 'over' : r.dw < -0.05 ? 'under' : '';
      }
      return rows;
    },
    cols: [
      ['ticker', 'Тикер'], ['name', 'Название'],
      ['weight', 'Вес инд., %'], ['cur_w', 'Текущий вес, %'], ['dw', 'Δ к индексу'],
      ['price', 'Цена'], ['shares', 'Кол-во'],
      ['value', 'Стоимость, ₽'], ['cost_basis', 'Себестоимость, ₽'],
    ],
    fmt: {
      weight: (v) => Number(v).toFixed(2),
      cur_w: (v) => Number(v).toFixed(2),
      dw: (v) => (v >= 0 ? '+' : '') + Number(v).toFixed(2),
      price: (v) => fmtNum(v),
      value: (v) => fmtNum(v),
      cost_basis: (v) => fmtNum(v),
    },
  },
  transactions: {
    load: async () => {
      const { rows } = await api('/api/transactions');
      for (const r of rows) r.action_ru = TX_ACTION_RU[r.action] ?? r.action;
      return rows;
    },
    cols: [
      ['date', 'Дата'], ['ticker', 'Тикер'], ['action_ru', 'Действие'],
      ['shares', 'Кол-во'], ['price', 'Цена'],
      ['value', 'Сумма, ₽'], ['commission', 'Комиссия, ₽'],
    ],
    fmt: {
      price: (v) => fmtNum(v),
      value: (v) => fmtNum(v),
      commission: (v) => fmtNum(v, 4),
    },
  },
  runs: {
    load: async () => {
      const { rows } = await api('/api/runs');
      for (const r of rows) r.status_ru = RUN_STATUS_RU[r.status] ?? r.status;
      return rows;
    },
    cols: [
      ['id', '№'], ['date', 'Дата'], ['amount', 'Сумма, ₽'],
      ['trade_date', 'Дата сделки'], ['index_id', 'Индекс'],
      ['n_buys', 'Покупок'], ['status_ru', 'Статус'],
    ],
    fmt: {
      amount: (v) => (v === null || v === undefined ? '—' : fmtNum(v)),
    },
  },
  report: {
    load: async () => (await api('/api/report')).rows,
    cols: [
      ['ticker', 'Тикер'], ['shortnames', 'Название'], ['weight', 'Вес инд., %'],
      ['price_rub', 'Цена'], ['lot_size', 'Лот'],
      ['current_shares', 'Кол-во сейчас'], ['current_value', 'Стоимость сейчас'],
      ['buy_shares', 'Куплено, шт.'], ['buy_value', 'Куплено, ₽'], ['buy_comm', 'Комиссия'],
      ['post_value', 'Стоимость после'], ['post_weight', 'Вес после, %'],
      ['target_w', 'Целевой вес, %'], ['weight_diff', 'Δ веса'],
    ],
    fmt: {
      weight: (v) => Number(v).toFixed(2),
      price_rub: (v) => fmtNum(v),
      current_value: (v) => fmtNum(v),
      buy_value: (v) => fmtNum(v),
      buy_comm: (v) => fmtNum(v, 4),
      post_value: (v) => fmtNum(v),
      post_weight: (v) => Number(v).toFixed(2),
      target_w: (v) => Number(v).toFixed(2),
      weight_diff: (v) => Number(v).toFixed(2),
    },
  },
};

let activeTab = 'holdings';

function renderTab(rows) {
  const { cols, fmt = {} } = TABS[activeTab];
  const thead = $('tab-table').querySelector('thead');
  const tbody = $('tab-table').querySelector('tbody');
  thead.innerHTML = '<tr>' + cols.map(([, label]) => `<th>${label}</th>`).join('') + '</tr>';
  tbody.innerHTML = rows.map((row) => {
    const cells = cols.map(([key]) => {
      const v = row[key];
      const cell = v === null || v === undefined ? '' : (fmt[key] ? fmt[key](v) : v);
      const cls = row['__cls_' + key];
      return `<td${cls ? ` class="${cls}"` : ''}>${esc(cell)}</td>`;
    });
    // строки BUY во вкладке «Транзакции» получают кнопку правки (фактическая цена)
    if (activeTab === 'transactions' && row.action === 'BUY') {
      cells.push(`<td><button class="btn-icon" data-tx-id="${row.id}" data-price="${row.price}"
        data-comm="${row.commission}" data-ticker="${esc(row.ticker)}"
        title="Уточнить фактическую цену / комиссию (взносы считаются по легальным ценам закрытия t-1)">✎ цена</button></td>`);
    }
    return '<tr>' + cells.join('') + '</tr>';
  }).join('');
  if (activeTab === 'transactions' && rows.some((r) => r.action === 'BUY')) {
    thead.innerHTML += '<th>Факт</th>';
  }
  $('tab-empty').hidden = rows.length > 0;
}

async function loadTab() {
  const rows = await TABS[activeTab].load();
  renderTab(rows);
}

function setTabVisible(tab) {
  $('mgmt-positions').hidden = tab !== 'holdings';
}

/* ---------- управление позициями ---------- */

async function loadPositions() {
  const { rows } = await api('/api/positions');
  const tbody = $('pos-table').querySelector('tbody');
  tbody.innerHTML = rows.map((p) =>
    `<tr data-ticker="${esc(p.ticker)}">
       <td>${esc(p.ticker)}</td>
       <td>${p.shares}</td>
       <td>${fmtNum(p.avg_price, 4)}</td>
       <td>
         <button class="btn-icon" data-act="edit" title="Изменить кол-во / среднюю цену">✎</button>
         <button class="btn-icon danger" data-act="del" title="Удалить позицию">✕</button>
       </td>
     </tr>`).join('');
  $('pos-empty').hidden = rows.length > 0;
  $('pos-table').parentElement.style.display = rows.length ? '' : 'none';
}

function flash(msg, hiddenEl) {
  $(hiddenEl).textContent = msg;
  $(hiddenEl).hidden = false;
  setTimeout(() => { $(hiddenEl).hidden = true; }, 2000);
}

async function savePosition(ticker, shares, avgPrice) {
  await post('/api/positions', { ticker, shares, avg_price: avgPrice });
}

async function posAdd() {
  const ticker = $('pos-ticker').value.trim().toUpperCase();
  const shares = parseInt($('pos-shares').value, 10);
  const avg = parseFloat($('pos-avg').value);
  if (!ticker || !(shares > 0) || !(avg >= 0)) {
    toast('Укажите тикер, положительное кол-во и среднюю цену ≥ 0.');
    return;
  }
  try {
    await savePosition(ticker, shares, avg);
    $('pos-ticker').value = ''; $('pos-shares').value = ''; $('pos-avg').value = '';
    flash('Готово', 'pos-msg');
    await loadPositions();
    await loadPortfolio();
    if (activeTab === 'holdings') await loadTab();
  } catch (e) { toast(e.message); }
}

async function posEdit(tr) {
  const ticker = tr.dataset.ticker;
  const cells = tr.querySelectorAll('td');
  const shares0 = cells[1].textContent;
  const avg0 = cells[2].textContent;
  const shares = prompt(`Кол-во бумаг ${ticker}`, shares0);
  if (shares === null) return;
  const avg = prompt(`Средняя цена ${ticker}`, avg0);
  if (avg === null) return;
  const s = parseInt(shares, 10);
  const a = parseFloat(avg);
  if (!(s >= 0) || isNaN(a) || a < 0) { toast('Некорректное число'); return; }
  try {
    await savePosition(ticker, s, a);
    await loadPositions();
    await loadPortfolio();
    if (activeTab === 'holdings') await loadTab();
  } catch (e) { toast(e.message); }
}

async function posDelete(tr) {
  const ticker = tr.dataset.ticker;
  if (!confirm(`Удалить позицию ${ticker}?`)) return;
  try {
    await api('/api/positions/' + encodeURIComponent(ticker), { method: 'DELETE' });
    await loadPositions();
    await loadPortfolio();
    if (activeTab === 'holdings') await loadTab();
  } catch (e) { toast(e.message); }
}

/* ---------- корректировка цены сделки ---------- */

async function txEdit(btn) {
  const id = btn.dataset.txId;
  const price0 = btn.dataset.price;
  const comm0 = btn.dataset.comm;
  const ticker = btn.dataset.ticker;
  const price = prompt(`Фактическая цена ${ticker} (цена взноса: ${price0})`, price0);
  if (price === null) return;
  const comm = prompt(`Комиссия (комиссия взноса: ${comm0})`, comm0);
  if (comm === null) return;
  const p = parseFloat(price);
  const c = parseFloat(comm);
  if (!(p > 0) || isNaN(c) || c < 0) { toast('Некорректное число'); return; }
  try {
    await patch('/api/transactions/' + id, { price: p, commission: c });
    await loadPortfolio();
    await loadTab();
    if (activeTab === 'holdings') await loadPositions();
  } catch (e) { toast(e.message); }
}

/* ---------- импорт ---------- */

async function doImport(kind) {
  const csv = $(kind === 'pos' ? 'imp-pos-csv' : 'imp-tx-csv').value;
  const btn = $(kind === 'pos' ? 'imp-pos-btn' : 'imp-tx-btn');
  const msg = $(kind === 'pos' ? 'imp-pos-msg' : 'imp-tx-msg');
  const err = $(kind === 'pos' ? 'imp-pos-err' : 'imp-tx-err');
  if (!csv.trim()) {
    err.textContent = 'Сначала вставьте строки CSV';
    err.hidden = false;
    return;
  }
  err.hidden = true;
  msg.hidden = true;
  btn.disabled = true;
  try {
    const res = await post(kind === 'pos' ? '/api/import/positions' : '/api/import/transactions', { csv });
    msg.textContent = `Импортировано строк: ${res.rows_imported}` + (res.run_id ? ` (взнос №${res.run_id})` : '');
    msg.hidden = false;
    $(kind === 'pos' ? 'imp-pos-csv' : 'imp-tx-csv').value = '';
    await loadPortfolio();
    await loadTab();
    await loadPositions();
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  } finally {
    btn.disabled = false;
  }
}

/* ---------- взнос (run) ---------- */

function setBusy(busy, label) {
  $('run-spinner').hidden = !busy;
  if (label) $('spinner-label').textContent = label;
  $('preview-btn').disabled = busy;
  $('confirm-btn').disabled = busy;
  $('undo-btn').disabled = busy;
}

function showRunError(msg) {
  $('run-error').textContent = msg;
  $('run-error').hidden = false;
}

function hideRunError() {
  $('run-error').hidden = true;
}

function renderResult(res, dryRun) {
  $('run-result').hidden = false;
  let title = dryRun ? 'Предпросмотр — план покупок (ничего не записано)' : 'Взнос применён';
  if (res.carried) title += ' — сумма перенесена';
  $('result-title').textContent = title;

  const items = [
    ['Котировки от', esc(res.trade_date)],
    ['Индекс', esc(me.index_id)],
    ['Куплено акций на', fmtNum(res.stock_bought) + ' ₽'],
    ['Комиссия', fmtNum(res.commission_paid, 4) + ' ₽'],
    ['Потрачено всего', fmtNum(res.total_spent) + ' ₽'],
    ['Остаток перенесён', fmtNum(res.leftover) + ' ₽'],
  ];
  if (res.l1_error !== null && res.l1_error !== undefined) {
    items.push(['L1-ошибка после сделки', res.l1_error.toFixed(4).replace('.', ',') + ' %']);
  }
  $('result-summary').innerHTML = items
    .map(([k, v]) => `<span class="chip"><b>${k}</b> ${v}</span>`)
    .join('');

  const tbody = $('buy-table').querySelector('tbody');
  tbody.innerHTML = res.buys.length
    ? res.buys.map((b) =>
        `<tr><td>${esc(b.ticker)}</td><td>${esc(b.name)}</td><td>${b.weight.toFixed(2)}</td>` +
        `<td>${b.shares}</td><td>${fmtNum(b.price)}</td><td>${fmtNum(b.value)}</td>` +
        `<td>${fmtNum(b.commission, 4)}</td></tr>`
      ).join('')
    : '<tr><td colspan="7" class="muted-cell">Нет ордеров на покупку — ' +
      esc(res.carry_reason || 'нечего покупать') + '</td></tr>';
}

async function doRun(dryRun) {
  const amount = parseFloat($('amount').value);
  if (!(amount > 0)) {
    showRunError('Введите положительную сумму');
    return;
  }
  setBusy(true, dryRun ? 'Считаем ордера…' : 'Обновляем данные MOEX и считаем ордера…');
  hideRunError();
  $('run-result').hidden = true;
  try {
    const res = await api('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount, dry_run: dryRun }),
    });
    renderResult(res, dryRun);
    $('confirm-btn').hidden = !dryRun || res.carried;
    if (!dryRun) {
      await loadPortfolio();
      await loadTab();
      await loadUndoTarget();
    }
  } catch (e) {
    showRunError(e.message);
  } finally {
    setBusy(false);
  }
}

/* ---------- отмена взноса ---------- */

async function loadUndoTarget() {
  const data = await api('/api/undo-target');
  const run = data.run;
  $('undo-wrap').hidden = !run;
  if (run) {
    $('undo-info').textContent =
      `взнос от ${run.date} · ${fmtNum(run.amount)} ₽ — отмена вернёт позиции к состоянию до него`;
  }
}

async function doUndo() {
  if (!confirm('Отменить последний применённый взнос? Позиции вернутся к состоянию до него.')) return;
  setBusy(true, 'Отменяем последний взнос…');
  hideRunError();
  try {
    const res = await api('/api/undo', { method: 'POST' });
    $('run-result').hidden = false;
    $('result-title').textContent = 'Последний взнос отменён';
    $('result-summary').innerHTML =
      `<span class="chip"><b>Взнос</b> ${esc(res.date)} · ${fmtNum(res.amount)} ₽</span>` +
      `<span class="chip"><b>Отменено покупок</b> ${res.n_reversed}</span>`;
    $('buy-table').querySelector('tbody').innerHTML =
      '<tr><td colspan="7" class="muted-cell">Позиции возвращены к состоянию до взноса.</td></tr>';
    $('confirm-btn').hidden = true;
    await loadPortfolio();
    await loadTab();
    await loadUndoTarget();
  } catch (e) {
    showRunError(e.message);
  } finally {
    setBusy(false);
  }
}

/* ---------- обновление рыночных данных ---------- */

async function doRefresh() {
  setBusy(true, 'Обновляем рыночные данные…');
  hideRunError();
  try {
    await api('/api/refresh', { method: 'POST' });
    await loadPortfolio();
    await loadTab();
  } catch (e) {
    showRunError(e.message);
  } finally {
    setBusy(false);
  }
}

/* ---------- обвязка ---------- */

document.addEventListener('DOMContentLoaded', async () => {
  $('run-form').addEventListener('submit', (e) => {
    e.preventDefault();
    doRun(true);
  });
  $('confirm-btn').addEventListener('click', () => doRun(false));
  $('undo-btn').addEventListener('click', doUndo);
  $('refresh-btn').addEventListener('click', doRefresh);
  $('settings-btn').addEventListener('click', () => {
    const d = $('settings-details');
    if (d.hasAttribute('open')) d.removeAttribute('open');
    else d.setAttribute('open', '');
  });
  $('settings-save').addEventListener('click', saveSettings);
  $('pos-add').addEventListener('click', posAdd);
  $('pos-table').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const tr = btn.closest('tr');
    if (btn.dataset.act === 'edit') posEdit(tr);
    else posDelete(tr);
  });
  $('tab-table').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tx-id]');
    if (btn) txEdit(btn);
  });
  $('imp-pos-btn').addEventListener('click', () => doImport('pos'));
  $('imp-tx-btn').addEventListener('click', () => doImport('tx'));

  // быстрые суммы
  document.querySelectorAll('.chip-btn[data-amount]').forEach((btn) => {
    btn.addEventListener('click', () => { $('amount').value = btn.dataset.amount; });
  });

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeTab = btn.dataset.tab;
      setTabVisible(activeTab);
      if (activeTab === 'holdings') loadPositions().catch((e) => showRunError(e.message));
      loadTab().catch((e) => showRunError(e.message));
    });
  });

  $('logout-btn').addEventListener('click', async () => {
    try {
      await api('/api/logout', { method: 'POST' });
    } finally {
      window.location.href = '/login.html';
    }
  });

  setBusy(true, 'Загружаем данные портфеля…');
  try {
    me = await api('/api/me');
    renderSettings();
    await loadPortfolio();
    setTabVisible('holdings');
    await loadPositions();
  } catch (e) {
    showRunError(e.message);
  } finally {
    setBusy(false);
  }
  loadUndoTarget().catch(() => { $('undo-wrap').hidden = true; });
});
