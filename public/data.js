// 코드값과 자료 가공 함수 (코드 출처: 코드 정보 Excel)
export const REGIONS = [
  { code: '1101', name: '서울' },
  { code: '3100', name: '경기' },
  { code: '3111', name: '수원' },
  { code: '3112', name: '성남' },
  { code: '3113', name: '의정부' },
  { code: '3138', name: '고양' },
  { code: '3145', name: '용인' },
];
export const ITEMS = [
  { code: '211', name: '배추' },
  { code: '231', name: '무' },
];
export const SECTIONS = [
  { code: '01', name: '소매' },
  { code: '02', name: '중도매' },
  { code: '03', name: '친환경' },
  { code: '07', name: '친환경(신규)' },
];
export const VARIETIES = [
  { code: '01', name: '봄' },
  { code: '02', name: '(여름)고랭지' },
  { code: '03', name: '가을' },
  { code: '06', name: '월동' },
];
export const GRADES = [
  { code: '04', name: '상품' },
  { code: '05', name: '중품' },
  { code: '07', name: '유기농' },
  { code: '08', name: '무농약' },
  { code: '09', name: '저농약' },
];

export const nameOf = (list, code) => list.find((entry) => entry.code === code)?.name ?? code;

export function toPrice(value) {
  const text = String(value ?? '').replace(/,/g, '').trim();
  if (text === '') return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

export function normalizeRow(raw) {
  const digits = String(raw.exmn_ymd ?? '').replace(/\D/g, '');
  if (digits.length !== 8) return null;
  const text = (value) => String(value ?? '').trim();
  return {
    date: `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`,
    region: text(raw.sgg_cd),
    se: text(raw.se_cd),
    item: text(raw.item_cd),
    vrty: text(raw.vrty_cd),
    vrtyName: text(raw.vrty_nm),
    grd: text(raw.grd_cd),
    grdName: text(raw.grd_nm),
    unit: `${text(raw.unit_sz)}${text(raw.unit)}` || '단위 미표기',
    price: toPrice(raw.exmn_dd_avg_prc),
  };
}

// 선택 조건에 맞는 행. useRegions=false면 지역 선택은 무시한다(전체 결과 유무 판단용).
export function filterRows(rows, sel, useRegions = true) {
  return rows.filter((row) =>
    sel.items.has(row.item) &&
    sel.ses.has(row.se) &&
    row.vrty === sel.vrty &&
    row.grd === sel.grd &&
    (!useRegions || sel.regions.has(row.region)));
}

// 현재 품종·등급에 자료가 없으면 자료가 가장 많은 조합을 돌려준다.
export function pickAvailable(rows, sel) {
  const scoped = rows.filter((row) => sel.items.has(row.item) && sel.ses.has(row.se));
  if (scoped.length === 0 || scoped.some((row) => row.vrty === sel.vrty && row.grd === sel.grd)) return null;
  const counts = new Map();
  for (const row of scoped) {
    const key = `${row.vrty}|${row.grd}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const [best] = [...counts].sort((a, b) => b[1] - a[1])[0];
  const [vrty, grd] = best.split('|');
  return { vrty, grd };
}

// 품종을 직접 바꿨는데 현재 등급 자료가 없으면, 그 품종에서 자료가 가장 많은 등급을 돌려준다.
export function pickGrade(rows, sel) {
  const scoped = rows.filter((row) => sel.items.has(row.item) && sel.ses.has(row.se) && row.vrty === sel.vrty);
  return pickAvailable(scoped, sel)?.grd ?? null;
}

// 선택한 가격 구분 중 현재 품종·등급에는 없고 다른 조합에만 자료가 있는 것.
export function hiddenSections(rows, sel) {
  return SECTIONS.filter((section) => sel.ses.has(section.code)).flatMap((section) => {
    const own = rows.filter((row) => sel.items.has(row.item) && row.se === section.code);
    if (own.length === 0 || own.some((row) => row.vrty === sel.vrty && row.grd === sel.grd)) return [];
    const combos = [...new Set(own.map((row) => `${nameOf(VARIETIES, row.vrty)}·${nameOf(GRADES, row.grd)}`))];
    return [{ name: section.name, combos: combos.sort((a, b) => a.localeCompare(b, 'ko')) }];
  });
}

// 품목·구분·단위별 차트 묶음. 같은 날 같은 지역에 값이 여러 개면 평균하지 않고 첫 값을 쓰며 건수를 센다.
export function chartGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.price === null) continue;
    const key = `${row.item}|${row.se}|${row.unit}`;
    if (!groups.has(key)) {
      groups.set(key, { key, item: row.item, se: row.se, unit: row.unit, series: new Map(), duplicates: 0 });
    }
    const group = groups.get(key);
    if (!group.series.has(row.region)) group.series.set(row.region, new Map());
    const points = group.series.get(row.region);
    if (!points.has(row.date)) points.set(row.date, row.price);
    else if (points.get(row.date) !== row.price) group.duplicates += 1;
  }
  const order = (list, code) => list.findIndex((entry) => entry.code === code);
  return [...groups.values()].sort((a, b) =>
    order(SECTIONS, a.se) - order(SECTIONS, b.se) ||
    order(ITEMS, a.item) - order(ITEMS, b.item) ||
    a.unit.localeCompare(b.unit, 'ko'));
}

export function sortForTable(rows) {
  const order = (list, code) => list.findIndex((entry) => entry.code === code);
  return [...rows].sort((a, b) =>
    b.date.localeCompare(a.date) ||
    order(REGIONS, a.region) - order(REGIONS, b.region) ||
    order(SECTIONS, a.se) - order(SECTIONS, b.se) ||
    order(ITEMS, a.item) - order(ITEMS, b.item) ||
    a.unit.localeCompare(b.unit, 'ko'));
}
