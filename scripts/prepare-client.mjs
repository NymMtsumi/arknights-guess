// 在 dev、check 和 build 前生成。资源与代码一起静态导出，无运行时服务依赖。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pinyin } from 'pinyin-pro';
import sharp from 'sharp';

const here = path => new URL('../' + path, import.meta.url);
const read = async name => JSON.parse(await readFile(here('src/data/' + name + '.json'), 'utf8'));
const save = (name, data) => writeFile(here('src/data/generated/' + name + '-py.json'), JSON.stringify(data) + '\n');
const chars = await read('characters');
const enemies = await read('enemy-characters');
const terms = new Set();
for (const c of chars) {
  for (const value of [c.class, c.subclass, c.faction, c.race, c.gender, c.position, c.rarity, c.releaseYear, ...c.tags]) {
    if (value !== undefined && value !== '') terms.add(String(value));
  }
}

function spelling(name) {
  const syllables = pinyin(name, { toneType: 'none', type: 'array' });
  return [syllables.join(''), syllables.map(s => s[0] || '').join('')];
}
function names(rows) {
  return Object.fromEntries([...new Set(rows.map(row => row.name))].map(name => [name, spelling(name)]));
}
await mkdir(here('src/data/generated/'), { recursive: true });
await save('characters', names(chars));
await save('enemies', names(enemies));
await save('values', Object.fromEntries([...terms].map(v => [v, (v + spelling(v).join('')).toLowerCase()])));

// 仅对超出显示尺寸的两张 PNG 生成等比 WebP。老版本原图仍作为加载失败时的回退。
await mkdir(here('public/icons/optimized/'), { recursive: true });
for (const id of ['menu-multi', 'menu-party']) {
  const input = await readFile(here('public/icons/' + id + '.png'));
  for (const width of [320, 640]) {
    const encoded = await sharp(input).resize({ width, withoutEnlargement: true })
      .webp({ quality: 90, alphaQuality: 100, effort: 5 }).toBuffer();
    await writeFile(here('public/icons/optimized/' + id + '-' + width + '.webp'), encoded);
  }
}
console.log('Prepared ' + chars.length + ' operators, ' + enemies.length + ' enemies and ' + terms.size + ' filter terms.');
