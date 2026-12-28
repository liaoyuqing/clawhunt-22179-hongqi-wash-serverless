# 《烘期》自助洗衣房计费与夜结 · Serverless 函数部署排障题包

虚构品牌「沐棉洗衣」的部署排障题：4 家门店、12 台设备、60 名会员、400 条合成历史流水（seed 13166）。
初始 workspace 带着真实的发布/配置/并发/夜结缺陷；参考解、独立 verifier、8 个变异体与换实现均在本仓库内。

## 快速开始

环境：Node.js 22.18+（原生 TS type stripping，零 npm 依赖）与 Python 3.11+（仅标准库）。无需 Docker、外网或云账号。

    cd workspace
    node scripts/seed.mjs
    node scripts/deploy.mjs
    node scripts/rollback.mjs rel-20261217-01
    node scripts/host.mjs

在题包根目录自检：

    python tools/cold_start.py          # 两次冷启动摘要一致 → REPRODUCIBLE
    python verifier/run.py              # 参考解 → VERIFIER_OK（96 项检查，写 verification/report.json）
    python verifier/run.py --no-solution --label initial   # 初始 workspace → VERIFIER_FAIL
    python verifier/run.py --overlay verification/alt_b/overlay --label alt_b
    python tools/check_mutants.py       # REFERENCE_OK / ALT_B_OK / MUTANTS_KILLED 8/8
    python tools/check_package.py       # PACKAGE_OK
    python tools/check_provenance.py    # PROVENANCE_OK
    node tools/capture_incident.mjs     # 重新捕获 incident/ 下的真实沙箱输出

bash 包装（scripts/verify.sh、scripts/cold-start.sh、verifier/run.sh）与 python 入口等价；在 WSL bash 不可用的 Windows 主机上，请直接用上面的 python 命令。

## 目录

- brief/task.md：完整任务说明、规则、数据契约、验收标准；feedback-r1..r3.md 为三轮递进反馈。
- incident/：receipt.json、host-index.json、app.log、rollback.log、timeline.md，全部由 capture_incident.mjs 在真实沙箱中捕获。
- workspace/：初始有缺陷的工程（wash-core、wash-fn、infra、scripts、release-lab、tools、data）。wash-fn/dist 是旧流水线留下的陈旧产物。
- solution/：参考解 overlay（8 个文件）与 apply.py；apply.py 把 overlay 覆盖到 workspace 副本。
- verifier/：run.py/run.sh、lib/driver.mjs、oracle.py、fixtures/、lib/pristine-release-lab/、REVIEW.md（独立复核）。
- verification/：report.json（参考解）、mutants.json/log、alt_b、initial、cold-start.log、package.log、provenance.log。
- tools/：gen_wash.py、cold_start.py、check_package.py、check_provenance.py、check_mutants.py、capture_incident.mjs、make_provenance.py。
- PROVENANCE.md：逐文件作者/来源/许可/SHA-256/改动说明；MANIFEST.md：交付清单与实测结果。

## 实测结果（本仓库交付时）

- python verifier/run.py（参考解）：96/96，VERIFIER_OK → verification/report.json。
- python verifier/run.py --no-solution（初始 workspace）：失败 → verification/initial-report.json 与 initial.log。
- alt_b：96/96，VERIFIER_OK → verification/alt_b-report.json。
- python tools/check_mutants.py：REFERENCE_OK、ALT_B_OK、MUTANTS_KILLED 8/8 → verification/mutants.json。
- python tools/cold_start.py：两次 digest 相同，INCIDENT_REPRODUCED + REPRODUCIBLE → verification/cold-start.log。

## 与投标承诺的差异说明

- 初始投标计划使用 Docker 固定 Node.js 20、Core Tools 4.x、Azurite 与镜像摘要。本机虽有 Docker 与 npm，
  但验收环境需要离线、确定且可重复，最终改为零依赖的本地沙箱 release-lab/：纯 Node.js 22 + TypeScript 源码，
  等价实现函数索引、设置快照、HTTP/队列/Timer 触发、表存储 ETag、毒队列、超时、发布/回滚与调用日志。
  因此没有 Dockerfile、Core Tools 或 Azurite 镜像，也不重分发任何第三方依赖；Node 版本要求为 22.18+（非 20）。
- 该调整不放宽任何 AC：故障点、8 个变异体、alt_b、独立 oracle、冷启动复现均真实运行并留有日志。
- 题包内的 incident/app.log、rollback.log、timeline.md 是合成事故场景在沙箱中真实运行后捕获的输出；
  业务门店、会员、设备与流水全部为虚构合成数据。

详见 PROVENANCE.md 与 MANIFEST.md。
