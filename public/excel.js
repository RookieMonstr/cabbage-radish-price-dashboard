// 차트(그림), 가격 자료, 조회 조건 3개 시트를 가진 엑셀 파일을 만든다.
import { REGIONS, ITEMS, SECTIONS, VARIETIES, GRADES, nameOf, sortForTable } from './data.js';
import { chartConfig } from './chart.js';

const SOURCE = '한국농수산식품유통공사_지역별 품목별 도,소매 가격정보 (공공데이터포털 15156062)';
const WIDTH = 900;
const HEIGHT = 400;
const ROWS_PER_CHART = 22; // 기본 행 높이 20px 기준

function chartImage(group, dates, regions) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  canvas.style.cssText = `position:absolute;left:-10000px;top:0;width:${WIDTH}px;height:${HEIGHT}px`;
  document.body.appendChild(canvas);
  const chart = new window.Chart(canvas, chartConfig(group, dates, regions, { forExport: true }));
  const image = chart.toBase64Image('image/png');
  chart.destroy();
  canvas.remove();
  return image;
}

export async function buildWorkbook({ groups, dates, rows, query, sel, notes }) {
  const workbook = new window.ExcelJS.Workbook();
  workbook.created = new Date();

  const chartSheet = workbook.addWorksheet('차트');
  groups.forEach((group, index) => {
    const imageId = workbook.addImage({ base64: chartImage(group, dates, sel.regions), extension: 'png' });
    chartSheet.addImage(imageId, {
      tl: { col: 0, row: index * ROWS_PER_CHART },
      ext: { width: WIDTH, height: HEIGHT },
    });
  });

  const dataSheet = workbook.addWorksheet('가격 자료', { views: [{ state: 'frozen', ySplit: 1 }] });
  dataSheet.columns = [
    { header: '조사일', key: 'date', width: 13 },
    { header: '지역', key: 'region', width: 10 },
    { header: '구분', key: 'se', width: 14 },
    { header: '품목', key: 'item', width: 8 },
    { header: '품종', key: 'vrty', width: 16 },
    { header: '등급', key: 'grd', width: 10 },
    { header: '평균가격(원)', key: 'price', width: 15 },
    { header: '단위', key: 'unit', width: 10 },
  ];
  for (const row of sortForTable(rows)) {
    dataSheet.addRow({
      date: row.date,
      region: nameOf(REGIONS, row.region),
      se: nameOf(SECTIONS, row.se),
      item: nameOf(ITEMS, row.item),
      vrty: row.vrtyName || nameOf(VARIETIES, row.vrty),
      grd: row.grdName || nameOf(GRADES, row.grd),
      price: row.price,
      unit: row.unit,
    });
  }
  dataSheet.getColumn('price').numFmt = '#,##0';
  dataSheet.getRow(1).font = { bold: true };
  dataSheet.autoFilter = 'A1:H1';

  const infoSheet = workbook.addWorksheet('조회 조건');
  infoSheet.columns = [{ width: 14 }, { width: 80 }];
  const names = (list, set) => list.filter((entry) => set.has(entry.code)).map((entry) => entry.name).join(', ');
  infoSheet.addRows([
    ['조회 기간', `${query.start} ~ ${query.end}`],
    ['지역', names(REGIONS, sel.regions)],
    ['품목', names(ITEMS, sel.items)],
    ['가격 구분', names(SECTIONS, sel.ses)],
    ['품종', nameOf(VARIETIES, sel.vrty)],
    ['등급', nameOf(GRADES, sel.grd)],
    ['자료 건수', rows.length],
    ['조회 시각', query.at.toLocaleString('ko-KR')],
    ['생성 시각', new Date().toLocaleString('ko-KR')],
    ['출처', SOURCE],
    ...notes.map((note) => ['주의', note]),
  ]);
  infoSheet.getColumn(1).font = { bold: true };
  infoSheet.getColumn(2).alignment = { wrapText: true, vertical: 'top', horizontal: 'left' };

  return workbook;
}

export function excelFileName(query, sel) {
  const items = ITEMS.filter((item) => sel.items.has(item.code)).map((item) => item.name).join('·');
  const compact = (date) => date.replaceAll('-', '');
  return `${items}_가격_서울경기_${compact(query.start)}-${compact(query.end)}.xlsx`;
}

export async function downloadExcel(options) {
  const workbook = await buildWorkbook(options);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = excelFileName(options.query, options.sel);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  return link.download;
}
