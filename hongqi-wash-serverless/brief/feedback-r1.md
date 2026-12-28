# 反馈 r1 · 发布与配置

- 新版本部署回执成功，但 /api/ready 404，主机索引 0 个函数。请检查发布包到底打进去了什么，别再复用 wash-fn/dist 里的旧产物；
  部署前要校验设置、部署后要核对函数清单与包清单 SHA，再激活。
- 回滚到上一版能开机，但设置带错：读不到 DRY_FREE_MINUTES / NIGHT_DISCOUNT_PCT / WEBSITE_TIME_ZONE，回落到 15 分钟/0%/UTC。
  请把设置键名改对并让缺键时 /api/ready 与 /api/cycles/start 返回 503，不能静默回落。
- 计费必须按 12 分钟烘干免费、22:00–06:00 八折、Asia/Shanghai；旧接口 /api/health 与 /api/members/{id}/balance 保持可用。
- 验收自检：python verifier/run.py（参考解）应 VERIFIER_OK；初始 workspace 应失败。
