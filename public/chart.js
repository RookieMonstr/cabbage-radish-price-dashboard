// 화면 차트와 엑셀용 차트 그림이 같은 설정을 사용한다.
import { REGIONS, ITEMS, SECTIONS, nameOf } from './data.js';

const LIGHT = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6'];
const DARK = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9'];
export const DASHES = [[], [6, 3], [2, 2], [9, 3, 2, 3], [4, 4], [12, 4], [1, 3]];

export const isDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;
export const regionColor = (index, dark = isDark()) => (dark ? DARK : LIGHT)[index];
export const won = (value) => `${value.toLocaleString('ko-KR')}원`;
export const groupTitle = (group) => `${nameOf(ITEMS, group.item)} · ${nameOf(SECTIONS, group.se)}`;

export function chartConfig(group, dates, selectedRegions, { forExport = false } = {}) {
  const dark = forExport ? false : isDark();
  const ink = dark ? '#c3c2b7' : '#52514e';
  const grid = dark ? '#2c2c2a' : '#e1e0d9';
  const datasets = REGIONS.map((region, index) => ({ region, index }))
    .filter(({ region }) => selectedRegions.has(region.code) && group.series.has(region.code))
    .map(({ region, index }) => {
      const points = group.series.get(region.code);
      return {
        label: region.name,
        data: dates.map((date) => points.get(date) ?? null),
        borderColor: regionColor(index, dark),
        backgroundColor: regionColor(index, dark),
        borderDash: DASHES[index],
        borderWidth: 2,
        spanGaps: false,
        // 앞뒤가 비어 선이 이어지지 않는 날은 점으로 표시한다.
        pointRadius: (context) => {
          const { dataIndex: i, dataset } = context;
          if (dataset.data[i] === null) return 0;
          const alone = (dataset.data[i - 1] ?? null) === null && (dataset.data[i + 1] ?? null) === null;
          return alone ? 3 : 0;
        },
        pointHoverRadius: 4,
      };
    });

  return {
    type: 'line',
    data: { labels: dates, datasets },
    options: {
      responsive: !forExport,
      maintainAspectRatio: false,
      animation: false,
      devicePixelRatio: forExport ? 2 : undefined,
      interaction: { mode: 'index', intersect: false },
      layout: { padding: forExport ? 16 : 0 },
      plugins: {
        title: {
          display: forExport,
          text: `${groupTitle(group)} (원 / ${group.unit})`,
          color: '#0b0b0b',
          font: { size: 16 },
        },
        // 지역 선택은 위쪽 버튼에서 하므로 범례 클릭은 막는다.
        legend: { display: true, position: 'bottom', onClick: () => {}, labels: { color: ink, boxWidth: 28, boxHeight: 1 } },
        tooltip: {
          callbacks: {
            label: (c) => `${c.dataset.label} ${c.parsed.y === null ? '자료 없음' : won(c.parsed.y)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: ink,
            maxTicksLimit: forExport ? 12 : 5,
            maxRotation: 0,
            callback(value) {
              const date = this.getLabelForValue(value);
              const longRange = dates.length && dates[0].slice(0, 4) !== dates[dates.length - 1].slice(0, 4);
              return longRange ? date.slice(2) : date.slice(5);
            },
          },
        },
        y: {
          grid: { color: grid },
          ticks: { color: ink, maxTicksLimit: 6, callback: (value) => value.toLocaleString('ko-KR') },
        },
      },
    },
    plugins: forExport
      ? [{
          id: 'whiteBackground',
          beforeDraw(chart) {
            const { ctx, width, height } = chart;
            ctx.save();
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
            ctx.restore();
          },
        }]
      : [],
  };
}
