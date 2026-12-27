import { timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseBody, jsonResponse, getClientIP } from '../utils.js';

// deploy 内存频率限制（简单防重放）
const deployRateMap = new Map();
function checkDeployRate(ip) {
  const now = Date.now();
  const entry = deployRateMap.get(ip);
  if (entry && now - entry < 60_000) return false;
  deployRateMap.set(ip, now);
  // Always run cleanup to prevent unbounded growth (runs on every call, O(n) but
  // the map is small because entries older than 120s are evicted on each pass)
  for (const [k, t] of deployRateMap) { if (now - t > 120_000) deployRateMap.delete(k); }
  return true;
}

export function registerDeploy({ logAdminAction }) {
  // ===== POST /api/deploy =====
  async function handleDeploy(req, res) {
    // 先验证 token，避免未认证请求消耗 rate-limit 预算
    const body = await parseBody(req);
    const DEPLOY_TOKEN = process.env.DEPLOY_TOKEN || '';
    if (!DEPLOY_TOKEN) {
      return jsonResponse(res, { error: 'DEPLOY_TOKEN 未配置' }, 500);
    }
    if (typeof body?.token !== 'string') {
      return jsonResponse(res, { error: '部署令牌无效' }, 403);
    }
    const tokenBuf = Buffer.from(body.token || '');
    const expectedBuf = Buffer.from(DEPLOY_TOKEN);
    if (tokenBuf.length !== expectedBuf.length || !timingSafeEqual(tokenBuf, expectedBuf)) {
      return jsonResponse(res, { error: '部署令牌无效' }, 403);
    }

    // 认证成功后再限流（使用真实客户端 IP）
    const ip = getClientIP(req) || req.socket.remoteAddress || 'unknown';
    if (typeof body.commit !== 'string' || !/^[a-f0-9]{40}$/.test(body.commit)) {
      return jsonResponse(res, { error: '需要完整的发布提交号' }, 400);
    }
    if (!checkDeployRate(ip)) {
      return jsonResponse(res, { error: '请求过于频繁，请稍后再试' }, 429);
    }

    const script = fileURLToPath(new URL('../deploy.sh', import.meta.url));
    const child = spawn('bash', [script, body.commit, '--background'], { detached: true, stdio: 'ignore' });
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('spawn', resolve);
    });
    child.unref();
    logAdminAction(0, 'deploy', 'system', body.commit, 'webhook accepted', ip);
    return jsonResponse(res, { accepted: true, commit: body.commit }, 202);
  }
  return { handleDeploy };
}
