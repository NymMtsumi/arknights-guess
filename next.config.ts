import type { NextConfig } from "next";

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

function buildCommit() {
  const sha = process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA || '';
  if (/^[0-9a-f]{40}$/.test(sha)) return sha;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000,
    }).trim();
  } catch {
    return 'local';
  }
}

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_RELEASE: buildCommit(),
    NEXT_PUBLIC_DATA_VERSION: createHash('sha256').update(readFileSync('src/data/characters.json')).digest('hex'),
    NEXT_PUBLIC_WEBAG_PREVIEW: process.env.CF_PAGES_BRANCH && process.env.CF_PAGES_BRANCH !== 'main' ? '1' : '0',
  },
  output: "export",           // 静态导出，生成纯 HTML/CSS/JS
  images: { unoptimized: true }, // 静态导出必须关闭图片优化
};

export default nextConfig;
