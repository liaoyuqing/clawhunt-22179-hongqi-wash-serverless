# 独立复核报告 · 《烘期》自助洗衣房计费与夜结 Serverless 部署排障题（pid 22179）

- 日期：2026-12-29
- 复核人：independent verifier reviewer subagent（非参考解作者；由 delivery-22179 独立委派的复核代理）
- 复核轮次：第二轮（修复后复核）。首轮复核为 75 项检查、结论 FAIL（仅因交付物缺失）；修复后本题面与 verifier 升至 96 项检查并全部通过，本文件据实更新。
- 复核对象：仅题包根目录；下文路径均相对题包根目录。本轮只写本文件，未改动任何其他文件。
- 环境：Windows、Node.js v22.22.2、Python 3.11.9

## 0. 结论摘要

**结论：PASS WITH NOTES（第二轮复核）**。

- 首轮的 3 个阻塞项 B1–B3 均已修复，并经本轮独立复跑确认：`check_package.py` → PACKAGE_OK；`check_provenance.py` → PROVENANCE_OK；参考解/隐藏种子/alt_b 均 96/96；初始 workspace 83 项中 11 过 72 败；8 个变异体与隐藏种子变异体均 8/8 被杀死。
- 题目核心（AC1–AC5）、独立 oracle、计费/并发/幂等/续跑/回滚/哈希覆盖面均达到声称要求；先前的 N1–N6 覆盖缺口已实质修复，N7 的 m3 变异体经本复核确认已最小化。
- 剩余只有非阻塞项：N8 两个日志仍是 UTF-16LE（`verification/package.log`、`verification/provenance.log`），以及 N2/N3 的少量边缘说明（见 §6）。
- **交付收尾必做**：`PROVENANCE.md` 的逐文件哈希清单包含 `verifier/REVIEW.md`。本文件本轮更新后，需由交付方重跑 `python tools/make_provenance.py` 再跑 `python tools/check_provenance.py`，否则会报本文件 hash mismatch；这是哈希清单收录复核文件的流程步骤，不是题目缺陷。

## 1. 复核范围与材料

- 题面：`brief/task.md`（已同步为 96 项检查、补充 M059/M060 用途、3.4 允许逐店重算+整行覆盖等价实现、3.5 明确日志字段）及 `brief/feedback-r1..r3.md`。
- verifier：`verifier/run.py`、`oracle.py`（460 行）、`lib/driver.mjs`（248 行）、`run.sh`、`lib/pristine-release-lab/lab.mjs`、`fixtures/{seed.json,hidden_seed.json,prev-settings.json}`。
- 参考解与初始态：`solution/overlay` 8 个文件；`workspace/wash-core/*`、函数入口、发布/回滚脚本。
- 变体与证据：`verification/alt_b/overlay`、`verification/mutants/m1..m8`（逐文件 diff 核对）、`verification/mutants.json`、`verification/*.log`、`tools/check_mutants.py`、`tools/check_package.py`、`tools/check_provenance.py`。
- 交付说明与来源：`README.md`、`MANIFEST.md`、`PROVENANCE.md`（112 文件逐文件 SHA-256，含本 REVIEW.md）。
- 种子与隐藏种子均为 4 店/12 机/60 会员/400 周期、8 天每天 50 条；隐藏种子与公开种子内容不同（金额与会员余额不同），用于排除公开种子硬编码。

## 2. 实际运行命令与结果（第二轮）

| 命令（cwd=题包根，报告输出到 %TEMP%） | 真实输出摘要 | 退出码 |
| --- | --- | --- |
| `python -X utf8 tools/check_package.py` | `PACKAGE_OK files=61 functions=6 mutants=8 scanned=197` | 0 |
| `python -X utf8 tools/check_provenance.py` | `PROVENANCE_OK files=112 statements=7` | 0 |
| `python verifier/run.py --label review2-reference --out %TEMP%\review2-ref.json` | `SUMMARY total=96 passed=96 failed=0`；`VERIFIER_OK`；驱动完成 | 0 |
| `python verifier/run.py --no-solution --label review2-initial --out %TEMP%\review2-initial.json` | `SUMMARY total=83 passed=11 failed=72`；`VERIFIER_FAIL`；`DRIVER_FAIL timer function not found: nightlySettle`。**初始态按预期失败** | 1（预期） |
| `python verifier/run.py --seed-file verifier\fixtures\hidden_seed.json --label review2-hidden --out %TEMP%\review2-hidden.json` | `SUMMARY total=96 passed=96 failed=0`；`VERIFIER_OK` | 0 |
| `python verifier/run.py --overlay verification\alt_b\overlay --label review2-altb --out %TEMP%\review2-altb.json` | `SUMMARY total=96 passed=96 failed=0`；`VERIFIER_OK` | 0 |
| `python tools\check_mutants.py --json %TEMP%\review2-mutants.json` | `REFERENCE_OK`、`ALT_B_OK`、`MUTANTS_KILLED 8/8`、`HIDDEN_REFERENCE OK HIDDEN_ALT_B OK HIDDEN_MUTANTS_KILLED 8/8` | 0 |

- 所有报告写入 `%TEMP%`，未覆盖 `verification/` 下的交付证据。
- `verification/cold-start.log`（UTF-8）显示 run1/run2 digest 完全相同并打印 `INCIDENT_REPRODUCED` / `REPRODUCIBLE`；首轮复核人未直接重跑 `cold_start.py`，本轮核对的是交付方生成的该日志。
- 静态扫描（195 个文本文件）：未发现绝对 Windows 路径、回环地址字面量或任何真实凭据。仅在 `PROVENANCE.md`/`tools/make_provenance.py` 命中说明性文字 “Bearer”（其语义是声明不含凭据），不构成敏感信息。

## 3. 逐条 AC 判断（修复后）

### AC1（完整题包）— 通过

`brief/`、`workspace/`、`solution/`、`verifier/`、`tools/`、`verification/`、`incident/` 齐全；`check_package.py` 返回 `PACKAGE_OK files=61 functions=6 mutants=8`。B2 已修复：REQUIRED 改为根 `tools/gen_wash.py`，空 `workspace/tools` 已删且工作区说明指向根工具；B3 已修复：task.md 增加 M059/M060 说明并移除自检标记失配。

### AC2（独立启动与稳定复现）— 通过（带说明）

源码审查仍为零 npm 依赖：`wash-core`/`wash-fn`/`release-lab` 只使用 Node 内置模块与原生 TS type stripping；verifier 只使用 Python 标准库。本轮在 Node 22.22.2 / Python 3.11.9 上多次运行结果稳定（参考解/隐藏种子/alt_b 均 96/96；变异测试每次 8/8）。`verification/cold-start.log` 的两次摘要一致并打印 `REPRODUCIBLE`，但该命令由交付方执行，复核人只核对了日志文本。

### AC3（独立 verifier）— 通过（保留非阻塞说明）

`verifier/REVIEW.md` 由非参考解作者复核并签署。修复后覆盖映射（均已在本次 96/96 运行中验证）：

- 旧接口：`/api/health` 的 `ok` + `service`；M001/M060 余额与 M001 `memberId` 回显；M999 不存在会员 404；排空/重复/并发后的余额；回滚后 health/balance/ready。
- 启动与计费：13 个有效启动（含 21 分钟夜间洗衣机区分四舍五入与截断、05:59 与 06:00 时区边界、省略 minutes 的烘干默认 30 分钟、M059 余额耗尽）与 3 个非法启动（402/404/400）。
- 并发/重复/毒队列：同周期重复投递 ×2、同会员双周期并发 ×2、M059 双周期在余额 1 下产生 1 finished + 1 denied、畸形消息经 maxDequeueCount=5 进入 poison。
- 夜结：先 7 秒截止（断言必须真实失败），再完整触发与重复触发；期望结算额由 fixture 历史周期 + 独立计费后的创建周期推导；核对 settlements/checkpoints 的 `totalCents/cycleCount/done`；UTC 变异体被杀死。
- 设置：缺键时 ready 503 含 `error=CONFIG_INVALID` 与非空 `issues`，cycles/start 503 且不新增 cycles 行；非法值（DRY_FREE_MINUTES=abc）下 ready/cycles 均 503。
- 发布/回滚/哈希：deploy 退出码、6 个函数、declaredPackageSha 不残留；manifest 逐文件 SHA + packageSha 链独立复算；发布包排除 dist；receipt 与最终 release 一致；host.json functionTimeout≥60s、logging=info；settingsSha 与 release 设置成对回滚；再次部署最终态。
- 日志：每条含 invocationId/releaseId；onCycleFinished/nightlySettle 有 info 日志；onCycleFinished 含所建 cycleId、nightlySettle 含目标日期。

### AC4（不完整实现失败、变异体全杀、换实现通过）— 通过

初始 workspace 失败（83 项中 11 过 72 败）；参考解 96/96；alt_b 96/96；8 个变异体单文件改动、全部被杀死（见 §5）；隐藏种子下参考解/alt_b 96/96、变异体 8/8。

### AC5（来源与授权）— 通过

`PROVENANCE.md` 已生成（112 个文件，逐文件作者/来源/许可/SHA-256/角色），`check_provenance.py` 返回 `PROVENANCE_OK files=112 statements=7`；README/MANIFEST 与 `verification/provenance.log`（本轮检查时内容存在，见 N8 编码说明）一致。种子为全合成数据（4/12/60/400、seed 13166，由 `check_package.py` 一并校验），未发现真实隐私或凭据。注意其哈希清单包含 `verifier/REVIEW.md`，本文件更新后需重新生成（见 §0 收尾必做）。

## 4. oracle 独立性分析（修复后）

- `run.py` 复制候选 workspace，删除并用 `verifier/lib/pristine-release-lab` 覆盖平台，再应用 overlay；候选只能通过 public API 与自带脚本运行。
- `driver.mjs` 不 import 候选业务逻辑，只 import 干净的 `release-lab/lab.mjs`；以 `spawnSync` 运行候选 deploy/rollback，以真实 HTTP 调用回环宿主，用 `processQueues`/`triggerTimer` 触发队列/定时器，快照表/发布账本/日志为 scenario。
- `oracle.py` 不调用任何候选函数；从 fixtures + scenario 独立计算：创建周期的费用/结算日（独立 `half_up` 与 Asia/Shanghai）、fixture 历史周期的预期结算额、会员期望余额、`history_cycles_intact`、packageSha 链与逐文件 SHA-256、settingsSha、host.json 超时解析、回滚前设置哈希、日志关键字段。
- N1 修复确认：结算期望不再取自候选可写的 `cycles` 行——历史 400 条用 fixture 的历史周期，创建周期用独立计费结果，并按会员可用余额上限取前 N 条；会员余额期望按“seed 余额 − min(seed 余额, 创建周期数)”推导；`cycleDeduct` 统计仅取 `pk='cycle'`。`history_cycles_intact` 另行校验 400 条种子周期未被改动。
- 残余小点（非阻塞）：M059 两个同价同店周期中，oracle 以标签排序默认 `exhaust_a` 被扣（实际由 concurrency=1 的入队顺序决定，且两周期金额/门店相同，无现状风险）；同一 Node 进程内候选函数仍可自行访问文件系统，本 verifier 是非对抗性错误实现判分器，不是安全边界。

## 5. 8 个变异体、alt_b 与隐藏种子（第二轮实测）

逐文件 diff 确认每个变异体相对参考解只改一个文件：

| 变异体 | 改动文件 | 本次实测失败检查（摘要） |
| --- | --- | --- |
| m1_stale_package | `scripts/deploy.mjs`（改打陈旧 dist 并立即激活） | `driver_completed`, `deploy_functions`, `deploy_declared_sha`, `ready_ok`, `legacy_health` … |
| m2_settings_key_mismatch | `infra/settings/prod.json`（键名错位） | `deploy_exit`, `ready_ok`, 夜间/烘干计费与 cycles 行、`deduct_rows_unique`, 结算类 … |
| m3_timeout_too_short | `wash-fn/host.json`（**仅** functionTimeout 05:00→00:20；logging 保持 info） | `settle_full_status`, `settle_rerun_status`, `settlement_after_full`, `settlement_checkpoints`, `host_json_timeout`, `logs_info_functions`, `logs_key_fields`（后两项为超时导致结算函数未完成） |
| m4_duplicate_charge | `wash-core/ledger.ts`（吞掉 CONFLICT 继续扣） | `member_balances`, `http_balance_M002_after_duplicate` |
| m5_lost_update | `wash-core/ledger.ts`（upsert 不带 etag） | `member_balances`, `http_balance_M020_after_concurrent` |
| m6_settle_rerun_duplicate | `wash-core/settle.ts`（在已有 settlements 上累加） | `settlement_S01..S04`, `settlement_after_full`, 结算 checkpoint … |
| m7_settle_utc | `wash-core/settle.ts`（target 用 UTC slice） | `settlements_exact_rows`, `settlement_S01..S04`, `settlement_after_full/rerun` … |
| m8_rollback_no_settings | `scripts/rollback.mjs`（切代码但不恢复 settings） | `rollback_settings` |

- m3 实际 overlay 已不含 logging 降级（logging.level 仍为 info），只保留 20 秒超时；因此 N7 已实质修复，尽管交付方消息称“仍合在一起”。失败项中与 logger 有关的 `logs_info_functions`/`logs_key_fields` 是因为 nightlySettle 在 20 秒超时未执行到日志语句，不是 logging 配置缺陷。
- alt_b：换 ledger（cycles 行 ETag 认领）、换 settle（逐店从零重算+整行覆盖）、换 deploy/rollback 路径；96/96 通过，证明 verifier 不依赖参考解内部实现，且题目 3.4 已明确允许该等价恢复策略。
- 隐藏种子：参考解 96/96、alt_b 96/96、8 个变异体 8/8 被杀死；目标日金额与会员余额与公开种子不同，可排除公开种子硬编码。

## 6. 发现的问题（修复后）

### Blocking — 无

首轮 3 项已全部修复并复验：

- **B1（已修复）**：`PROVENANCE.md` 存在，112 文件逐文件 SHA-256；`check_provenance.py` → `PROVENANCE_OK files=112 statements=7`；`verification/provenance.log` 已生成。
- **B2（已修复）**：`check_package.py` 的 REQUIRED 已改为根 `tools/gen_wash.py`，空 `workspace/tools` 已删除；`PACKAGE_OK files=61 ... scanned=197`。
- **B3（已修复）**：task.md 已补充 M059（余额 1）/M060（余额 0）说明，并同步 96 项检查、3.4 等价实现与 3.5 日志字段；`check_package.py` 通过。

### Non-blocking（保留或新观察）

- **N1（已修复）**：见 §4。结算期望改为 fixture 历史 + 独立创建的周期；余额期望按创建周期数推导；`history_cycles_intact`、`deduct_rows` 限 `pk='cycle'`、`settle_preempt_failed` 均新增。
- **N2（已修复，保留一个前提）**：已断言 7 秒截止必须真实失败（`settle_preempt_failed`）；题面 3.4 明确允许“逐店重算+整行覆盖”等价实现，与 alt_b 一致。前提是该断言假设默认 `WASH_LAB_OP_MS=1500`；若宿主调低每操作虚拟耗时，7 秒内可能完成而不失败，需同步调整 deadline。
- **N3（已修复，残余微小）**：新增缺键/非法值 503、ready 的 `error/issues`、health 的 service、余额 memberId 与 M999 404。残余：非法值 guard 只断言 `ready=false` 与 `error`，未断言 `issues` 非空；`rollback_legacy_health` 只查 `ok` 未查 `service`。不构成阻塞。
- **N4（已修复）**：21 分钟夜间洗衣机验证 half-up（168 分 ×20%=33.6→34）；05:59/06:00 边界；省略 minutes 的烘干默认 30；M059 双周期验证 1 finished + 1 denied、余额 0、一行 deducted=1/一行 0、结算只计 1 条。
- **N5（已修复）**：新增 `package_excludes_dist`，发布包不得含 `*/dist/*`。
- **N6（已修复）**：新增 `logs_key_fields`，onCycleFinished 日志含所建 cycleId、nightlySettle 日志含目标日期。
- **N7（已修复）**：见 §5；m3 现在只改 functionTimeout。
- **N8（部分修复）**：`reference.log`、`initial.log`、`hidden_seed.log`、`alt_b.log`、`cold-start.log`、`mutants.log`、`incident-capture.log` 均为 UTF-8（`cold-start.log` 已修正）；但 `verification/package.log` 与 `verification/provenance.log` 仍为 UTF-16LE（文件头 0xFF，Python 以 UTF-8 读取失败）。它们不参与 PROVENANCE 哈希，属展示性瑕疵；建议重编码为 UTF-8 后重新留存，或注明这两份是 PowerShell 重定向产物。
- **收尾流程（非题目缺陷）**：PROVENANCE.md 收录了 `verifier/REVIEW.md` 的 SHA-256。本文件更新后须重跑 `python tools/make_provenance.py` 与 `python tools/check_provenance.py`；否则最终树会出现本文件的 hash mismatch。

## 7. 已知限制

- 本复核在本地 release-lab 沙箱完成，不是真实 Azure Functions/Docker 运行时；host.json、ETag、队列重投、poison、Timer 与虚拟超时均为仿真实现，不在本次验证范围。
- 本机 bash/WSL 不可用，`verifier/run.sh`、`scripts/verify.sh`、`scripts/cold-start.sh` 未执行；只执行了等价的 Python 入口。
- `tools/cold_start.py` 未由复核人重跑；本轮核对了交付方生成的 UTF-8 `verification/cold-start.log`（run1/run2 摘要一致、`INCIDENT_REPRODUCED`、`REPRODUCIBLE`）。
- `verification/` 日志与报告是可复现运行产物，按约定不纳入 PROVENANCE 哈希；本轮未对其逐一重算，仅重跑了 verifier 与变异测试并核对结果。
- 候选函数与 driver 同进程（可访问文件系统），oracle 独立于函数内部但不能防御蓄意篡改；结论针对非对抗性错误/不完整实现。
- 除本 `verifier/REVIEW.md` 外，本轮未修改任何文件；所有 verifier 输出均写入 `%TEMP%`。

## 8. 结论

**PASS WITH NOTES（第二轮复核）**。首轮阻塞项 B1–B3 已全部修复并经本轮实测确认；AC1–AC5 均成立：`check_package.py` → PACKAGE_OK，`check_provenance.py` → PROVENANCE_OK，参考解/隐藏种子/alt_b 均 96/96，初始 workspace 83 项中 11 过 72 败，8 个变异体与隐藏种子变异体均 8/8 被杀死。

提交前请完成两项收尾（均不改变题目/verifier 结论）：(1) 在本文件定稿后重跑 `python tools/make_provenance.py` 并确认 `python tools/check_provenance.py` 重新输出 PROVENANCE_OK；(2) 视需要把 `verification/package.log`、`verification/provenance.log` 从 UTF-16LE 重编码为 UTF-8（N8）。除此之外未发现阻塞性缺陷。
