# 反馈 r3 · 夜结续跑、日志与回滚

- 夜结在 02:00 经常跑不完（当前 20 秒超时）。请提高 functionTimeout 并分批处理 + 落检查点；
  函数被平台在任意一次存储操作前中止后，下一次触发必须能续跑且不重复累计。重复触发也要幂等。
- 夜结目标日期必须用门店时区（Asia/Shanghai）算“前一天”，不得用 UTC 日期。
- 日志级别改 info，关键路径打 info 日志，日志里能按 invocationId / releaseId 追溯。
- 回滚 scripts/rollback.mjs <releaseId> 不能只切代码，还要恢复目标版本成对的设置快照；回滚后旧接口仍可用，随后可再次部署当前版本。
- 完成后：python tools/check_mutants.py 应 REFERENCE_OK / ALT_B_OK / MUTANTS_KILLED 8/8；python tools/cold_start.py 应 REPRODUCIBLE。
