import {
  REGIONS, ITEMS, SECTIONS, VARIETIES, GRADES, nameOf,
  normalizeRow, filterRows, pickAvailable, pickGrade, hiddenSections, chartGroups, sortForTable,
} from './data.js';
import { chartConfig, regionColor, DASHES, won, groupTitle } from './chart.js';
import { downloadExcel } from './excel.js';
import { queryPrices } from './upstream.js';

const $ = (id) => document.getElementById(id);
const PAGE_SIZE = 20;
const CONCURRENCY = 4;
// 다른 지역·품목도 똑같이 실패할 오류는 남은 호출을 멈춘다.
const FATAL_CODES = ['NO_KEY', 'AUTH', 'QUOTA', 'BAD_REQUEST', 'SHAPE'];
const KEY_STORE = 'serviceKey';

const SHAPES = {
  211: '<path d="M12 22C6.5 22 3.5 17.5 4 12.5C4.3 9.5 5.8 7.5 7.5 7C8 4 9.8 2 12 2s4 2 4.5 5c1.7.5 3.2 2.5 3.5 5.5C20.5 17.5 17.5 22 12 22z" fill="#97C459" stroke="#3B6D11" stroke-width="1.3"/><path d="M12 22c-3.2 0-5-2.8-4.5-6.5C8 12.5 10 11 12 8.5c2 2.5 4 4 4.5 7C17 19.2 15.2 22 12 22z" fill="#F4F9E8" stroke="#3B6D11" stroke-width="1.1"/><path d="M12 20.5V12M12 17l-2.3-2.3M12 18l2.3-2.3" fill="none" stroke="#639922" stroke-width="1.1" stroke-linecap="round"/>',
  231: '<path d="M12 9.5C10 7.5 7 7 5.5 3.5c3-.5 5 .8 6 2.8C11.2 4.5 11.3 2.8 12 1c1.5 1.8 1.6 3.5.8 5.3 1-2 3-3.3 5.7-2.8C17 7 14 7.5 12 9.5z" fill="#639922" stroke="#3B6D11" stroke-width="1"/><path d="M7.5 11c0-1.5 2-2.3 4.5-2.3s4.5.8 4.5 2.3c0 3.5-1.3 7.3-3.3 9.7L12 23l-1.2-2.3C8.8 18.3 7.5 14.5 7.5 11z" fill="#FFFFFF" stroke="#888780" stroke-width="1.2" stroke-linejoin="round"/><path d="M8.1 11c.3-1 1.9-1.6 3.9-1.6s3.6.6 3.9 1.6c0 .6 0 1.1-.1 1.7-2.3.8-5.3.8-7.6 0-.1-.6-.1-1.1-.1-1.7z" fill="#C0DD97"/><path d="M9.5 15.5h2M13 17.5h1.5" stroke="#B4B2A9" stroke-width="1" stroke-linecap="round"/>',
};
const pictogram = (item, size) =>
  `<svg class="pic" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${SHAPES[item] || ''}</svg>`;
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const state = {
  status: 'idle', // idle | loading | error | done
  rows: [],
  query: null,
  failures: [],
  truncated: false,
  error: '',
  progress: [0, 0],
  autoNote: '',
  page: 0,
  hasServerKey: false,
  direct: false, // 서버가 없는 정적 배포에서는 브라우저가 API를 직접 호출한다.
  sel: {
    items: new Set(['211', '231']),
    ses: new Set(['01', '02']),
    vrty: '03',
    grd: '04',
    regions: new Set(['1101', '3111', '3138']),
  },
};
let charts = [];
let controller = null;
let exporting = false;
let ready = Promise.resolve(); // 실행 방식(서버·직접 호출) 확인이 끝나면 완료

/* ---------- 조회 ---------- */

async function requestSlice(task, query, key, signal) {
  const params = new URLSearchParams({
    start: query.start.replaceAll('-', ''),
    end: query.end.replaceAll('-', ''),
    sgg: task.region.code,
    item: task.item.code,
  });
  if (state.direct) return queryPrices({ ...Object.fromEntries(params), key, signal });
  let response;
  try {
    response = await fetch(`api/price?${params}`,{ headers: key ? { 'x-service-key': key } : {}, signal });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw Object.assign(new Error('로컬 서버에 연결하지 못했습니다. 서버가 켜져 있는지 확인하세요.'), { code: 'LOCAL' });
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || data.error) {
    throw Object.assign(new Error(data?.error?.message || `서버 오류 (HTTP ${response.status})`), { code: data?.error?.code });
  }
  return data;
}

async function runQuery() {
  await ready;
  if (state.status === 'loading') return;
  const start = $('start').value;
  const end = $('end').value;
  // 서버(.env)에 키가 있으면 브라우저에서는 키를 보내지 않는다.
  const key = state.hasServerKey ? '' : $('key').value.trim();
  const message = !start || !end ? '시작일과 종료일을 모두 선택하세요.'
    : start > end ? '시작일은 종료일보다 늦을 수 없습니다.'
    : (Date.parse(end) - Date.parse(start)) / 86400000 + 1 > 366 ? '조회 기간은 최대 366일입니다.'
    : !key && !state.hasServerKey ? (state.direct ? '인증키를 먼저 입력하세요.' : '.env 파일에 인증키를 저장하거나 위 칸에 입력하세요.')
    : /[^\x21-\x7e]/.test(key) ? '인증키에 공백이나 한글이 섞여 있습니다. 다시 복사해 주세요.'
    : '';
  $('formMsg').textContent = message;
  if (message) return;

  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  const query = { start, end, at: new Date() };
  const tasks = REGIONS.flatMap((region) => ITEMS.map((item) => ({ region, item })));
  Object.assign(state, {
    status: 'loading', rows: [], query, failures: [], truncated: false, error: '',
    autoNote: '', page: 0, progress: [0, tasks.length],
  });
  render();

  const rows = [];
  let fatal = null;
  async function run(task) {
    try {
      const data = await requestSlice(task, query, key, signal);
      for (const raw of data.rows) {
        const row = normalizeRow(raw);
        if (row) rows.push(row);
      }
      if (data.truncated) state.truncated = true;
    } catch (error) {
      if (error.name === 'AbortError') return;
      if (FATAL_CODES.includes(error.code)) fatal = error;
      state.failures.push({ task, message: error.message });
    }
    if (signal.aborted) return;
    state.progress[0] += 1;
    renderState();
  }

  // 첫 요청을 먼저 보내 인증키 오류일 때 나머지 호출을 아낀다.
  const queue = [...tasks];
  await run(queue.shift());
  const worker = async () => {
    while (queue.length && !fatal && !signal.aborted) await run(queue.shift());
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (signal.aborted) return;

  if (fatal || state.failures.length === tasks.length || (rows.length === 0 && state.failures.length)) {
    state.status = 'error';
    state.error = (fatal || state.failures[0]).message;
  } else {
    state.status = 'done';
    state.rows = rows;
    autoSelect();
  }
  render();
}

const comboName = (sel) => `${nameOf(VARIETIES, sel.vrty)}·${nameOf(GRADES, sel.grd)}`;

function switchCombo(next) {
  const before = comboName(state.sel);
  Object.assign(state.sel, next);
  state.autoNote = `${before} 자료가 없어 ${comboName(state.sel)}(으)로 바꿔 표시합니다.`;
}

// 선택한 품목·가격 구분에 현재 품종·등급 자료가 없으면 자료가 있는 조합으로 바꾼다.
function autoSelect() {
  const next = pickAvailable(state.rows, state.sel);
  if (next) switchCombo(next);
}

/* ---------- 화면 ---------- */

function renderChips(box, list, set, { icon = false, swatch = false, note = () => '', onChange }) {
  box.replaceChildren(...list.map((entry, index) => {
    const button = document.createElement('button');
    const pressed = set.has(entry.code);
    button.type = 'button';
    button.className = 'chip';
    button.dataset.code = entry.code;
    button.setAttribute('aria-pressed', pressed);
    if (swatch) {
      const line = document.createElement('span');
      line.className = 'swatch';
      line.style.borderTopStyle = DASHES[index].length ? 'dashed' : 'solid';
      line.style.borderTopColor = regionColor(index);
      button.append(line);
    }
    if (icon) button.insertAdjacentHTML('beforeend', pictogram(entry.code, 18));
    button.append(entry.name);
    const extra = note(entry.code);
    if (extra) button.insertAdjacentHTML('beforeend', ` <span class="small">${esc(extra)}</span>`);
    button.addEventListener('click', () => {
      if (pressed && set.size === 1) return; // 최소 하나는 선택
      if (pressed) set.delete(entry.code); else set.add(entry.code);
      onChange();
      box.querySelector(`[data-code="${entry.code}"]`)?.focus();
    });
    return button;
  }));
}

function renderSelect(element, list, field) {
  const scoped = state.rows.filter((row) => state.sel.items.has(row.item) && state.sel.ses.has(row.se));
  // 친환경 등급은 자료가 있을 때만 목록에 넣는다.
  const options = list.filter((entry) =>
    field !== 'grd' || ['04', '05'].includes(entry.code) || entry.code === state.sel.grd ||
    scoped.some((row) => row.grd === entry.code && row.vrty === state.sel.vrty));
  element.replaceChildren(...options.map((entry) => {
    // 품종은 어느 등급이든 자료가 있으면 있음, 등급은 선택한 품종 안에서 판단한다.
    const has = scoped.some((row) => row[field] === entry.code && (field === 'vrty' || row.vrty === state.sel.vrty));
    return new Option(state.status === 'done' && !has ? `${entry.name} (자료 없음)` : entry.name, entry.code);
  }));
  element.value = state.sel[field];
}

function renderControls() {
  const changed = () => { state.page = 0; state.autoNote = ''; render(); };
  // 품목·가격 구분이 바뀌면 자료가 있는 품종·등급을 다시 고른다. 지역 선택은 품종·등급을 바꾸지 않는다.
  const scopeChanged = () => {
    state.page = 0;
    state.autoNote = '';
    if (state.status === 'done') autoSelect();
    render();
  };
  renderChips($('itemChips'), ITEMS, state.sel.items, { icon: true, onChange: scopeChanged });
  renderChips($('seChips'), SECTIONS, state.sel.ses, { onChange: scopeChanged });
  // 조회한 기간에 자료가 한 건도 없는 지역은 버튼에 표시한다(불러오기 실패는 제외).
  const regionNote = (code) => (state.status === 'done' &&
    !state.rows.some((row) => row.region === code) &&
    !state.failures.some(({ task }) => task.region.code === code) ? '(자료 없음)' : '');
  renderChips($('regionChips'), REGIONS, state.sel.regions, { swatch: true, note: regionNote, onChange: changed });
  renderSelect($('vrty'), VARIETIES, 'vrty');
  renderSelect($('grd'), GRADES, 'grd');
}

function renderState() {
  const box = $('state');
  const visibleRows = state.status === 'done' ? filterRows(state.rows, state.sel, false) : [];
  const show = state.status !== 'done' || visibleRows.length === 0;
  box.hidden = !show;
  $('results').hidden = show;
  $('go').setAttribute('aria-disabled', state.status === 'loading');
  box.classList.toggle('failed', state.status === 'error');
  if (!show) return;

  if (state.status === 'loading') {
    box.innerHTML = `<div class="spinner" aria-hidden="true"></div><strong>가격 정보를 불러오는 중…</strong>
      <div class="hint">${state.progress[0]} / ${state.progress[1]} 항목 확인</div>`;
  } else if (state.status === 'error') {
    box.innerHTML = `<strong>가격 정보를 불러오지 못했습니다.</strong><div class="hint">${esc(state.error)}</div>
      <button type="button" data-retry>다시 시도</button>`;
  } else if (state.status === 'done') {
    box.innerHTML = `<strong>선택한 조건의 조사 자료가 없습니다.</strong>
      <div class="hint">기간, 품목, 가격 구분, 품종, 등급을 바꿔 다시 확인하세요.</div>`;
  } else {
    box.innerHTML = `<strong>${state.hasServerKey ? '' : '인증키를 입력하고 '}조회 버튼을 눌러 주세요.</strong>
      <div class="hint">선택한 기간의 서울·경기권 배추·무 가격을 불러옵니다.</div>`;
  }
}

function dataNotes() {
  if (state.status !== 'done') return [];
  const notes = [];
  if (state.failures.length) {
    const failed = state.failures.map(({ task }) => `${task.region.name} ${task.item.name}`).join(', ');
    notes.push(`일부 자료를 불러오지 못했습니다: ${failed} (${state.failures[0].message})`);
  }
  if (state.truncated) notes.push('자료가 많아 일부만 가져왔습니다. 조회 기간을 줄여 주세요.');
  const rows = filterRows(state.rows, state.sel);
  const duplicates = chartGroups(rows).reduce((sum, group) => sum + group.duplicates, 0);
  if (duplicates) notes.push(`같은 날·지역·단위에 서로 다른 값이 ${duplicates}건 있습니다. 차트는 첫 값만 표시하며 평균하지 않습니다. 표를 확인하세요.`);
  return notes;
}

function renderNotice() {
  const hidden = state.status === 'done' ? hiddenSections(state.rows, state.sel) : [];
  const hints = hidden.map(({ name, combos }) =>
    `${name} 자료는 ${combos.join(', ')}에 있습니다. 보려면 품종·등급을 바꾸거나 해당 가격 구분만 선택하세요.`);
  const lines = [state.autoNote, ...hints, ...dataNotes()].filter(Boolean);
  const box = $('notice');
  box.hidden = state.status !== 'done' || lines.length === 0;
  box.textContent = lines.join('\n');
  if (!box.hidden && state.failures.length) {
    box.insertAdjacentHTML('beforeend', '<button type="button" data-retry>다시 시도</button>');
  }
}

function renderCards(rows) {
  const cards = [];
  for (const se of SECTIONS.filter((entry) => state.sel.ses.has(entry.code))) {
    for (const item of ITEMS.filter((entry) => state.sel.items.has(entry.code))) {
      const scoped = sortForTable(rows.filter((row) => row.item === item.code && row.se === se.code && row.price !== null));
      const latest = scoped[0]?.date;
      // 지역별 최신 조사일의 값. 단위가 여러 개면 모두 보여준다.
      const latestOf = (code) => {
        const own = scoped.filter((row) => row.region === code);
        const seen = new Set();
        return own.filter((row) => row.date === own[0].date && !seen.has(row.unit) && seen.add(row.unit));
      };
      const dateTag = (row) => (row.date === latest ? '' : ` <span class="small">(${row.date.slice(5)})</span>`);
      // 불러오기에 실패한 지역은 '자료 없음'과 구분한다.
      const emptyLabel = (code) => (state.failures.some(({ task }) => task.region.code === code && task.item.code === item.code)
        ? '조회 실패' : '자료 없음');
      // 선택한 지역 중 첫 번째(서울을 선택했으면 서울)를 크게 보여준다.
      const [main, ...rest] = REGIONS.filter((region) => state.sel.regions.has(region.code));
      const mainValues = latestOf(main.code);
      const headline = mainValues.length
        ? mainValues.map((row) => `<div><span class="small">${main.name}</span> <b>${won(row.price)}</b> <span class="small">/ ${esc(row.unit)}</span>${dateTag(row)}</div>`).join('')
        : `<div><span class="small">${main.name}</span> <span class="none">${emptyLabel(main.code)}</span></div>`;
      const others = rest.map((region) => {
        const values = latestOf(region.code);
        const text = values.length
          ? values.map((row) => `${won(row.price)}<span class="small">/${esc(row.unit)}</span>${dateTag(row)}`).join('<br>')
          : `<span class="none">${emptyLabel(region.code)}</span>`;
        return `<div><span>${region.name}</span><span>${text}</span></div>`;
      }).join('');
      cards.push(`<article class="card"><div class="card-head">
        <span class="card-title">${pictogram(item.code, 22)}${item.name} · ${se.name}</span>
        <span class="small">${latest ? `최신 ${latest}` : '조사 자료 없음'}</span></div>
        <div class="headline">${headline}</div>${others ? `<div class="region-list">${others}</div>` : ''}</article>`);
    }
  }
  $('cards').innerHTML = cards.join('');
}

function renderCharts(rows) {
  charts.forEach((chart) => chart.destroy());
  charts = [];
  const box = $('charts');
  const groups = chartGroups(rows);
  const dates = [...new Set(rows.map((row) => row.date))].sort();
  if (!window.Chart) {
    box.innerHTML = '<p class="hint error">차트 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인하세요.</p>';
    return;
  }
  if (groups.length === 0) {
    box.innerHTML = '<div class="card none">선택한 지역의 자료가 없습니다. 위에서 다른 지역을 선택하세요.</div>';
    return;
  }
  box.replaceChildren();
  for (const group of groups) {
    const card = document.createElement('article');
    card.className = 'card';
    card.innerHTML = `<div class="card-title">${pictogram(group.item, 18)}${groupTitle(group)}</div>
      <div class="small">원 / ${esc(group.unit)}</div>
      <div class="chart-box"><canvas role="img" aria-label="${esc(groupTitle(group))} 지역별 일별 평균가격 추이. 값은 아래 표에서 확인할 수 있습니다."></canvas></div>`;
    box.append(card);
    charts.push(new window.Chart(card.querySelector('canvas'), chartConfig(group, dates, state.sel.regions)));
  }
}

function renderTable(rows) {
  const sorted = sortForTable(rows);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages - 1);
  const slice = sorted.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);
  $('rows').innerHTML = slice.length
    ? slice.map((row) => `<tr><td>${row.date}</td><td>${esc(nameOf(REGIONS, row.region))}</td>
        <td>${esc(nameOf(SECTIONS, row.se))}</td><td>${pictogram(row.item, 16)}${esc(nameOf(ITEMS, row.item))}</td>
        <td>${esc(row.vrtyName || nameOf(VARIETIES, row.vrty))}</td><td>${esc(row.grdName || nameOf(GRADES, row.grd))}</td>
        <td class="num">${row.price === null ? '<span class="none">자료 없음</span>' : won(row.price)}</td><td>${esc(row.unit)}</td></tr>`).join('')
    : '<tr><td colspan="8" class="none">선택한 지역의 자료가 없습니다.</td></tr>';
  $('count').textContent = `전체 ${sorted.length.toLocaleString('ko-KR')}건 · ${state.page + 1} / ${pages} 쪽`;
  $('prev').setAttribute('aria-disabled', state.page === 0);
  $('next').setAttribute('aria-disabled', state.page >= pages - 1);
}

function render() {
  renderControls();
  renderState();
  renderNotice();
  if ($('results').hidden) {
    charts.forEach((chart) => chart.destroy());
    charts = [];
    return;
  }
  const rows = filterRows(state.rows, state.sel);
  renderCards(rows);
  renderCharts(rows);
  renderTable(rows);
}

/* ---------- 엑셀 ---------- */

async function exportExcel() {
  const message = (text, isError = false) => {
    $('excelMsg').textContent = text;
    $('excelMsg').classList.toggle('error', isError);
  };
  if (exporting) return;
  if (state.status === 'loading') return message('조회가 끝난 뒤 내려받을 수 있습니다.');
  const rows = state.status === 'done' ? filterRows(state.rows, state.sel) : [];
  if (rows.length === 0) return message('내려받을 자료가 없습니다. 먼저 조회하거나 선택 조건을 바꿔 주세요.', true);
  if (!window.ExcelJS || !window.Chart) return message('엑셀 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인하세요.', true);

  exporting = true;
  message('엑셀 파일을 만드는 중…');
  try {
    const sel = {
      ...state.sel,
      items: new Set(state.sel.items),
      ses: new Set(state.sel.ses),
      regions: new Set(state.sel.regions),
    };
    const name = await downloadExcel({
      groups: chartGroups(rows),
      dates: [...new Set(rows.map((row) => row.date))].sort(),
      rows,
      query: state.query,
      sel,
      notes: dataNotes(),
    });
    message(`${name} 파일을 내려받았습니다.`);
  } catch (error) {
    console.error(error);
    message('엑셀 파일을 만들지 못했습니다. 조회 기간을 줄여 다시 시도하세요.', true);
  } finally {
    exporting = false;
  }
}

/* ---------- 시작 ---------- */

function useDirectMode() {
  state.direct = true;
  $('keyHint').textContent = '인증키는 이 브라우저 탭에만 잠시 보관되며, 조회할 때 공공데이터포털(apis.data.go.kr)로만 전송됩니다.';
}

// 서버에 인증키가 있으면 입력칸을 숨기고, 탭에 보관했던 키는 지운다.
function useServerKey() {
  $('key').value = '';
  try { sessionStorage.removeItem(KEY_STORE); } catch { /* 무시 */ }
  $('keyField').hidden = true;
  $('keyToggle').hidden = true;
  $('keyHint').closest('.key-box').classList.add('from-env');
  $('keyHint').textContent = '인증키: 서버의 .env 파일 설정을 사용합니다.';
  $('formMsg').textContent = '';
  renderState();
}

const localDate = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function init() {
  const today = new Date();
  const monthAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30);
  $('start').value = localDate(monthAgo);
  $('end').value = localDate(today);

  try { $('key').value = sessionStorage.getItem(KEY_STORE) || ''; } catch { /* 저장소를 못 써도 동작 */ }
  $('key').addEventListener('input', () => {
    $('formMsg').textContent = '';
    try { sessionStorage.setItem(KEY_STORE, $('key').value); } catch { /* 무시 */ }
  });
  $('key').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && state.status !== 'loading') runQuery();
  });
  $('keyToggle').addEventListener('click', () => {
    const show = $('key').type === 'password';
    $('key').type = show ? 'text' : 'password';
    $('keyToggle').textContent = show ? '숨기기' : '보기';
    $('keyToggle').setAttribute('aria-pressed', show);
  });
  $('queryForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (state.status !== 'loading') runQuery();
  });
  for (const id of ['start', 'end']) $(id).addEventListener('input', () => { $('formMsg').textContent = ''; });
  for (const id of ['vrty', 'grd']) {
    $(id).addEventListener('change', (event) => {
      state.sel[id] = event.target.value;
      state.page = 0;
      state.autoNote = '';
      if (id === 'vrty' && state.status === 'done') {
        const grd = pickGrade(state.rows, state.sel);
        if (grd) switchCombo({ grd });
      }
      render();
    });
  }
  $('prev').addEventListener('click', () => { if (state.page > 0) { state.page -= 1; renderTable(filterRows(state.rows, state.sel)); } });
  $('next').addEventListener('click', () => { state.page += 1; renderTable(filterRows(state.rows, state.sel)); });
  $('excel').addEventListener('click', exportExcel);
  $('allRegions').addEventListener('click', () => {
    for (const region of REGIONS) state.sel.regions.add(region.code);
    state.page = 0;
    render();
  });
  document.addEventListener('click', (event) => { if (event.target.closest('[data-retry]')) runQuery(); });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', render);
  render();

  ready = fetch('api/status')
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null)
    .then((data) => {
      if (typeof data?.hasServerKey !== 'boolean') return useDirectMode();
      state.hasServerKey = data.hasServerKey;
      if (state.hasServerKey) return useServerKey();
      $('keyHint').textContent = '.env 파일에 인증키를 저장하면 입력하지 않아도 됩니다. 여기에 입력한 키는 이 브라우저 탭에만 잠시 보관됩니다.';
    });
}

init();
