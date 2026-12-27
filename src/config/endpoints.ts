const production = 'https://ws.arknights-guess.online';
const preview = production + '/preview';
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isPreview(hostname = typeof window === 'undefined' ? '' : window.location.hostname) {
  return process.env.NEXT_PUBLIC_WEBAG_PREVIEW === '1' ||
    hostname.toLowerCase().endsWith('.arknights-guess.pages.dev');
}

// HTTP、轮询和 WebSocket 共用一个基址。预览主机不继承正式站的构建变量。
export function endpoints(hostname: string, configured?: string) {
  const local = loopback.has(hostname) || !hostname;
  const fallback = local ? 'http://localhost:3001' : production;
  const raw = configured?.trim().replace(/^ws(s?):\/\//i, 'http$1://');
  let url = new URL(isPreview(hostname) ? preview : fallback);
  if (raw && !isPreview(hostname)) {
    try {
      const candidate = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
      if (local || (candidate.protocol === 'https:' && !loopback.has(candidate.hostname))) {
        url = candidate;
      }
    } catch {
      // 缺失或错误的本地配置不能把线上请求导向玩家电脑。
    }
  }
  const prefix = url.pathname.replace(/\/+$/, '');
  return { api: url.origin + prefix, origin: url.origin, path: prefix + '/socket.io' };
}

export function serverEndpoints() {
  const hostname = typeof window === 'undefined' ? '' : window.location.hostname;
  return endpoints(hostname, process.env.NEXT_PUBLIC_WS_URL);
}

export function getServerUrl() {
  return serverEndpoints().api;
}
