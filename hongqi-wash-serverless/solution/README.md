# 参考解（overlay）

solution/overlay/ 只含相对 workspace 的 8 个改动文件，apply.py 会把它们覆盖到 workspace 副本：

    python solution/apply.py --workspace <你的 workspace 副本>

| 文件 | 修复点 |
| --- | --- |
| wash-core/config.ts | 严格读取 DRY_FREE_MINUTES / NIGHT_DISCOUNT_PCT / WEBSITE_TIME_ZONE；缺键或非法抛 ConfigError，不再静默回落 |
| wash-core/ledger.ts | cycleDeduct（pk='cycle', rk=cycleId）唯一认领；重复投递返回原结果；余额按 ETag 重试；扣次后周期 finished/denied |
| wash-core/settle.ts | 按 Asia/Shanghai 算前一日；按门店读取、20 条一批写检查点（cursor/totalCents/cycleCount）；最终 settlements 覆盖式幂等写；完成后 checkpoint.done |
| wash-fn/functions/ready/index.ts | 配置非法返回 503 CONFIG_INVALID，合法返回 200 与配置 |
| wash-fn/host.json | functionTimeout 00:05:00；logging.level=info |
| infra/settings/prod.json | 正确键名与值：12 / 20 / Asia/Shanghai |
| scripts/deploy.mjs | 从 wash-fn 与 wash-core 重新打包（排除 dist 与缓存）；校验设置；部署但不激活；校验 6 个函数、清单 SHA 与 declaredPackageSha；通过后成对激活 |
| scripts/rollback.mjs | activateRelease(target, {restoreSettings:true})，成对恢复旧设置 |

预期（在题包根目录执行）：

    python verifier/run.py        # VERIFIER_OK，96/96，写 verification/report.json
    python tools/check_mutants.py # REFERENCE_OK / ALT_B_OK / MUTANTS_KILLED 8/8

替代正确实现：verification/alt_b/overlay 换了幂等实现（在 cycles 行上做 ETag 认领）、
夜结实现（每门店从零重算并整行覆盖）、发布清单布局（app/ 子目录）与回滚代码路径，同样通过全部检查。
