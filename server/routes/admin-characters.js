import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { CHARACTERS_PATH } from '../game-engine.js';
import { sanitizeString, parseBody, jsonResponse, getClientIP } from '../utils.js';

export function registerCharacterRoutes({ requireAdmin, reloadCharacters, parseSort, logAdminAction }) {
  let _charactersCache = null; // 内存缓存，避免每次请求都读盘+JSON.parse

  function readCharacters() {
    if (_charactersCache) return _charactersCache;
    try {
      _charactersCache = JSON.parse(readFileSync(CHARACTERS_PATH, 'utf-8'));
      return _charactersCache;
    } catch (err) {
      console.error('[admin] Failed to read characters.json:', err.message);
      return null; // 读取失败返回 null，调用者应中止操作而非覆盖为空数组
    }
  }

  function writeCharacters(data) {
    // 原子写入：先写临时文件，再 rename（POSIX 保证原子性）
    const tmpPath = CHARACTERS_PATH + '.tmp.' + Date.now();
    writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    try {
      renameSync(tmpPath, CHARACTERS_PATH);
    } catch (e) {
      try { unlinkSync(tmpPath); } catch {}
      throw e;
    }
    // 更新内存缓存 + 通知游戏服务器重载角色池
    _charactersCache = data;
    if (reloadCharacters) {
      try { reloadCharacters(); } catch (err) { console.error('[admin] reloadCharacters failed:', err.message); }
    }
  }

  // ===== Character Management =====

  // GET /api/admin/characters
  async function handleAdminCharacters(req, res) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const urlObj = new URL(req.url, 'http://localhost');
    const search = sanitizeString(urlObj.searchParams.get('search') || '', 64);
    const rarityFilter = parseInt(urlObj.searchParams.get('rarity')) || 0;
    const page = Math.max(1, parseInt(urlObj.searchParams.get('page')) || 1);
    const pageSize = Math.min(100, Math.max(10, parseInt(urlObj.searchParams.get('pageSize')) || 30));

    let chars = readCharacters();
    if (!chars) return jsonResponse(res, { error: '干员数据读取失败' }, 500);
    if (search) {
      const s = search.toLowerCase();
      chars = chars.filter(c =>
        c.name?.toLowerCase().includes(s) ||
        c.nameEn?.toLowerCase().includes(s) ||
        (Array.isArray(c.tags) && c.tags.some(t => t.toLowerCase().includes(s)))
      );
    }
    if (rarityFilter >= 1 && rarityFilter <= 6) {
      chars = chars.filter(c => Number(c.rarity) === rarityFilter);
    }

    /* 干员数据来自内存里的 characters.json，不走 SQL —— 排序也得在 JS 里做。
       同样只认白名单，且同样必须**先排序再切页**（否则排的只是当前页）。 */
    const { expr: orderExpr, dir: orderDir } = parseSort(urlObj, {
      name: 'name', nameEn: 'nameEn', rarity: 'rarity',
    }, 'name');
    const sign = orderDir === 'ASC' ? 1 : -1;
    chars = [...chars].sort((a, b) => {
      const av = a[orderExpr], bv = b[orderExpr];
      // 星级按数值排，名字按本地化排 —— 都用字符串比较的话 ★10 会排在 ★2 前面
      const cmp = typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av ?? '').localeCompare(String(bv ?? ''), 'zh-Hans-CN');
      return cmp * sign;
    });

    const total = chars.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const p = Math.min(page, totalPages);
    const start = (p - 1) * pageSize;
    const pageChars = chars.slice(start, start + pageSize);

    return jsonResponse(res, { characters: pageChars, total, page: p, pageSize, totalPages });
  }

  // POST /api/admin/characters
  async function handleCreateCharacter(req, res) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await parseBody(req);
    const name = sanitizeString(body.name, 64);
    if (!name) return jsonResponse(res, { error: '干员名称不能为空' }, 400);
    const rarity = Math.min(6, Math.max(1, parseInt(body.rarity) || 1));

    // WARNING: characters.json is read-modify-written without a mutex. Concurrent
    // admin requests (create/update/delete/import) may race and lose writes.
    // This is acceptable for a low-traffic admin panel; if concurrent edits become
    // common, replace with a per-file lock or a proper DB table.
    const chars = readCharacters();
    if (!chars) return jsonResponse(res, { error: '干员数据读取失败' }, 500);
    if (chars.some(c => c.name === name)) {
      return jsonResponse(res, { error: '干员已存在' }, 409);
    }

    const newChar = {
      id: sanitizeString(body.id, 64) || `char_custom_${Date.now()}`,
      name,
      nameEn: sanitizeString(body.nameEn, 64) || name,
      class: sanitizeString(body.class, 32) || '未知',
      classEn: sanitizeString(body.classEn, 32) || 'Unknown',
      subclass: sanitizeString(body.subclass, 32) || '',
      subclassEn: sanitizeString(body.subclassEn, 32) || '',
      faction: sanitizeString(body.faction, 32) || '',
      factionEn: sanitizeString(body.factionEn, 32) || '',
      rarity,
      race: sanitizeString(body.race, 32) || '',
      raceEn: sanitizeString(body.raceEn, 32) || '',
      gender: sanitizeString(body.gender, 8) || '',
      genderEn: sanitizeString(body.genderEn, 16) || '',
      releaseYear: parseInt(body.releaseYear) || new Date().getFullYear(),
      tags: Array.isArray(body.tags) ? body.tags.map(t => sanitizeString(t, 32)).filter(Boolean) : [],
      alterBase: sanitizeString(body.alterBase, 64) || '',
      position: sanitizeString(body.position, 16) || '',
      positionEn: sanitizeString(body.positionEn, 16) || '',
      popularity: ['hot', 'normal', 'cold'].includes(body.popularity) ? body.popularity : 'normal',
      // ⚠️ 必须是**最后一个键**，且必须有值：scripts/checks/check-characters.mjs 已把 artist
      //    列为必填，这里漏写 → 该记录一进 characters.json，deploy.yml 的 review gate
      //    就报「缺字段: artist」阻断部署。缺省填「未知」，与 auto-update.py 的兜底同词。
      artist: sanitizeString(body.artist, 64) || '未知',
    };

    chars.push(newChar);
    writeCharacters(chars);
    logAdminAction(admin.userId, 'create_character', 'character', null, name, getClientIP(req));
    return jsonResponse(res, { ok: true, character: newChar });
  }

  // PUT /api/admin/characters/:name
  async function handleUpdateCharacter(req, res, encodedName) {
    const admin = requireAdmin(req, res); if (!admin) return;
    let name;
    try { name = decodeURIComponent(encodedName); } catch {
      return jsonResponse(res, { error: '无效的干员名称' }, 400);
    }
    const body = await parseBody(req);

    const chars = readCharacters();
    if (!chars) return jsonResponse(res, { error: '干员数据读取失败' }, 500);
    const idx = chars.findIndex(c => c.name === name);
    if (idx === -1) return jsonResponse(res, { error: '干员不存在' }, 404);

    const existing = chars[idx];
    const updates = {};
    if (body.name !== undefined) {
      const newName = sanitizeString(body.name, 64) || existing.name;
      // 检查改名是否与已有干员冲突
      if (newName !== existing.name && chars.some(c => c.name === newName)) {
        return jsonResponse(res, { error: '干员名称已存在' }, 409);
      }
      updates.name = newName;
    }
    if (body.nameEn !== undefined) updates.nameEn = sanitizeString(body.nameEn, 64) || existing.nameEn;
    if (body.class !== undefined) updates.class = sanitizeString(body.class, 32);
    if (body.classEn !== undefined) updates.classEn = sanitizeString(body.classEn, 32);
    if (body.subclass !== undefined) updates.subclass = sanitizeString(body.subclass, 32);
    if (body.subclassEn !== undefined) updates.subclassEn = sanitizeString(body.subclassEn, 32);
    if (body.faction !== undefined) updates.faction = sanitizeString(body.faction, 32);
    if (body.factionEn !== undefined) updates.factionEn = sanitizeString(body.factionEn, 32);
    if (body.rarity !== undefined) updates.rarity = Math.min(6, Math.max(1, parseInt(body.rarity) || 1));
    if (body.race !== undefined) updates.race = sanitizeString(body.race, 32);
    if (body.raceEn !== undefined) updates.raceEn = sanitizeString(body.raceEn, 32);
    if (body.gender !== undefined) updates.gender = sanitizeString(body.gender, 8);
    if (body.genderEn !== undefined) updates.genderEn = sanitizeString(body.genderEn, 16);
    if (body.releaseYear !== undefined) updates.releaseYear = parseInt(body.releaseYear) || existing.releaseYear;
    if (body.tags !== undefined) updates.tags = Array.isArray(body.tags) ? body.tags.map(t => sanitizeString(t, 32)).filter(Boolean) : existing.tags;
    if (body.alterBase !== undefined) updates.alterBase = sanitizeString(body.alterBase, 64);
    if (body.position !== undefined) updates.position = sanitizeString(body.position, 16);
    if (body.positionEn !== undefined) updates.positionEn = sanitizeString(body.positionEn, 16);
    if (body.popularity !== undefined) updates.popularity = ['hot', 'normal', 'cold'].includes(body.popularity) ? body.popularity : existing.popularity;

    chars[idx] = { ...existing, ...updates };
    writeCharacters(chars);
    logAdminAction(admin.userId, 'update_character', 'character', null, name, getClientIP(req));
    return jsonResponse(res, { ok: true, character: chars[idx] });
  }

  // DELETE /api/admin/characters/:name
  async function handleDeleteCharacter(req, res, encodedName) {
    const admin = requireAdmin(req, res); if (!admin) return;
    let name;
    try { name = decodeURIComponent(encodedName); } catch {
      return jsonResponse(res, { error: '无效的干员名称' }, 400);
    }
    const chars = readCharacters();
    if (!chars) return jsonResponse(res, { error: '干员数据读取失败' }, 500);
    const idx = chars.findIndex(c => c.name === name);
    if (idx === -1) return jsonResponse(res, { error: '干员不存在' }, 404);
    chars.splice(idx, 1);
    writeCharacters(chars);
    logAdminAction(admin.userId, 'delete_character', 'character', null, name, getClientIP(req));
    return jsonResponse(res, { ok: true });
  }

  // POST /api/admin/characters/import
  async function handleImportCharacters(req, res) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await parseBody(req);

    // 预览模式：返回变更摘要
    if (!body.confirm) {
      if (!Array.isArray(body.characters)) {
        return jsonResponse(res, { error: 'characters 必须是数组' }, 400);
      }
      const current = readCharacters();
      if (!current) return jsonResponse(res, { error: '干员数据读取失败' }, 500);
      const currentNames = new Set(current.map(c => c.name));
      let added = 0, updated = 0, skipped = 0;
      for (const c of body.characters) {
        if (!c.name) { skipped++; continue; }
        if (currentNames.has(c.name)) updated++;
        else added++;
      }
      return jsonResponse(res, {
        preview: true,
        total: body.characters.length,
        added,
        updated,
        skipped,
      });
    }

    // 确认写入
    if (!Array.isArray(body.characters)) {
      return jsonResponse(res, { error: 'characters 必须是数组' }, 400);
    }
    const current = readCharacters();
    if (!current) return jsonResponse(res, { error: '干员数据读取失败' }, 500);
    const nameIndex = new Map(current.map((c, i) => [c.name, i]));
    let actualImported = 0;
    const seenInBatch = new Set();

    for (const raw of body.characters) {
      if (!raw || !raw.name) continue;

      // Sanitize: same rules as create
      const c = {
        id: sanitizeString(raw.id || `char_import_${Date.now()}_${actualImported}`, 64),
        name: sanitizeString(raw.name, 64),
        nameEn: sanitizeString(raw.nameEn, 64) || sanitizeString(raw.name, 64),
        class: sanitizeString(raw.class, 32) || '未知',
        classEn: sanitizeString(raw.classEn, 32) || 'Unknown',
        subclass: sanitizeString(raw.subclass, 32) || '',
        subclassEn: sanitizeString(raw.subclassEn, 32) || '',
        faction: sanitizeString(raw.faction, 32) || '',
        factionEn: sanitizeString(raw.factionEn, 32) || '',
        rarity: Math.min(6, Math.max(1, parseInt(raw.rarity) || 1)),
        race: sanitizeString(raw.race, 32) || '',
        raceEn: sanitizeString(raw.raceEn, 32) || '',
        gender: sanitizeString(raw.gender, 8) || '',
        genderEn: sanitizeString(raw.genderEn, 16) || '',
        releaseYear: parseInt(raw.releaseYear) || new Date().getFullYear(),
        tags: Array.isArray(raw.tags) ? raw.tags.map(t => sanitizeString(t, 32)).filter(Boolean) : [],
        alterBase: sanitizeString(raw.alterBase, 64) || '',
        position: sanitizeString(raw.position, 16) || '',
        positionEn: sanitizeString(raw.positionEn, 16) || '',
        popularity: ['hot', 'normal', 'cold'].includes(raw.popularity) ? raw.popularity : 'normal',
      };

      // 批内去重：同一导入中同名以最后一条为准
      if (seenInBatch.has(c.name)) continue;
      seenInBatch.add(c.name);

      // ⚠️ artist 必须**单独**处理，不能像其它字段那样写进 c：
      //    对已存在的干员走的是 `{...current[existing], ...c}`，若 c 里带着
      //    `artist: '未知'`，导入一份不含画师的名单会把全库真实画师刷成「未知」
      //    （而 roster 的画师来自 skin_table.json，比手工导入可靠得多）。
      // 规则：给了就更新；没给则保留旧值；旧值也没有才兜底「未知」——
      // 因为 scripts/checks/check-characters.mjs 已把 artist 列为必填，空着会阻断部署。
      const rawArtist = sanitizeString(raw.artist, 64);
      const existing = nameIndex.get(c.name);
      if (existing !== undefined) {
        const merged = { ...current[existing], ...c };
        merged.artist = rawArtist || merged.artist || '未知';
        current[existing] = merged;
      } else {
        // 末尾追加，与 create 及两份 roster 的字段序一致（artist 恒为最后一个键）
        current.push({ ...c, artist: rawArtist || '未知' });
      }
      actualImported++;
    }
    writeCharacters(current);
    logAdminAction(admin.userId, 'import_characters', 'character', null, `${actualImported} chars`, getClientIP(req));
    return jsonResponse(res, { ok: true, imported: actualImported });
  }

  // GET /api/admin/characters/export
  async function handleExportCharacters(req, res) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const chars = readCharacters();
    if (!chars) return jsonResponse(res, { error: '干员数据读取失败' }, 500);
    return jsonResponse(res, chars);
  }

  return {
    handleAdminCharacters, handleCreateCharacter, handleUpdateCharacter,
    handleDeleteCharacter, handleImportCharacters, handleExportCharacters,
  };
}
