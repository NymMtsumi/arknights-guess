// 管理员路由及审计
import { createHash, randomBytes } from 'node:crypto';
import { registerCharacterRoutes } from './admin-characters.js';
import { registerDeploy } from './deploy.js';
import { sanitizeString, parseBody, jsonResponse, deriveGuestName, parseLocale, getClientIP } from '../utils.js';

// 转义 LIKE 通配符（防 % 和 _ 注入，使搜索按字面量匹配）
function escapeLike(str) {
  return str.replace(/[%_]/g, '\\$&');
}

/**
 * 列头排序解析。
 *
 * ⚠️ ORDER BY 的列名**无法参数化**（占位符只对值生效，对标识符无效），
 *    把用户传来的 sort 直接拼进 SQL 就是注入点。所以这里只认一张固定的
 *    白名单映射：请求里的 key 命中不了就整条回退到默认排序，绝不透传。
 *    方向同理，只认 'asc'/'desc' 两个字面量。
 *
 * 之所以做在服务端而不是前端：分页是「先排序再切页」，前端排序只能排到
 * 当前这一页的 30 行，把 5000 行里的 30 行排一下再标上「已排序」是**错的**，
 * 而且看不出错。排序键必须和分页、过滤在同一层。
 *
 * 另外统一补一个 id 兜底排序：created_at 大量重复（同秒批量写入）时，
 * 单键排序的行序在 SQLite 里是未定义的，翻页会出现重复行/漏行。
 */
function parseSort(urlObj, whitelist, defaultExpr) {
  const key = sanitizeString(urlObj.searchParams.get('sort') || '', 32);
  const dir = urlObj.searchParams.get('dir') === 'asc' ? 'ASC' : 'DESC';
  const expr = Object.prototype.hasOwnProperty.call(whitelist, key) ? whitelist[key] : null;
  return { expr: expr || defaultExpr, dir };
}

/* 导出 parseSort 仅供 tests/sort-whitelist-check.mjs 做注入回归。
   它是**唯一**把请求参数拼进 SQL 的地方，光靠读代码证明不了它挡得住。 */
export { parseSort };

export function registerAdminRoutes({ db, requireAdmin, checkNicknameProfanity, onlinePlayers, onlineSockets, socketIps, getUserIps, ONLINE_TIMEOUT, APP_VERSION, reloadCharacters, invalidateLeaderboardCache }) {

  const SERVER_START_TIME = Date.now();
  // 共享：计算当前在线人数
  function countOnline() {
    const now = Date.now();
    let count = 0;
    for (const [pk, entry] of onlinePlayers) {
      const sockSet = onlineSockets.get(pk);
      if ((!sockSet || sockSet.size === 0) && now - entry.lastSeen > ONLINE_TIMEOUT) continue;
      count++;
    }
    return count;
  }

  // ===== GET /api/admin/dashboard =====
  async function handleDashboard(req, res) {
    const admin = requireAdmin(req, res); if (!admin) return;

    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    // 范围查询代替 date() 函数，可利用 idx_users_created 索引
    const tomorrowStr = new Date(now.getTime() + 86400000).toISOString().slice(0, 10);

    const counts = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM users) as totalUsers,
        (SELECT COUNT(*) FROM users WHERE created_at >= ? AND created_at < ?) as newUsersToday,
        (SELECT COUNT(*) FROM games) as totalGames
    `).get(todayStr, tomorrowStr);

    const onlineNow = countOnline();

    // 最近注册
    const recentUsers = db.prepare(
      'SELECT id, username, display_id, created_at FROM users ORDER BY created_at DESC LIMIT 5'
    ).all().map(u => ({
      id: u.id, username: u.username, displayId: u.display_id || '', createdAt: u.created_at,
    }));

    // 最近游戏（按 user_id 关联用户，不再依赖 player_key）
    const recentGames = db.prepare(`
      SELECT g.id, g.player_key, g.won, g.guess_count, g.difficulty, g.target_name, g.mode, g.timestamp,
             COALESCE(u.nickname, u.username) as playerName
      FROM games g LEFT JOIN users u ON u.id = g.user_id
      ORDER BY g.id DESC LIMIT 10
    `).all().map(g => ({
      id: g.id, playerKey: g.player_key?.slice(0, 10),
      // 未关联用户的游戏回退到游客名（而非 null）；语言取管理员的，因为读的人是管理员
      playerName: g.playerName || deriveGuestName(g.player_key || '', parseLocale(req.headers['accept-language'])),
      won: !!g.won, guessCount: g.guess_count, difficulty: g.difficulty,
      targetName: g.target_name, mode: g.mode || 'single', timestamp: g.timestamp,
    }));

    // 数据库大小 (通过 SQLite page_count 估算)
    let dbSize = 0;
    try {
      const pageCount = db.pragma('page_count');
      const pageSize = db.pragma('page_size');
      if (pageCount?.length && pageSize?.length) {
        dbSize = pageCount[0].page_count * pageSize[0].page_size;
      }
    } catch {}

    return jsonResponse(res, {
      totalUsers: counts.totalUsers,
      newUsersToday: counts.newUsersToday,
      totalGames: counts.totalGames,
      onlineNow,
      recentUsers,
      recentGames,
      dbSize: dbSize ? Math.round(dbSize / 1024) : 0, // KB
      uptime: Math.floor((now.getTime() - SERVER_START_TIME) / 1000),
      version: APP_VERSION,
    });
  }

  // ===== GET /api/announcements (公开) =====
  async function handleGetAnnouncements(req, res) {
    const rows = db.prepare('SELECT id, title, content, is_popup, created_at FROM announcements ORDER BY created_at DESC LIMIT 50').all();
    return jsonResponse(res, rows.map(r => ({
      id: r.id, title: r.title, content: r.content,
      is_popup: !!r.is_popup, created_at: r.created_at,
    })));
  }

  // ===== POST /api/admin/announcements =====
  async function handleCreateAnnouncement(req, res) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await parseBody(req);
    const title = sanitizeString(body.title, 128);
    const content = sanitizeString(body.content, 10000);
    if (!title || !content) return jsonResponse(res, { error: '标题和内容不能为空' }, 400);
    const result = db.prepare('INSERT INTO announcements (title, content, is_popup) VALUES (?, ?, ?)').run(title, content, body.is_popup === true ? 1 : 0);
    logAdminAction(admin.userId, 'create_announcement', 'announcement', result.lastInsertRowid, title, getClientIP(req));
    return jsonResponse(res, { ok: true, id: result.lastInsertRowid });
  }

  // ===== PUT /api/admin/announcements/:id =====
  async function handleUpdateAnnouncement(req, res, id) {
    const admin = requireAdmin(req, res); if (!admin) return;
    if (!id || id < 1) return jsonResponse(res, { error: '无效的公告ID' }, 400);
    const body = await parseBody(req);
    const title = sanitizeString(body.title, 128);
    const content = sanitizeString(body.content, 10000);
    if (!title && !content && typeof body.is_popup !== 'boolean') return jsonResponse(res, { error: '标题、内容或弹窗标志至少提供一个' }, 400);

    const existing = db.prepare('SELECT id FROM announcements WHERE id = ?').get(id);
    if (!existing) return jsonResponse(res, { error: '公告不存在' }, 404);

    const sets = [];
    const vals = [];
    if (title) { sets.push('title = ?'); vals.push(title); }
    if (content) { sets.push('content = ?'); vals.push(content); }
    if (typeof body.is_popup === 'boolean') { sets.push('is_popup = ?'); vals.push(body.is_popup ? 1 : 0); }
    vals.push(id);
    db.prepare(`UPDATE announcements SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    logAdminAction(admin.userId, 'update_announcement', 'announcement', id, title || content?.slice(0, 60), getClientIP(req));
    return jsonResponse(res, { ok: true });
  }

  // ===== DELETE /api/admin/announcements/:id =====
  async function handleDeleteAnnouncement(req, res, id) {
    const admin = requireAdmin(req, res); if (!admin) return;
    if (!id || id < 1) return jsonResponse(res, { error: '无效的公告ID' }, 400);
    const result = db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
    if (result.changes === 0) return jsonResponse(res, { error: '公告不存在' }, 404);
    logAdminAction(admin.userId, 'delete_announcement', 'announcement', id, '', getClientIP(req));
    return jsonResponse(res, { ok: true });
  }

  // ===== GET /api/admin/users =====
  async function handleAdminUsers(req, res) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const urlObj = new URL(req.url, 'http://localhost');
    const search = sanitizeString(urlObj.searchParams.get('search') || '', 64);
    const page = Math.max(1, parseInt(urlObj.searchParams.get('page')) || 1);
    const pageSize = Math.min(100, Math.max(10, parseInt(urlObj.searchParams.get('pageSize')) || 50));

    let query = 'SELECT id, username, display_id, nickname, email, email_verified_at, role, banned_at, created_at FROM users WHERE 1=1';
    const params = [];
    if (search) {
      const escapedSearch = escapeLike(search);
      query += " AND (username LIKE ? ESCAPE '\\' OR display_id LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')";
      params.push(`%${escapedSearch}%`, `%${escapedSearch}%`, `%${escapedSearch}%`);
    }

    const countRow = db.prepare(`SELECT COUNT(*) as total FROM (${query})`).get(...params);
    const total = countRow.total;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const p = Math.min(page, totalPages);
    const { expr: orderExpr, dir: orderDir } = parseSort(urlObj, {
      username: 'username', email: 'email', role: 'role', created: 'created_at',
      banned: 'banned_at', verified: 'email_verified_at',
    }, 'created_at');
    const users = db.prepare(`${query} ORDER BY ${orderExpr} ${orderDir}, id DESC LIMIT ? OFFSET ?`).all(...params, pageSize, (p - 1) * pageSize);

    return jsonResponse(res, {
      users: users.map(u => ({
        id: u.id, username: u.username,
        displayId: u.display_id || '',
        nickname: u.nickname || null,
        email: u.email || null,
        emailVerified: !!u.email_verified_at,
        role: u.role || 'user',
        banned: !!u.banned_at,
        createdAt: u.created_at,
      })),
      total, page: p, pageSize, totalPages,
    });
  }

  // ===== PATCH /api/admin/users/:id/ban =====
  async function handleBanUser(req, res, userId, io) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await parseBody(req);
    if (typeof body.banned !== 'boolean') return jsonResponse(res, { error: 'banned 字段必填 (boolean)' }, 400);

    if (body.banned && userId === admin.userId) {
      return jsonResponse(res, { error: '不能封禁自己' }, 400);
    }

    const user = db.prepare('SELECT id, username, player_key, role FROM users WHERE id = ?').get(userId);
    if (!user) return jsonResponse(res, { error: '用户不存在' }, 404);

    // 保护其他管理员：禁止封禁/解封管理员账号（防止单个被攻破的管理员锁死所有管理员）
    if (user.role === 'admin') {
      return jsonResponse(res, { error: '不能封禁或解封管理员账号' }, 403);
    }

    db.prepare('UPDATE users SET banned_at = ? WHERE id = ?').run(body.banned ? new Date().toISOString() : null, userId);
    logAdminAction(admin.userId, body.banned ? 'ban_user' : 'unban_user', 'user', userId, user.username, getClientIP(req));

    if (body.banned) {
      // 收集被ban用户的所有活跃 IP（用于踢出同IP游客）
      const banIps = getUserIps ? getUserIps(userId) : new Set();
      // 清理在线状态
      if (user.player_key) {
        onlinePlayers.delete(user.player_key);
        onlineSockets.delete(user.player_key);
      }
      // 断开所有活跃 socket（包括同IP游客，防止换 pk 绕过）
      if (io) {
        for (const [sid, s] of io.sockets.sockets) {
          const sockIp = socketIps ? socketIps.get(sid) : null;
          if (s.data?.userId === userId || s.data?.playerKey === user.player_key) {
            s.disconnect(true);
          } else if (!s.data?.userId && sockIp && banIps.has(sockIp)) {
            // 同 IP 的游客 socket 一并断开（防止换 pk 绕过封禁）
            s.disconnect(true);
          }
        }
      }
    }

    return jsonResponse(res, { ok: true, id: userId, banned: body.banned });
  }

  // ===== PATCH /api/admin/users/:id/nickname =====
  async function handleAdminNickname(req, res, userId) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await parseBody(req);
    const newNickname = sanitizeString(body.nickname, 30);

    if (!newNickname) {
      return jsonResponse(res, { error: '昵称不能为空' }, 400);
    }

    const badWord = checkNicknameProfanity(newNickname);
    if (badWord) return jsonResponse(res, { error: `昵称包含违禁内容: ${badWord}` }, 400);

    const oldUser = db.prepare('SELECT id, nickname FROM users WHERE id = ?').get(userId);
    if (!oldUser) return jsonResponse(res, { error: '用户不存在' }, 404);
    const oldNickname = oldUser.nickname || '';

    db.prepare('UPDATE users SET nickname = ? WHERE id = ?').run(newNickname, userId);
    // 审计日志：记录旧昵称→新昵称（便于排查问题）
    logAdminAction(admin.userId, 'change_nickname', 'user', userId, `${oldNickname} → ${newNickname}`, getClientIP(req));

    // 昵称变更后清除排行榜缓存
    if (invalidateLeaderboardCache) invalidateLeaderboardCache();

    return jsonResponse(res, { ok: true, id: userId, nickname: newNickname });
  }

  // ===== PATCH /api/admin/users/:id/role =====
  async function handleAdminRole(req, res, userId) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await parseBody(req);
    const role = sanitizeString(body.role, 16);
    if (!role || !['admin', 'user'].includes(role)) {
      return jsonResponse(res, { error: 'role 必须是 admin 或 user' }, 400);
    }

    if (userId === admin.userId) {
      return jsonResponse(res, { error: '不能修改自己的角色' }, 400);
    }

    const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(userId);
    if (!user) return jsonResponse(res, { error: '用户不存在' }, 404);

    // 保护其他管理员：禁止降级其他管理员（防止单个被攻破的管理员移除所有其他管理员）
    if (user.role === 'admin') {
      return jsonResponse(res, { error: '不能修改其他管理员的角色' }, 403);
    }

    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, userId);
    logAdminAction(admin.userId, 'change_role', 'user', userId, role, getClientIP(req));
    return jsonResponse(res, { ok: true, id: userId, role });
  }

  // ===== GET /api/admin/guests =====
  async function handleAdminGuests(req, res) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const urlObj = new URL(req.url, 'http://localhost');
    const search = sanitizeString(urlObj.searchParams.get('search') || '', 64);
    const page = Math.max(1, parseInt(urlObj.searchParams.get('page')) || 1);
    const pageSize = Math.min(100, Math.max(10, parseInt(urlObj.searchParams.get('pageSize')) || 50));

    const escapedSearch = search ? escapeLike(search) : '';
    const whereClause = search ? "AND (g.player_key LIKE ? ESCAPE '\\' OR g.target_name LIKE ? ESCAPE '\\')" : '';
    const searchParams = search ? [`%${escapedSearch}%`, `%${escapedSearch}%`] : [];

    // 匿名用户 = user_id IS NULL（不再用 LEFT JOIN 技巧）
    const countQuery = `
      SELECT COUNT(DISTINCT g.player_key) as total
      FROM games g
      WHERE g.user_id IS NULL
      ${whereClause}
    `;
    const total = db.prepare(countQuery).get(...searchParams)?.total || 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const p = Math.min(page, totalPages);

    /* ⚠️ 可排序列刻意**不含玩家名**。显示的访客名是 deriveGuestName(player_key)
       在 JS 里算出来的，SQL 排不了；按 player_key 排出来的顺序和显示的名字顺序
       也对不上。给一个「点了没反应/顺序诡异」的排序按钮比不给更糟，所以这里的
       排序只开放真正有意义的三个数值/时间列。 */
    const { expr: orderExpr, dir: orderDir } = parseSort(urlObj, {
      playerKey: 'g.player_key', totalGames: 'totalGames', wins: 'wins', lastSeen: 'lastSeen',
    }, 'lastSeen');
    const dataQuery = `
      SELECT g.player_key, COUNT(*) as totalGames, SUM(g.won) as wins, MAX(g.timestamp) as lastSeen
      FROM games g
      WHERE g.user_id IS NULL
      ${whereClause}
      GROUP BY g.player_key ORDER BY ${orderExpr} ${orderDir}
      LIMIT ? OFFSET ?
    `;
    const guests = db.prepare(dataQuery).all(...searchParams, pageSize, (p - 1) * pageSize);

    return jsonResponse(res, {
      guests: guests.map(g => ({
        playerKey: g.player_key?.slice(0, 10),
        displayName: deriveGuestName(g.player_key, parseLocale(req.headers['accept-language'])),
        totalGames: g.totalGames,
        wins: g.wins,
        lastSeen: g.lastSeen,
      })),
      total, page: p, pageSize, totalPages,
    });
  }

  // ===== GET /api/admin/online =====
  async function handleAdminOnline(req, res) {
    const admin = requireAdmin(req, res); if (!admin) return;

    const now = Date.now();
    const result = { totalOnline: 0, inMultiplayer: 0, inSinglePlayer: 0, idle: 0, players: [] };

    for (const [pk, entry] of onlinePlayers) {
      const sockSet = onlineSockets.get(pk);
      if ((!sockSet || sockSet.size === 0) && now - (entry.lastSeen || 0) > ONLINE_TIMEOUT) continue;

      result.totalOnline++;
      if (entry.type === 'multi') result.inMultiplayer++;
      else if (entry.type === 'single') result.inSinglePlayer++;
      else result.idle++;

      // 获取 IP（脱敏：仅保留前两段）— read from onlinePlayers.lastIp
      // stored during socket connection, avoiding O(sockets) iteration per request
      let maskedIp = '';
      const storedIp = entry.lastIp;
      if (storedIp) {
        const parts = storedIp.replace(/^::ffff:/, '').split('.');
        maskedIp = parts.length === 4 ? `${parts[0]}.${parts[1]}.*.*` : storedIp.slice(0, 6) + '...';
      }

      result.players.push({
        playerKey: pk.slice(0, 10),
        // entry.displayName 由该游客自己的心跳/socket 生成，语言可能与管理员的界面不同
        displayName: entry.displayName || deriveGuestName(pk, parseLocale(req.headers['accept-language'])),
        username: entry.username,
        type: entry.type,
        roomCode: entry.roomCode || null,
        ip: maskedIp || null,
        lastSeen: entry.lastSeen ? new Date(entry.lastSeen).toISOString() : new Date().toISOString(),
      });
    }

    return jsonResponse(res, result);
  }

  // ===== API Token Management =====

  // POST /api/admin/tokens
  async function handleCreateToken(req, res) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await parseBody(req);
    const name = sanitizeString(body.name, 64);
    if (!name) return jsonResponse(res, { error: '令牌名称不能为空' }, 400);

    const token = 'atk_' + randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    /* 存真实前缀，供列表页辨认「这条记录是哪个令牌」。
       只存前 12 位（atk_ + 8 位十六进制 = 32 bit）：明文只出现一次，
       哈希不可逆，所以**不存前缀就永远无法把列表行和手里的令牌对上**。
       余下 224 bit 熵足够，泄露这 12 位不构成风险。 */
    const tokenPrefix = token.slice(0, 12);

    db.prepare('INSERT INTO api_tokens (name, token_hash, token_prefix, created_by) VALUES (?, ?, ?, ?)').run(name, tokenHash, tokenPrefix, admin.userId);
    logAdminAction(admin.userId, 'create_token', 'api_token', null, name, getClientIP(req));
    return jsonResponse(res, { ok: true, token, name }); // 完整 token 仅返回一次
  }

  // GET /api/admin/tokens
  async function handleListTokens(req, res) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const tokens = db.prepare(`
      SELECT t.id, t.name, t.token_prefix, t.created_at, t.last_used_at, t.revoked_at,
             u.username as created_by_name
      FROM api_tokens t LEFT JOIN users u ON u.id = t.created_by
      ORDER BY t.created_at DESC
    `).all().map(t => ({
      id: t.id,
      name: t.name,
      /* 迁移前创建的令牌没有存前缀，返回 null 让前端显示「旧令牌」而不是
         编一个看起来像前缀的假值 —— 假前缀比没前缀更糟，管理员会拿它去比对。 */
      prefix: t.token_prefix || null,
      createdBy: t.created_by_name,
      createdAt: t.created_at,
      lastUsedAt: t.last_used_at,
      revoked: !!t.revoked_at,
    }));
    return jsonResponse(res, { tokens, total: tokens.length });
  }

  // DELETE /api/admin/tokens/:id
  async function handleRevokeToken(req, res, id) {
    const admin = requireAdmin(req, res); if (!admin) return;
    if (!id || id < 1) return jsonResponse(res, { error: '无效的令牌ID' }, 400);
    const result = db.prepare('UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(new Date().toISOString(), id);
    if (result.changes === 0) return jsonResponse(res, { error: '令牌不存在或已被吊销' }, 404);
    logAdminAction(admin.userId, 'revoke_token', 'api_token', id, '', getClientIP(req));
    return jsonResponse(res, { ok: true });
  }

  // ===== Audit Log =====

  function logAdminAction(adminId, action, targetType, targetId, detail, ip) {
    try {
      db.prepare('INSERT INTO admin_actions (admin_id, action, target_type, target_id, detail, ip) VALUES (?, ?, ?, ?, ?, ?)').run(
        adminId, action, targetType || null, targetId ? String(targetId) : null, detail || null, ip || null
      );
    } catch (err) { console.error('[audit] log error:', err.message); }
  }

  // GET /api/admin/audit-log
  async function handleAuditLog(req, res) {
    const admin = requireAdmin(req, res); if (!admin) return;
    const urlObj = new URL(req.url, 'http://localhost');
    const actionFilter = sanitizeString(urlObj.searchParams.get('action') || '', 32);
    const page = Math.max(1, parseInt(urlObj.searchParams.get('page')) || 1);
    const pageSize = Math.min(100, Math.max(10, parseInt(urlObj.searchParams.get('pageSize')) || 30));

    let query = `
      SELECT a.id, a.action, a.target_type, a.target_id, a.detail, a.ip, a.created_at,
             COALESCE(u.nickname, u.username) as admin_name
      FROM admin_actions a LEFT JOIN users u ON u.id = a.admin_id
      WHERE 1=1
    `;
    const params = [];
    if (actionFilter) { query += ' AND a.action = ?'; params.push(actionFilter); }

    const countRow = db.prepare(`SELECT COUNT(*) as total FROM (${query})`).get(...params);
    const total = countRow.total;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const p = Math.min(page, totalPages);
    const { expr: orderExpr, dir: orderDir } = parseSort(urlObj, {
      action: 'a.action', created: 'a.id', actor: 'admin_name', ip: 'a.ip',
    }, 'a.id');
    const rows = db.prepare(`${query} ORDER BY ${orderExpr} ${orderDir}, a.id DESC LIMIT ? OFFSET ?`).all(...params, pageSize, (p - 1) * pageSize);

    return jsonResponse(res, {
      logs: rows.map(r => ({
        id: r.id,
        adminName: r.admin_name || 'System',
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        detail: r.detail,
        ip: r.ip,
        createdAt: r.created_at,
      })),
      total, page: p, pageSize, totalPages,
    });
  }

  return {
    handleDashboard,
    ...registerCharacterRoutes({ requireAdmin, reloadCharacters, parseSort, logAdminAction }),
    ...registerDeploy({ logAdminAction }),
    handleCreateToken,
    handleListTokens,
    handleRevokeToken,
    handleAuditLog,
    handleGetAnnouncements,
    handleCreateAnnouncement,
    handleUpdateAnnouncement,
    handleDeleteAnnouncement,
    handleAdminUsers,
    handleBanUser,
    handleAdminRole,
    handleAdminNickname,
    handleAdminGuests,
    handleAdminOnline,
  };
}
