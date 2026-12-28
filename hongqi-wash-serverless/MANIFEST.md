# MANIFEST · 《烘期》自助洗衣房计费与夜结 Serverless 部署排障题包

- 版本：v1（对应 pid 22179 / seed 13166）
- 交付日期：2026-12-29
- 技术栈：Node.js 22.18+（TypeScript 原生 type stripping，零 npm 依赖）、Python 3.11+（标准库）、本地 release-lab 沙箱
- 数据：4 门店 / 12 设备 / 60 会员 / 400 条历史周期，全部由 tools/gen_wash.py --seed 13166 合成

## 交付物

| 路径 | 内容 |
| --- | --- |
| brief/task.md | 任务说明、业务规则、数据契约、验收标准 |
| brief/feedback-r1.md .. r3.md | 三轮递进反馈（发布/配置 → 并发/重复 → 夜结续跑/日志/回滚） |
| incident/ | receipt.json、host-index.json、app.log、rollback.log、timeline.md（真实沙箱捕获） |
| workspace/ | 初始有缺陷工程、陈旧 wash-fn/dist、数据种子、上一版 fixture、发布脚本 |
| solution/ | 参考解 overlay（8 文件）+ apply.py |
| verifier/ | driver.mjs、oracle.py（独立复算）、run.py/run.sh、pristine 平台副本、fixtures、REVIEW.md |
| verification/ | report.json、alt_b-report.json、initial-report.json、mutants.json/log、cold-start.log、package.log、provenance.log |
| tools/ | gen_wash.py、cold_start.py、check_package.py、check_provenance.py、check_mutants.py、capture_incident.mjs、make_provenance.py |
| PROVENANCE.md | 作者、来源、许可、逐文件 SHA-256 与改动 |
| README.md | 运行方式、实测结果、与投标差异说明 |

## 验证结果（本仓库实测）

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| 参考解 verifier | 96/96 checks，VERIFIER_OK | verification/report.json |
| 初始 workspace | 失败（不完整实现不通过） | verification/initial-report.json 与 initial.log |
| alt_b 换实现 | 96/96，VERIFIER_OK | verification/alt_b-report.json 与 alt_b.log |
| 变异体 | 8/8 killed，REFERENCE_OK、ALT_B_OK | verification/mutants.json 与 mutants.log |
| 冷启动 | 两次摘要一致，INCIDENT_REPRODUCED + REPRODUCIBLE | verification/cold-start.log |
| 题包完整性 | PACKAGE_OK | verification/package.log |
| 来源授权 | PROVENANCE_OK | verification/provenance.log |
| 真实事故捕获 | deploy success 但 0 函数；回滚后 6 函数；重复投递 6→4；夜结 21 秒虚拟超时 | incident/ |

## 关键入口

    cd workspace && node scripts/seed.mjs && node scripts/deploy.mjs
    python tools/cold_start.py
    python verifier/run.py
    python verifier/run.py --workspace workspace --no-solution
    python tools/check_mutants.py
    python tools/check_package.py
    python tools/check_provenance.py

## 独立复核

verifier/REVIEW.md 由独立复核子代理（非参考解作者）审阅 verifier、运行检查后签署；结论与发现见该文件。

## 已知边界

- 本地沙箱不是真实的 Azure Functions 运行时；它只实现本题需要的函数索引、设置、触发、ETag、毒队列、超时与发布/回滚语义。
- Windows 主机的 WSL bash 不可用，bash 包装未在本机执行；同等 python 入口全部实测（见上表）。
- 首轮返修（平台 rework）不包含在本仓库；若买家要求调整，应基于本仓库新增 commit 并重新跑完上述检查。
