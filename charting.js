// Chart.js の色と共通オプション。グラフ画面と履歴の小型グラフで見た目を揃える

// canvas は CSS 変数を使えないので、色はパレットから読む
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const FONT = 'system-ui, -apple-system, "Hiragino Sans", sans-serif';

export function withAlpha(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export function dateLabel(date) {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

export function chartOptions(unit, kind) {
  const palette = { line: cssVar('--gb-orange'), grid: cssVar('--gb-bg2'), axis: cssVar('--gb-bg3'), text: cssVar('--gb-fg4') };
  const axisFont = { size: 10 };
  return {
    colors: palette,
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false, // 期間・種目を変えると点数が変わり、線が飛んで見えるため動かさない
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: cssVar('--gb-fg1'),
          titleColor: cssVar('--gb-bg0'),
          bodyColor: cssVar('--gb-bg0'),
          padding: 8,
          displayColors: false,
          callbacks: { label: (item) => `${item.parsed.y.toFixed(1).replace(/\.0$/, '')} ${unit}` },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { color: palette.axis },
          ticks: { color: palette.text, maxTicksLimit: 5, font: axisFont },
        },
        y: {
          beginAtZero: kind === 'bar',
          grid: { color: palette.grid, drawTicks: false },
          border: { display: false },
          ticks: { color: palette.text, maxTicksLimit: 4, font: axisFont },
        },
      },
    },
  };
}

// 履歴・記録・保存画像で共通の小型1RMグラフ。
// current を渡すと、過去の推移と今回の点を別のデータセットにして見た目を分ける。
export function mountRmChart(canvas, points, { current = null } = {}) {
  const Chart = window.Chart;
  Chart.defaults.font.family = FONT;
  const { colors, options } = chartOptions('kg', 'line');
  if (!current) {
    return new Chart(canvas, {
      type: 'line',
      data: {
        labels: points.map((point) => dateLabel(point.date)),
        datasets: [{
          data: points.map((point) => point.value),
          borderColor: colors.line,
          backgroundColor: withAlpha(colors.line, 0.12),
          fill: true,
          borderWidth: 2,
          pointBackgroundColor: colors.line,
          pointRadius: points.length > 60 ? 0 : 3,
          pointHoverRadius: 5,
          tension: 0.25,
        }],
      },
      options,
    });
  }

  const muted = cssVar('--gb-fg4');
  const cardBg = cssVar('--gb-bg0');
  const labels = [...points.map((point) => dateLabel(point.date)), dateLabel(current.date)];
  return new Chart(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: '過去',
          data: [...points.map((point) => point.value), null],
          borderColor: muted,
          backgroundColor: withAlpha(muted, 0.08),
          fill: true,
          borderWidth: 2,
          pointBackgroundColor: muted,
          pointBorderColor: muted,
          pointRadius: points.length > 60 ? 0 : 2.5,
          pointHoverRadius: 4,
          tension: 0.25,
          spanGaps: false,
        },
        {
          label: '今回',
          data: [...points.map(() => null), current.value],
          showLine: false,
          pointBackgroundColor: colors.line,
          pointBorderColor: cardBg,
          pointBorderWidth: 2,
          pointRadius: 6,
          pointHoverRadius: 7,
        },
      ],
    },
    options,
  });
}

// 記録フォームのプレビュー用のボリュームグラフ。1RMの折れ線と区別できるよう棒で描く
export function mountVolumeChart(canvas, points) {
  const Chart = window.Chart;
  Chart.defaults.font.family = FONT;
  const { colors, options } = chartOptions('kg', 'bar');
  return new Chart(canvas, {
    type: 'bar',
    data: {
      labels: points.map((point) => dateLabel(point.date)),
      datasets: [{
        data: points.map((point) => point.value),
        backgroundColor: colors.line,
        borderColor: colors.line,
        borderWidth: 0,
        borderRadius: 3,
        maxBarThickness: 20,
      }],
    },
    options,
  });
}
