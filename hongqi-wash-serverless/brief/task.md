# 《烘期》自助洗衣房计费与夜结 · Serverless 函数部署排障题

## 1. 背景

虚构的社区自助洗衣品牌「沐棉洗衣」在 4 家门店投放了 12 台设备（洗衣机 W1/W2、烘干机 D1）。
会员扫码启动一次「烘期」，系统按分钟计费，并从会员次卡里扣 1 次；每天 02:00 做前一日的门店夜结。
后端是一套 Azure Functions 风格的 Serverless 工程：HTTP 触发器、Storage Queue 触发器、Timer 触发器。
为了让这道题不依赖 Azure 账号、外网和任何云凭据，题包自带一个等价的本地发布沙箱 release-lab/，
它实现了函数索引、应用设置快照、HTTP/队列/定时触发、表存储 ETag、毒队列、超时、发布与回滚、调用日志。

2026-12-18 凌晨的一次发版后出现事故，详见 incident/ 下的真实沙箱捕获记录：

- 待发版回执写 success，但主机索引到 0 个函数，/api/ready 返回 404；包清单 SHA 与旧构建元数据声明的 SHA 不一致。
- 回滚到上一版可以开机（6 个函数都在），但设置仍是新的错误设置：
  读不到 DRY_FREE_MINUTES / NIGHT_DISCOUNT_PCT / WEBSITE_TIME_ZONE，回落到 15 分钟免费、0% 折扣、UTC。
- 同一会员的两台机器同时结束时会少扣一次（读改写丢更新）；同一周期回执重复投递会多扣一次。
- 夜结在 02:00 跑不完（20 秒超时），停在半途；重跑还会在已有结算上继续累加，且日期按 UTC 计算。

## 2. 环境与依赖

- Node.js 22.18 及以上（使用原生 TypeScript type stripping 运行 .ts，零 npm 依赖），Python 3.11 及以上（仅标准库）。
- 不需要 Docker、npm install、外网、Azure 订阅、支付账号或任何云端凭据。
- 沙箱状态保存在 workspace/.lab/（自动生成，已在 .gitignore 中）。宿主按虚拟执行时间计量：
  每次表/队列操作记 1 个操作，价格由 WASH_LAB_OP_MS 控制（默认 1500 毫秒），函数超时按虚拟耗时判定，
  所以超时故障可以瞬间稳定复现，测试无需真实等待。宿主会把注入的虚拟时钟同时提供给 context.now 和 new Date()。
- 沙箱宿主提供 context：{ invocationId, releaseId, settings, now, log:{info,warn,error}, storage:{getEntity,listEntities,insertEntity,upsertEntity,deleteEntity,sendQueueMessage} }。
  HTTP 函数签名为 (context, request) => { status, jsonBody }；队列函数为 (context, message)；定时函数为 (context, timer)。
  upsertEntity(entity, etag)：带 etag 时做乐观并发（不匹配抛出 code=PRECONDITION），不带 etag 时是无条件覆盖。
  insertEntity 在键已存在时抛出 code=CONFLICT。表实体字段为 pk/rk/etag 加上业务字段。

### 2.1 常用命令

    cd workspace
    node scripts/seed.mjs        # 清空沙箱、注入 seed（4 店/12 机/60 会员/400 条历史流水）并登记上一版 rel-20261217-01
    node scripts/deploy.mjs      # 构建、部署并激活当前版本（初始版本会成功回执但索引 0 个函数）
    node scripts/rollback.mjs rel-20261217-01   # 回滚到上一版
    node scripts/host.mjs        # 启动本地宿主（运行时打印回环 URL 与端口，端口可用 WASH_LAB_PORT 指定）

自检（在题包 hongqi-wash-serverless/ 目录执行）：

    python tools/cold_start.py                 # 两次冷启动摘要一致 → REPRODUCIBLE
    python verifier/run.py --workspace workspace --no-solution   # 对初始 workspace 应失败
    python verifier/run.py                     # 应用参考解后应 VERIFIER_OK（96 项检查）
    python tools/check_mutants.py              # REFERENCE_OK / ALT_B_OK / MUTANTS_KILLED 8/8
    python tools/check_package.py              # PACKAGE_OK
    python tools/check_provenance.py           # PROVENANCE_OK

scripts/verify.sh 与 verifier/run.sh 是同等命令的 bash 包装；本机 bash 不可用时直接用 python 入口。

## 3. 业务规则（必须逐字遵守）

1. 门店时区为 Asia/Shanghai（来自设置 WEBSITE_TIME_ZONE），起止按当地时刻。
2. 洗衣机 8 分/分钟，烘干机 10 分/分钟（整数分）。会员烘干前 DRY_FREE_MINUTES=12 分钟免费，洗衣机无免费。
3. 周期开始时刻在当地 22:00–次日 05:59 之间的，对应收金额打 NIGHT_DISCOUNT_PCT=20 的折（八折），
   折扣 = round(可计费金额 × 折扣百分比 / 100)，四舍五入到整数分（0.5 向上）。
4. 夜结目标日期 = 当前时刻当地日期减 1 天。只汇总目标日期、状态不为 denied 的周期，按门店写入。

### 3.1 数据契约

- stores：pk=storeId, rk='meta'；machines：pk=machineId, rk='meta'（字段 storeId/kind）；members：pk=memberId, rk='meta'（字段 balanceUses 为非负整数；种子中 M059=1、M060=0，可用于验证余额耗尽时 denied 且不为负、余额不足 402）。
- cycles：pk=storeId, rk=cycleId；字段 cycleId, memberId, machineId, storeId, kind, minutes, billableMinutes, grossCents,
  discountCents, payableCents, startedAt, settleDate('YYYY-MM-DD'), status('started'|'finished'|'denied')。
- cycleDeduct：pk='cycle', rk=cycleId；每个被处理的周期恰好一行，字段 memberId, storeId, deducted(1 表示扣次, 0 表示未扣), status, balanceUses。
- settlements：pk=storeId, rk=目标日期('YYYY-MM-DD')；字段 totalCents, cycleCount, targetDate, done。每个门店每个目标日期恰好一行。
- checkpoints：pk=storeId, rk=目标日期；字段 cursor（已处理条数或游标）, totalCents, cycleCount, done。每个门店每个目标日期恰好一行。
- 设置必须是字符串键 DRY_FREE_MINUTES='12'、NIGHT_DISCOUNT_PCT='20'、WEBSITE_TIME_ZONE='Asia/Shanghai'，放在 infra/settings/prod.json。

### 3.2 HTTP 接口

- POST /api/cycles/start：JSON {memberId, machineId, minutes?}（minutes 默认洗衣机 35、烘干机 30，整数 1..120）。
  校验会员/机器存在且 balanceUses>=1，否则 404 / 402。选中机器所属门店，按规则计费，写 cycles（status=started）并向队列
  cycle-finished 发送 {cycleId, storeId, memberId}。返回 201 与
  {cycleId, memberId, machineId, storeId, kind, minutes, billableMinutes, grossCents, discountCents, payableCents, isNight, settleDate, status}。
  参数错误返回 400；配置缺失/非法时返回 503（不得用默认值继续计费）。
- GET /api/ready：配置合法返回 200 {ready:true, settings:{dryFreeMinutes, nightDiscountPct, timeZone}}；
  任一必填键缺失或非法返回 503 {ready:false, error:'CONFIG_INVALID', issues:[...]}。
- 旧接口必须保留：GET /api/health 返回 200 {ok:true, service:'mumian-wash'}；
  GET /api/members/{memberId}/balance 返回 200 {memberId, balanceUses}（会员不存在 404）。

### 3.3 队列 onCycleFinished

- 队列 cycle-finished 的消息为 {cycleId, storeId, memberId}。消息非法、周期不存在或会员不匹配时必须抛错，
  宿主按 dequeueCount 重试，达到 maxDequeueCount（默认 5）后移入 cycle-finished-poison，不能阻塞正常消息。
- 一个周期只能扣 1 次：重复投递返回原结果，余额不变；cycleDeduct 每周期恰好一行。
- 同会员多台设备同时结束（并发调用）时，余额必须逐次扣减、不能丢更新；用 ETag 乐观并发或等价机制重试。
- 余额为 0 时周期记为 denied、不扣次；余额不得为负。扣次成功后周期 status=finished 且 deductedUses=1。

### 3.4 夜结 nightlySettle

- Timer 触发，schedule 为 0 0 2 * * *，按设置时区解释。本地宿主触发时即用注入时钟的当前时刻。
- 目标日期按 Asia/Shanghai 的当地日期减 1 天；不得用 UTC 日期。历史种子数据覆盖 2026-12-11 至 2026-12-18，每天 50 条。
- 按门店读取周期、按 门店+日期 写 settlements 与 checkpoints。必须持久化检查点（粒度可到门店或更细，或采用等价的逐店重算+整行覆盖），使函数被宿主在中途超时/中止后，
  下一次触发可以续跑或重算并得到正确总额，不重复累计；重复触发也同样幂等（总额不变、行不重复）。
- host.json 的 functionTimeout 至少 60 秒（建议 5 分钟），要覆盖 4 店 400 单历史流水的最坏批次；日志级别设为 info。

### 3.5 发布与回滚

- scripts/deploy.mjs 必须从当前源码（wash-fn 与 wash-core，排除 wash-fn/dist 与构建缓存）打出新包，计算并校验清单 SHA-256，
  校验设置键（缺失/非法即非零退出），部署后核对主机索引到全部 6 个函数（balance, cyclesStart, health, nightlySettle, onCycleFinished, ready）
  以及回执中的 packageSha 与清单一致、不得残留旧 declaredPackageSha，然后才激活新版本，并让新版本与这份设置快照成对生效。
- scripts/rollback.mjs <releaseId>：激活目标版本并恢复该版本自己的设置快照（成对回滚），旧接口仍可访问。
- 调用日志：host.json 的 logging.level 设为 info；业务函数用 context.log.info 记录可追溯的关键信息（onCycleFinished 的 info 日志需包含 cycleId，nightlySettle 的 info 日志需包含 targetDate）；宿主会给每条日志带上 invocationId 与 releaseId。

## 4. 你需要交付什么

在 workspace/ 内修复（保持目录结构，不改 release-lab 平台本身，不改 verifier）：

1. 发布包构建与部署校验（scripts/deploy.mjs）、回滚（scripts/rollback.mjs）。
2. 应用设置（infra/settings/prod.json）与严格配置读取（wash-core/config.ts、/api/ready）。
3. 计费与时区（wash-core/pricing.ts、cycle-key.ts 以及函数调用）。
4. 次卡账本幂等与并发（wash-core/ledger.ts、onCycleFinished）。
5. 夜结分片、检查点、续跑与幂等（wash-core/settle.ts、nightlySettle）。
6. host.json（functionTimeout、日志级别）与必要函数修正。

不要改弱测试、不要硬编码种子答案、不要依赖网络或本机路径；正确实现应通过修改后的 verifier 与换实现的等价检查。

## 5. 验收标准（对应客户 AC）

1. 完整题包含任务说明、初始 workspace、参考解与 verifier：brief/、workspace/、solution/、verifier/。
2. 环境独立启动且稳定复现：纯 Node/Python 标准库，python tools/cold_start.py 两次摘要一致并打印 REPRODUCIBLE。
3. 独立 verifier：verifier/oracle.py 只读公开 HTTP、队列、表与发布账本复算每周期唯一扣次、会员余额、门店日结、清单/设置哈希；
   覆盖旧接口、单次启动、并发重复、超时续跑、夜结时刻、设置缺失 503；verifier/REVIEW.md 由非参考解作者复核。
4. 不完整实现与规避测试不通过、不同正确实现通过：初始 workspace 失败；8 个变异体（旧包、设置键错位、超时过短、重复扣次、
   余额丢更新、续跑重复结算、夜结 UTC、回滚丢设置）逐个被杀死；verification/alt_b 换幂等实现、结算流程与发布清单后仍通过。
5. 来源与授权：PROVENANCE.md 逐文件记作者、来源、许可、SHA-256 与改动；数据由 tools/gen_wash.py --seed 13166 全合成，无真实隐私。

## 6. 三轮反馈（brief/feedback-r1..r3.md）

按 r1→r2→r3 顺序阅读，它们是同一买家在联调中递进的补充要求，最终以实现全部要求为准。
