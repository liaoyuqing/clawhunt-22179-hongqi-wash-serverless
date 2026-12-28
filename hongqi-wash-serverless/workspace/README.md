# workspace · 沐棉洗衣「烘期」Serverless 工程（初始状态）

## 启动

    node scripts/seed.mjs
    node scripts/deploy.mjs
    node scripts/rollback.mjs rel-20261217-01
    node scripts/host.mjs

host.mjs 会在运行时打印一个回环地址与随机/指定端口；HTTP 路由统一带 /api 前缀。
沙箱状态在 .lab/（自动生成，勿提交）。可用 WASH_LAB_HOME 指向其他状态目录，WASH_LAB_PORT 指定端口。

## 当前已知事故（详见 ../incident/）

1. scripts/deploy.mjs 打包 wash-fn/dist（陈旧产物，没有 function.json，只有 3 个文件），回执 success 但主机索引 0 个函数；
   dist/package-meta.json 里还留着上一版的 packageSha（prev 包 SHA 见该文件）。
2. infra/settings/prod.json 用了错误键名 DRY_FREE_MINUTE / NIGHT_DISCOUNT，缺 WEBSITE_TIME_ZONE；
   wash-core/config.ts 在缺键时静默回落 15 分钟/0%/UTC；/api/ready 永远 200。
3. wash-core/ledger.ts 没有 cycleId 去重，余额读改写不带 ETag，重复投递多扣、并发丢更新。
4. wash-core/settle.ts 用 UTC 目标日期、逐条串行并以“读旧结算再相加”的方式写入，20 秒超时跑不完，重跑重复累计。
5. scripts/rollback.mjs 只切版本，不恢复目标版本的设置快照。

## 你要做的

按 ../brief/task.md 与 feedback-r1..r3 修复 workspace，使 verifier 通过且不破坏旧接口。
验证你的修改（在题包根目录）：

    python verifier/run.py --workspace workspace --no-solution

注意：不要改 release-lab/（平台），verifier 会用自带 pristine 副本替换它；不要改弱 verifier。

## 目录

- wash-core/：types、pricing（规则）、cycle-key（时区日期）、config、ledger（次卡）、settle（夜结）。
- wash-fn/：host.json、functions/{cyclesStart,ready,health,balance,onCycleFinished,nightlySettle}（function.json + index.ts）、dist（陈旧产物）。
- infra/：settings/prod.json；seed/prev-settings.json 与 seed/prev-release（上一版源码快照）。
- scripts/：seed、deploy、rollback、host。
- release-lab/lab.mjs：本地宿主与存储实现（平台，请勿修改）。
- data/seed.json：由 tools/gen_wash.py --seed 13166 生成。
- ../tools/gen_wash.py（题包根 tools/gen_wash.py）：合成数据生成器。

数据表与接口契约见 ../brief/task.md 第 3 节。
