import type { Ticket } from '../../../shared/achievements.js';

async function picture(name: string) {
  const img = new Image();
  img.src = '/achievements/' + name;
  await img.decode();
  return img;
}

// 导出仅接收三项场次、胜场和界面语言。角色与二维码全在本站，离屏绘制不截取账号页面。
export async function renderTicket({ single, multi, daily }: Ticket['byMode'], wins: number, en: boolean) {
  const [paper, wool, portrait, qr] = await Promise.all([
    picture('ticket.svg'), picture('felt.webp'), picture('istina.webp'), picture('qr.svg'),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = 1440;
  canvas.height = 720;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  const ctx = context;
  ctx.drawImage(paper, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = ctx.createPattern(wool, 'repeat') ?? 'transparent';
  ctx.globalAlpha = .12;
  ctx.fillRect(0, 0, 1440, 720);
  ctx.restore();
  ctx.drawImage(portrait, 1132, 92, 286, 318);
  ctx.drawImage(qr, 1162, 425, 222, 222);

  const ink = '#492e24', cream = '#fff7de', green = '#095850', red = '#a24130';
  const sans = '"Microsoft YaHei", "PingFang SC", sans-serif';
  const digits = 'Bahnschrift, Arial, sans-serif';
  const mono = 'Consolas, "Courier New", monospace';
  function print(value: string | number, x: number, y: number, size: number, width: number,
    color = ink, font = sans, align: CanvasTextAlign = 'center') {
    ctx.font = 'bold ' + size + 'px ' + font;
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(String(value), x, y, width);
  }
  const total = single + multi + daily;
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('.');
  print('理一把', 222, 99, 53, 180, cream);
  print(en ? 'Game Record' : '战 绩 乘 车 券', 560, 86, 46, 432, cream);
  print(en ? 'LIYIBA EXPRESS' : 'GAME RECORD TICKET', 560, 119, 25, 380, '#d1e5cc', mono);
  print(en ? 'All time' : '累计战绩', 956, 90, 30, 164, cream);
  print(en ? 'LiYiBa' : '理一把站', 1276, 74, 32, 262, green);
  print(en ? 'Scan to play' : '扫码试玩', 1276, 684, 30, 255, green);

  function score(n: number, x: number, unit: string, label: string) {
    const width = en ? 360 : 320;
    ctx.font = 'bold 154px ' + digits;
    const offset = Math.min(width, ctx.measureText(String(n)).width) / 2;
    print(n, en ? x : x - 34, 316, 154, width, ink, digits);
    if (!en) print(unit, x + offset + 8, 316, 62, 65);
    print(label, x, 361, 28, 280, '#785543', mono);
  }
  score(total, 240, '局', 'G A M E S');
  score(wins, 856, '胜', 'W I N S');
  const labels = en ? ['Solo', 'Duel', 'Daily'] : ['单人', '多人', '每日'];
  [single, multi, daily].forEach((n, i) => {
    const y = 449 + i * 59;
    print(labels[i], 66, y, 34, 82, ink, sans, 'left');
    print(n, 260, y, 41, 105, ink, mono, 'right');
  });
  ctx.save();
  ctx.translate(415, 497);
  ctx.rotate(-11 * Math.PI / 180);
  print('理一把', 0, -38, 21, 92, red);
  print(en ? (total ? 'VALID' : 'NEW') : (total ? '已检票' : '待检票'), 0, 12, 31, 114, red);
  print(date.slice(5), 0, 56, 21, 88, red, mono);
  ctx.restore();
  print(en ? 'Win rate' : '胜率', 555, 532, 50, 130, ink, sans, 'left');
  print(total ? (wins * 100 / total).toFixed(1) : '—', 975, 544, 136, 276, green, digits, 'right');
  if (total) print('%', 1018, 544, 70, 68, green, digits);
  print(date + (en ? '' : ' 发券'), 62, 660, 31, 346, ink, sans, 'left');
  print('www.arknights-guess.online', 1053, 660, 40, 627, ink, mono, 'right');
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG unavailable'))));
}
