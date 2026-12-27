// Node 22+。检查公网实际返回的构建、业务就绪状态及 Engine.IO 握手。
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

async function request(url, json = true) {
  const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(url + ' HTTP ' + response.status);
  if (json) return response.json();
  const html = await response.text();
  if (!html.includes('/_next/static/') || !/<title>[^<]+<\/title>/.test(html)) {
    throw new Error(url + ' 缺少应用静态资源或页面标题');
  }
}

export function checkSocket(api) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(api.replace(/^http/, 'ws') + '/socket.io/?EIO=4&transport=websocket');
    const timer = setTimeout(() => finish(new Error('WebSocket 握手超时')), 12_000);
    function finish(error) {
      clearTimeout(timer);
      socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
      if (error) reject(error);
      else resolve();
    }
    socket.onerror = () => finish(new Error('WebSocket 升级失败'));
    socket.onclose = () => finish(new Error('WebSocket 提前关闭'));
    socket.onmessage = ({ data }) => {
      try {
        const packet = JSON.parse(data.slice(1));
        if (!data.startsWith('0') || !packet.sid || !packet.pingInterval) throw new Error();
        finish();
      } catch { finish(new Error('Engine.IO 握手内容异常')); }
    };
  });
}

export function validateRelease({ build, health, version, expectedWeb, expectedApi, preview }) {
  if (!health.ok || !health.db || !health.characters) throw new Error('业务依赖未就绪');
  if (version.environment !== (preview ? 'preview' : 'production') || health.environment !== version.environment) {
    throw new Error('服务环境不符');
  }
  if (!/^[a-f0-9]{40}$/.test(version.commit) || version.commit !== health.commit ||
      version.version !== version.commit || (expectedApi && expectedApi !== version.commit)) {
    throw new Error('服务版本不符 ' + version.commit);
  }
  if (!/^[a-f0-9]{64}$/.test(version.dataVersion) || health.dataVersion !== version.dataVersion) {
    throw new Error('服务数据版本不一致');
  }
  if (build) {
    if (!/^[a-f0-9]{40}$/.test(build.commit) || (expectedWeb && expectedWeb !== build.commit)) {
      throw new Error('网页版本不符 ' + build.commit);
    }
    if (build.dataVersion !== version.dataVersion) throw new Error('前后端干员数据不一致');
  } else if (expectedWeb) throw new Error('缺少网页版本');
}

async function probe({ site, api, expectedWeb, expectedApi, preview }) {
  const [health, version, build] = await Promise.all([
    request(api + '/api/health'), request(api + '/api/version'),
    site && request(site + '/build.json'),
  ]);
  validateRelease({ build, health, version, expectedWeb, expectedApi, preview });
  await Promise.all([
    checkSocket(api),
    ...(site ? ['/', '/game', '/multiplayer'].map(route => request(site + route, false)) : []),
  ]);
  console.log('✓', version.environment, 'HTTP + WebSocket', 'web', build?.commit || '-', 'api', version.commit, 'data', version.dataVersion);
}

async function main() {
  const { values } = parseArgs({
    options: {
      web: { type: 'string' }, backend: { type: 'string' },
      preview: { type: 'boolean' }, site: { type: 'string' }, api: { type: 'string' },
      attempts: { type: 'string', default: '1' }, interval: { type: 'string', default: '15' },
    },
  });
  const attempts = Number(values.attempts);
  const interval = Number(values.interval);
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 240 ||
      !Number.isInteger(interval) || interval < 1 || interval > 120) throw new Error('无效的重试参数');
  const preview = !!values.preview;
  const api = (values.api || 'https://ws.arknights-guess.online' + (preview ? '/preview' : '')).replace(/\/+$/, '');
  const site = (values.site || (preview ? '' : 'https://www.arknights-guess.online')).replace(/\/+$/, '');
  for (let n = 1; n <= attempts; n++) {
    try {
      await probe({ site, api, preview, expectedWeb: values.web, expectedApi: values.backend });
      return;
    } catch (err) {
      if (n === attempts) throw err;
      console.warn(n + '/' + attempts, err.message);
      await delay(interval * 1000);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => { console.error('健康检查失败', err.message); process.exitCode = 1; });
}
