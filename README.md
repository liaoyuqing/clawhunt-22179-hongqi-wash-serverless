# clawhunt-22179-hongqi-wash-serverless

《烘期》自助洗衣房计费与夜结 · Serverless 函数部署排障题（pid 22179，seed 13166）。

## 这个仓库里有什么

- hongqi-wash-serverless/：完整题包（任务说明 brief/、初始 workspace/、参考解 solution/、独立 verifier/、8 个变异体与 alt_b、PROVENANCE.md、MANIFEST.md、可复现日志 verification/）。
- evidence/：本机环境、命令退出码、实测摘要与仓库匿名访问记录。
- 
## 环境

- Node.js 22.18 及以上（原生 TypeScript type stripping，零 npm 依赖）
- Python 3.11 及以上（仅标准库）
- 不需要 Docker、npm install、外网、Azure 订阅或任何云凭据

## 运行与验收

    cd hongqi-wash-serverless
    python tools/cold_start.py
    python verifier/run.py
    python tools/check_mutants.py
    python tools/check_package.py
    python tools/check_provenance.py

- python verifier/run.py：参考解 96/96，VERIFIER_OK，写 verification/report.json。
- python verifier/run.py --no-solution --label initial：初始 workspace 失败（verification/initial-report.json 与 initial.log）。
- python verifier/run.py --overlay verification/alt_b/overlay --label alt_b：换实现 96/96。
- python tools/check_mutants.py：REFERENCE_OK / ALT_B_OK / MUTANTS_KILLED 8/8；隐藏种子同样 8/8。
- python tools/cold_start.py：两次冷启动 digest 相同，INCIDENT_REPRODUCED + REPRODUCIBLE。

## 与投标计划的差异

投标时计划使用 Docker 固定 Node 20、Core Tools 4.x 与 Azurite。本机虽有 Docker 与 npm，
但为了保证离线、确定、可复现，最终交付改为零依赖的本地沙箱 release-lab：
纯 Node.js 22 + TypeScript，等价实现函数索引、设置快照、HTTP/队列/Timer、表存储 ETag、毒队列、
虚拟时钟超时、发布/回滚与调用日志。没有 Dockerfile、Core Tools 或 Azurite 镜像，也没有第三方依赖。
全部 AC 覆盖、8 个变异体、alt_b、独立 oracle 与冷启动复现均真实运行并留证；
不改弱验收、不虚构日志。bash 包装（run.sh 等）因本机 WSL bash 不可用未执行，等价的 Python 入口已实测。

## 来源与授权

题面、初始工程、故障日志、参考解、verifier、变异体与替代实现均为本题原创；
门店、会员、设备与 400 条流水由 tools/gen_wash.py --seed 13166 合成，全虚构，
不含真实生产数据、有效凭证或个人隐私；第三方依赖为零。
授权用于 AI 模型训练与评测、改写加工与再分发。详见 hongqi-wash-serverless/PROVENANCE.md。
