'use client';

import { useEffect } from 'react';

export function HistoryInit() {
  // 其余路由也需升级旧版游客数据。账号关联由登录入口统一处理。
  useEffect(() => {
    void import('@/lib/stats/storage');
  }, []);
  return null;
}
