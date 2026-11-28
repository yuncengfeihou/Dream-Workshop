# HANDOFF（当前会话交接面板）

> **更新时间**：2026-11-28（方案 B 独立工程分割 + `.env` 密钥收口 + GitHub `Dream-Workshop` 首次推送） ｜ **当前版本**：`造梦工坊 DreamForge v0.4.8`（`SAVE_SCHEMA_VERSION = 5`，服务运行于 `http://127.0.0.1:3789`）  
> **同步状态**：已执行方案 B 工作区独立分割——`造梦工坊/` 成为完全自包含独立工程与 Git 仓库（已推送 `https://github.com/yuncengfeihou/Dream-Workshop` `main` 分支）；密钥已从旧 `model.md` 无泄漏收口至 `.env`；修复 `config.ts`、`import-jiangdaren.ts`、`build-canon-rag.ts`、`p5-dataset-lib.ts`、`p5-r2-dataset-lib.ts`、`verify-phase4.ts` 外部路径依赖，改由 `.env` 驱动；离线门禁全绿并已重启 `3789` 服务探活。  
> **激活阶段**：`DreamForge v0.4.8` 独立工程化收官，可直接以 `造梦工坊/` 为唯一工作区打开并继续迭代，或访问 `http://127.0.0.1:3789` 实机游玩。

---

## 1. 立即执行清单（Next Action）

- [x] **v0.4.8 全量缺陷修复与契约底座**：[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)、[worldpack-linter.ts](./src/shared/worldpack-linter.ts)（`0 error / 0 warn / 4 info`）、`test:invariants`（T1–T11）及 Batch A1–D1 共 16 项零破档修复全部验收通过
- [x] **方案 B 独立工作区分割与归档整理**：
  - 外层 `工作空间/` 收敛为 3 个平级目录：`造梦工坊/`（独立工程根）、`参考资料/`（创作素材 + 小说原著 + 开发素材）、`SillyTavern资源归档/`（冻结 `st_build/` + 原 ST 文档）；根目录零散文件全部归位清空
  - 清理 `data/saves/_v2~v4_archive` 与 `data/benchmarks/_v2_archive` 不可加载历史旧档（现行 v5 存档 `save_mwy1zkb3_82eb47` / `save_mwyp3njj_cf6b2d` 零改动）
- [x] **`.env` 密钥收口与外部路径解耦**：`model.md` 已迁入 `.env` 并删除；`config.ts` 新增 `getExternalPaths()` / `resolveExternalDir()`（支持 `DF_REFERENCE_DIR` / `DF_NOVEL_SOURCES_DIR` / `DF_NOVEL_DIR` / `DF_ST_ARCHIVE_DIR` / `DF_ST_BUILD_DIR`），全面修复 5 处导入/基准/验收脚本路径
- [x] **文档迁入、全局技能同步与 GitHub 推送**：更新独立版 `AGENTS.md` / `README.md` / `HANDOFF.md` 及内部文档引用；安全审校 `.gitignore` 并推送至 `yuncengfeihou/Dream-Workshop` `main`
- **后续按需规划**：下一次升级 `SAVE_SCHEMA_VERSION` 5→6 时可连同 `embedding_model TEXT` 列与一键重建向量一并规划；后续基于新小说/原创设定集制卡时，通过 `.env` 配置素材路径即可

---

## 2. 本轮关键决策、避坑与环境真相（Decisions & Gotchas）

1. **GitHub 公开仓库隐私边界**：`Dream-Workshop` 为公开仓库，`.gitignore` 已严格排除 `.env`、`data/engine-settings.json`、`data/ui-state.json`、`data/log-settings.json`、`data/saves/`、`data/assets/`、`data/benchmarks/`、`data/worldpacks/*.sqlite*` 及第三方导入预设 `mirror-daan.preset.json`。
2. **外部只读素材与独立工程边界**：引擎代码与常规离线门禁不强依赖外层 `../参考资料/` 与 `../SillyTavern资源归档/`；仅离线导入器与千轮建库脚本在存在时按 `.env` 变量或同级回退只读读取。
3. **审查与未覆盖边界**：前后端核心源码继续保持 0 作品硬编码；前端 C2 SSE 中止窄窗、C3 超 135s 轮询与 A2 双弹窗交互以代码/构建核验为主，待下次浏览器实机顺手体验。

---

## 3. 关键文件锚点（File Pointers）

- **总纲与契约**：[AGENTS.md](./AGENTS.md) ｜ [ARCHITECTURE.md](./ARCHITECTURE.md) ｜ [CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) ｜ [docs/README.md](./docs/README.md)
- **配置与导入解耦**：[src/server/config.ts](./src/server/config.ts)、[src/server/importers/import-jiangdaren.ts](./src/server/importers/import-jiangdaren.ts)、[src/server/importers/build-canon-rag.ts](./src/server/importers/build-canon-rag.ts)
- **契约与回归门禁**：[worldpack-linter.ts](./src/shared/worldpack-linter.ts)、[verify-invariants.ts](./scripts/suites/verify-invariants.ts)、[verify-memory-v2.ts](./scripts/suites/verify-memory-v2.ts)、[verify-phase4.ts](./scripts/suites/verify-phase4.ts)
- **引擎与前端核心**：`src/shared/memory-partition.ts`、`src/server/db/save-store.ts`、`src/server/engine/pass0-compiler.ts`～`orchestrator.ts`、`src/web/App.tsx`

---

## 4. 里程碑压缩表（Done Summary）

| 阶段 | 交付物 | 状态 |
| :--- | :--- | :---: |
| Batch 1–7 (v0.4.4–v0.4.5) | 千轮分页、XML 上下文、服务端 `ui-state.json`、外置大脑、Schema v5 思维链隔离 | ✅ |
| v0.4.6 – v0.4.8 | 极简书架、统一审查复核、契约与 Linter、T1–T11、16 项零破档全量修复 | ✅ |
| 工程独立与上云收官 | 方案 B 独立分割、`.env` 收口、断链解耦、文档重整、GitHub `Dream-Workshop` 推库 | ✅ |

---

## 5. 新会话一键启动口令

> `接手会话`
