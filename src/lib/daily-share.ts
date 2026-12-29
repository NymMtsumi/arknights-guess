import { DAILY_COLUMNS, DAILY_MAX_GUESSES } from '../../shared/game-rules.js';

// 白名单重建公开内容。文本和图片只接收这些字段，不截取页面或序列化接口响应。
export function shareCard(date: string, won: boolean, count: number, grid?: string[]) {
  const rows = Array.isArray(grid) && grid.length === count && count <= DAILY_MAX_GUESSES &&
    grid.every(row => typeof row === 'string' && row.length === DAILY_COLUMNS.length && /^[012]+$/.test(row))
    ? grid : [];
  return {
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
    score: (won && Number.isInteger(count) && count > 0 && count <= DAILY_MAX_GUESSES ? count : 'X') + '/' + DAILY_MAX_GUESSES,
    mood: won ? 'win' : count < DAILY_MAX_GUESSES ? 'rest' : 'encourage',
    rows,
  };
}

type Card = ReturnType<typeof shareCard>;
const emoji = ['⬛', '🟨', '🟩'];
const ink = ['#65777a', '#ffbf50', '#21b88c'];

function dailyUrl() {
  return window.location.origin + '/daily';
}

export function shareText(card: Card, title: string) {
  const grid = card.rows.map(row => Array.from(row, cell => emoji[Number(cell)]).join(''));
  return [title + ' · ' + card.date, card.score, ...grid, dailyUrl()].join('\n');
}

// 完全在浏览器内绘制，无需上传分数、截图或载入外部图片。
export async function downloadCard(card: Card, title: string) {
  const canvas = document.createElement('canvas');
  const size = 64;
  const header = 398;
  canvas.width = 900;
  canvas.height = 560 + card.rows.length * size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = card.mood === 'rest' ? '#f1eefc' : card.mood === 'encourage' ? '#fff0e7' : '#e3f6ec';
  ctx.fillRect(0, 0, canvas.width, header - 48);
  ctx.fillStyle = '#74b8aa38';
  for (let y = 14; y < header - 48; y += 28) {
    for (let x = 14; x < canvas.width; x += 28) ctx.fillRect(x, y, 3, 3);
  }
  const art = new Image();
  art.src = '/daily/' + card.mood + '.webp';
  try {
    await art.decode();
    ctx.drawImage(art, 540, 20, 310, 310);
  } catch { /* 静态资源不可用时照常导出成绩。 */ }

  const sans = '"Segoe UI", "Microsoft YaHei", sans-serif';
  const mono = '"Cascadia Mono", Consolas, monospace';
  const left = (canvas.width - DAILY_COLUMNS.length * size) / 2;
  ctx.fillStyle = '#483338';
  ctx.font = 'bold 38px ' + sans;
  ctx.fillText(title, 72, 88, 448);
  ctx.font = 'bold 132px ' + sans;
  ctx.fillText(card.score, 68, 231, 268);
  ctx.fillStyle = '#435959';
  ctx.font = 'bold 30px ' + mono;
  ctx.fillText(card.date, 72, 299);

  card.rows.forEach((row, y) => {
    const top = header + y * size;
    Array.from(row).forEach((cell, x) => {
      ctx.fillStyle = ink[Number(cell)];
      ctx.beginPath();
      ctx.roundRect(left + x * size + 4, top, size - 8, size - 8, 12);
      ctx.fill();
    });
  });
  const foot = canvas.height - 114;
  ctx.strokeStyle = '#bea998';
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.moveTo(72, foot);
  ctx.lineTo(canvas.width - 72, foot);
  ctx.stroke();
  ctx.fillStyle = '#654e49';
  ctx.textAlign = 'center';
  ctx.font = 'bold 27px ' + mono;
  ctx.fillText(dailyUrl().replace(/^https?:\/\//, ''), canvas.width / 2, foot + 66, canvas.width - 144);

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('PNG unavailable');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'daily-' + card.date + '.png';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}
