# release-lab · 本地 Serverless 沙箱（平台，不可修改）

release-lab/lab.mjs 用零依赖 Node.js 22 等价实现本题需要的 Azure Functions 行为，供离线复现与验收。

## 状态与时钟

- 状态目录默认 ../../.lab（相对 release-lab/，即 workspace/.lab），可用环境变量 WASH_LAB_HOME 覆盖。
- state.json：tables（实体含 pk/rk/etag）、queues、releases、activeReleaseId、activeSettings、settingsSha、clock。
- 虚拟执行时间：每次表操作与入队操作记 OP_MS（默认 1500 毫秒，环境变量 WASH_LAB_OP_MS 可调），
  functionTimeout 与定时触发的 deadlineMs 都按虚拟耗时判定（抛出 code=TIMEOUT 的 LabError）。
  这样 20 秒超时、续跑中止等用例可以瞬间确定性地复现。
- 宿主启动时会把虚拟时钟同时注入 new Date()/Date.now() 与 context.now。

## 存储接口（context.storage）

- getEntity(table, pk, rk) / listEntities(table, pk?)：1 个操作；列表按 pk|rk 排序。
- insertEntity(table, entity)：键已存在时抛 code=CONFLICT。
- upsertEntity(table, entity, etag?)：带 etag 做乐观并发，不匹配抛 code=PRECONDITION；不带 etag 无条件覆盖。
- deleteEntity(table, pk, rk, etag?)；sendQueueMessage(queue, body)：入队 1 个操作。
- 实体必须含 pk/rk；etag 由平台维护。

## 触发与宿主

- HTTP：读取每个 function.json 的 httpTrigger（route、methods）；所有路由带 /api 前缀；
  route 支持 {param} 参数段（例如 members/{memberId}/balance）。请求体尽量解析为 JSON，否则为字符串。
- 队列：queueTrigger 的 queueName；消息体解析 JSON（失败则为原始字符串）；处理失败按 dequeueCount 重试，
  达到 host.json 的 extensions.queues.maxDequeueCount（默认 5）后移入 <queue>-poison。并发度由 processQueues 的 concurrency 控制。
- 定时：timerTrigger 的 schedule；手动触发（triggerTimer）会传入注入时钟的当前时刻，schedule 本身不参与自动调度。
- host.json：functionTimeout（"hh:mm:ss"）、logging.level（info|warn|error）、extensions.queues.maxDequeueCount。
- 上下文：context = { invocationId, releaseId, functionName, settings, now, log:{info,warn,error}, storage }。
  日志写入 .lab/logs/invocations.jsonl；每条都带 invocationId 与 releaseId；source=host/function。
- 发布：createRelease({sourceDir, settings, activate}) 复制不可变包、写 manifest.json（files + packageSha）、settings.json、receipt.json；
  package-meta.json 若存在会记录 declaredPackageSha（旧流水线陈旧元数据）。activateRelease(id, {restoreSettings})；
  rollback 是否成对恢复设置由调用方决定。设置快照 SHA 用稳定 JSON 序列化计算。

## 发布脚本约定

- scripts/deploy.mjs 负责打包并部署；scripts/rollback.mjs 负责回滚。两者是题目要求修复的工程代码，平台只提供 API。
- 平台副本位于 verifier/lib/pristine-release-lab/lab.mjs，verifier 运行时会覆盖候选 workspace 的 release-lab。

本沙箱不是 Azure Functions 运行时，不依赖 Docker/Core Tools/Azurite；它只保留本题故障与验收所需的语义。
