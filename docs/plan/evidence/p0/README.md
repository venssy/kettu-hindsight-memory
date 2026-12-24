# P0 证据

- 采集：2026-12-24
- 目标：现有 `hindsight`（Hindsight 1.4.1）与 `kettu`（0.1.101）；测试 bank `kettu-test-p0`
- 执行路径：SSH → `docker exec -i kettu node --input-type=module -`（走插件相同的容器网络）

| 文件 | 内容 |
| --- | --- |
| `p0a.mjs` | retain / get / update / list 基础往返 |
| `p0b.mjs` | 回收站全链路（首版） |
| `p0c.mjs` | 回收站紧凑测量（时延） |
| `p0async.mjs` | async retain：41 ms 返回，文档约 84 s 可读 |
| `p0mode.mjs` | concise / verbatim / chunks 写入时延 |
| `p0bulk.mjs` | 30 文档批量写入、列表、recall、大文档 |
| `p0upd.mjs` | chunks 更新、bank 计数前后对比 |
| `banks-before.json` / `banks-after.json` | 测试前后 bank 计数（仅 id/fact_count/last_write_at） |

运行：

```sh
ssh <host> 'docker exec -i kettu sh -lc "node --input-type=module -"' < p0c.mjs
```

结果与结论见 [../../spike-report.md](../../spike-report.md)。脚本会写 `kettu-test-p0`，不要对现有 bank 运行。
