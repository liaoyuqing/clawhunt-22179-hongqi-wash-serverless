# Evidence · 实测命令与结果（pid 22179）

captured_at: 2026-12-29 (Asia/Shanghai)

| 命令（在 hongqi-wash-serverless/ 下执行） | 退出码 | 关键实测输出 | 原始证据 |
| --- | --- | --- | --- |
| python tools/cold_start.py | 0 | run1/run2 相同 digest c05272560d024db053d024d0817d2b61db626a4c1061f2d5b22992cfd69368ae；INCIDENT_REPRODUCED；REPRODUCIBLE | verification/cold-start.log |
| python tools/gen_wash.py --seed 13166 | 0 | stores=4 machines=12 members=60 cycles=400；M059=1、M060=0 | workspace/data/seed.json；verifier/fixtures/seed.json |
| node tools/capture_incident.mjs | 0 | INCIDENT_CAPTURED；deploy_exit=0 indexed=0；rollback_functions=6；balance 6→4；nightlySettle failed：virtual timeout 21000ms > 20000ms | incident/ 全部文件；verification/incident-capture.log |
| python verifier/run.py（参考解，label reference） | 0 | SUMMARY total=96 passed=96 failed=0；VERIFIER_OK | verification/report.json；verification/reference.log |
| python verifier/run.py --no-solution（初始 workspace） | 1 | SUMMARY total=83 passed=11 failed=72；VERIFIER_FAIL | verification/initial-report.json；verification/initial.log |
| python verifier/run.py --overlay verification/alt_b/overlay --label alt_b | 0 | SUMMARY total=96 passed=96 failed=0；VERIFIER_OK | verification/alt_b-report.json；verification/alt_b.log |
| python verifier/run.py --seed-file verifier/fixtures/hidden_seed.json --label hidden_seed | 0 | SUMMARY total=96 passed=96 failed=0；VERIFIER_OK | verification/hidden_seed-report.json；verification/hidden_seed.log |
| python tools/check_mutants.py | 0 | REFERENCE_OK；ALT_B_OK；MUTANTS_KILLED 8/8；HIDDEN_REFERENCE OK；HIDDEN_ALT_B OK；HIDDEN_MUTANTS_KILLED 8/8 | verification/mutants.json；verification/mutants.log |
| python tools/check_package.py | 0 | PACKAGE_OK files=61 functions=6 mutants=8 scanned=197 | verification/package.log |
| python tools/check_provenance.py | 0 | PROVENANCE_OK files=112 statements=7 | verification/provenance.log |

说明：
- 环境：Node.js v22.22.2、Python 3.11.9、Git 2.54.0、Windows 10.0.26300；零 npm 依赖；未使用 Docker。
- 本机 WSL bash 不可用（WSL bash 启动失败（挂载错误），bash 不可用
- 所有 verification/*.log 已由 PowerShell 输出转换为 UTF-8；本文件位于仓库根 evidence/，副本日志在 hongqi-wash-serverless/verification/；不包含平台密钥、认证请求头、真实个人信息或本机绝对路径。
