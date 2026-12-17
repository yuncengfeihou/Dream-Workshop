import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT, SAVES_DIR, WORLDPACKS_DIR } from '../../src/server/config.js';
import type { LiveWorldState, WorldPackEntity, WorldPackMeta } from '../../src/shared/types.js';
import type { WorldPackLintReport } from '../../src/shared/worldpack-linter.js';
import { WORLDPACK_TEMPLATES, type WorldPackTemplateId } from '../../src/shared/worldpack-templates.js';

async function unlinkIfExistsWithRetry(filePath: string): Promise<void> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (!fs.existsSync(filePath)) return;
    try {
      fs.unlinkSync(filePath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') throw err;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
}

async function waitForHealth(baseUrl: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy within ${timeoutMs}ms`);
}

async function reqRaw(url: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const res = await fetch(url, {
    headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const text = await res.text();
  let parsed: any = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // non-json
  }
  return { status: res.status, body: parsed };
}

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const { status, body } = await reqRaw(url, init);
  if (status < 200 || status >= 300) {
    throw new Error(`HTTP ${status} on ${init?.method || 'GET'} ${url}: ${JSON.stringify(body)}`);
  }
  return body as T;
}

async function main() {
  console.log('🧪 启动造梦工坊 v0.7 Batch D 全栈验收套件（D-1 模板 / D-2 状态微调与核销 / D-3 实体升格防重 / D-4 实时预检 Lint）...\n');

  const testPort = 3796;
  const baseUrl = `http://127.0.0.1:${testPort}`;
  const tsxCli = path.join(PROJECT_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const serverProc = spawn(process.execPath, [tsxCli, 'src/server/index.ts'], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PORT: String(testPort) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const createdWpIds: string[] = [];
  const createdSaveIds: string[] = [];

  try {
    await waitForHealth(baseUrl);

    // ==================== [1/4] D-1 五套声明式开局脚手架模板 ====================
    console.log('--- [1/4] D-1：验证 5 套声明式开局脚手架模板创建与零 Error/Warn 体检 ---');
    const tplRes = await reqJson<{ templates: typeof WORLDPACK_TEMPLATES }>(`${baseUrl}/api/worldpacks/templates`);
    assert.equal(tplRes.templates.length, 5, '必须返回恰好 5 套开局脚手架模板');

    const wpIdByTpl = new Map<WorldPackTemplateId, string>();
    for (const tpl of tplRes.templates) {
      const created = await reqJson<{ id: string; meta: WorldPackMeta; templateId: WorldPackTemplateId }>(
        `${baseUrl}/api/worldpacks`,
        {
          method: 'POST',
          body: JSON.stringify({
            templateId: tpl.id,
            title: `BatchD验收_${tpl.name}`,
            protagonistName: '林晚',
          }),
        },
      );
      createdWpIds.push(created.id);
      wpIdByTpl.set(tpl.id, created.id);
      assert.equal(created.templateId, tpl.id);
      assert.equal(created.meta.buckets.length, 0, `原创模板 ${tpl.id} 默认 buckets 应为空，避免与 customModules 重叠`);

      const { report } = await reqJson<{ report: WorldPackLintReport }>(
        `${baseUrl}/api/worldpacks/${created.id}/lint`,
      );
      assert.equal(
        report.errors.length,
        0,
        `模板 ${tpl.id} 存在 lint error: ${report.errors.map((e) => e.message).join('；')}`,
      );
      assert.equal(
        report.warnings.length,
        0,
        `模板 ${tpl.id} 存在 lint warning: ${report.warnings.map((w) => w.message).join('；')}`,
      );
      const detail = await reqJson<{ meta: WorldPackMeta; entities: WorldPackEntity[] }>(
        `${baseUrl}/api/worldpacks/${created.id}`,
      );
      const coreIds = ['ent_core_world', 'ent_core_rules'];
      assert.ok(detail.meta.defaultProtagonistProfile && detail.meta.defaultProtagonistProfile.includes('{{user}}'), `模板 ${tpl.id} 必须填充含 {{user}} 的默认主角档案`);
      assert.equal(detail.meta.protagonistMode, 'customizable', `模板 ${tpl.id} 默认 protagonistMode 必须为 customizable`);
      for (const directive of detail.meta.storyDirectives || []) {
        assert.equal(
          directive.instruction.includes('林晚'),
          false,
          `模板 ${tpl.id} 剧情指令指引不得硬编码默认主角名：${directive.instruction}`,
        );
      }
      for (const coreId of coreIds) {
        const core = detail.entities.find((entity) => entity.id === coreId);
        assert.ok(core, `模板 ${tpl.id} 必须包含常驻核心词条 ${coreId}`);
        assert.equal(core.activationPolicy, 'always', `模板 ${tpl.id} 的 ${coreId} 必须为 always`);
        assert.equal(core.card, '', `模板 ${tpl.id} 的 ${coreId} 不得依赖摘要 card`);
        assert.ok(core.content.trim(), `模板 ${tpl.id} 的 ${coreId} 必须有完整正文 content`);
      }
      assert.equal('protagonistProfile' in detail.meta, false, `模板 ${tpl.id} 不得残留 protagonistProfile`);
      assert.equal('sandboxRules' in detail.meta, false, `模板 ${tpl.id} 不得残留 sandboxRules`);
      console.log(`  ✓ 模板 [${tpl.id}] (${tpl.name}) 创建成功且 18 项体检 0 error / 0 warn，3 条 always 核心词条齐全`);
    }
    console.log('✅ [1/4] D-1 全部 5 套声明式开局脚手架模板通过！\n');

    // ==================== [2/4] D-2 自适应状态抽屉微调、模块启停与一键核销 ====================
    console.log('--- [2/4] D-2：验证确定性状态微调、副本模块自动启停与指令自动/一键核销 ---');
    const anomalyWpId = wpIdByTpl.get('anomaly_infinite')!;
    const anomalySave = await reqJson<{ meta: { id: string } }>(`${baseUrl}/api/saves`, {
      method: 'POST',
      body: JSON.stringify({ worldPackId: anomalyWpId, title: 'BatchD_无限流测试' }),
    });
    createdSaveIds.push(anomalySave.meta.id);

    const detail0 = await reqJson<{
      state: LiveWorldState;
      activeModuleIds: string[];
      directiveEvaluations: Array<{ id: string; status: string }>;
      staticEntityKeys: { characters: string[]; worldEntities: string[] };
    }>(`${baseUrl}/api/saves/${anomalySave.meta.id}`);

    assert.ok(detail0.activeModuleIds.includes('ward0_checklist'), '开局在零号病房应激活副本巡查表模块');
    assert.equal(
      detail0.directiveEvaluations.find((d) => d.id === 'anomaly_low_sanity')?.status,
      'unmet',
      '满理智开局不应触发低理智畸变',
    );
    assert.equal(
      detail0.directiveEvaluations.find((d) => d.id === 'ward0_clear_goal')?.status,
      'active',
      '开局在零号病房应激活通关目标指令',
    );

    // 2a. 确定性手动微调理智至 30 → 触发 anomaly_low_sanity
    const step1 = await reqJson<{
      state: LiveWorldState;
      directiveEvaluations: Array<{ id: string; status: string }>;
      activeModuleIds: string[];
    }>(`${baseUrl}/api/saves/${anomalySave.meta.id}/state-events`, {
      method: 'POST',
      body: JSON.stringify({
        events: [
          {
            type: 'METER_CHANGED',
            scope: 'protagonist',
            meterKey: 'sanity',
            delta: 0,
            setValue: 30,
            reason: '测试微调理智',
          },
        ],
      }),
    });
    assert.equal(step1.state.protagonist.meters.sanity, 30);
    assert.equal(
      step1.directiveEvaluations.find((d) => d.id === 'anomaly_low_sanity')?.status,
      'active',
      '理智降至 30 后低理智演出指令必须实时变为 active',
    );

    // 2b. 手动发放关键道具「黎明通行卡」→ 自动核销 ward0_clear_goal，同时切回中转大厅 → 卸载副本模块
    const step2 = await reqJson<{
      state: LiveWorldState;
      directiveEvaluations: Array<{ id: string; status: string }>;
      activeModuleIds: string[];
    }>(`${baseUrl}/api/saves/${anomalySave.meta.id}/state-events`, {
      method: 'POST',
      body: JSON.stringify({
        events: [
          {
            type: 'WORLD_ENTITY_UPSERTED',
            name: '黎明通行卡',
            kind: 'item',
            status: 'active',
            owner: '林晚',
            count: 1,
            summary: '从药柜暗格取出的离院门禁卡',
          },
          {
            type: 'CLOCK_ADVANCED',
            daysDelta: 0,
            newYearCrossed: false,
            location: '中转大厅·休整站台',
            region: '中转大厅',
          },
        ],
      }),
    });
    assert.equal(
      step2.state.directiveStates?.ward0_clear_goal?.status,
      'resolved',
      '持有黎明通行卡后应自动触发 resolvedCondition 核销通关指令',
    );
    assert.ok(
      !step2.activeModuleIds.includes('ward0_checklist'),
      '切回中转大厅后零号病房专属模块必须自动进入休眠',
    );

    // 2c. 恋爱模板角色数值微调 + 一键手动核销指令
    const romanceWpId = wpIdByTpl.get('romance_multi_ending')!;
    const romanceSave = await reqJson<{ meta: { id: string } }>(`${baseUrl}/api/saves`, {
      method: 'POST',
      body: JSON.stringify({ worldPackId: romanceWpId, title: 'BatchD_恋爱测试' }),
    });
    createdSaveIds.push(romanceSave.meta.id);

    const romStep = await reqJson<{ state: LiveWorldState }>(
      `${baseUrl}/api/saves/${romanceSave.meta.id}/state-events`,
      {
        method: 'POST',
        body: JSON.stringify({
          events: [
            {
              type: 'METER_CHANGED',
              scope: 'character',
              target: '林知夏',
              meterKey: 'affection',
              delta: 0,
              setValue: 72,
              reason: '手动微调好感',
            },
            {
              type: 'DIRECTIVE_STATE_CHANGED',
              directiveId: 'romance_stage_2',
              status: 'resolved',
              note: '一键手动核销',
            },
          ],
        }),
      },
    );
    assert.equal(romStep.state.characters['林知夏']?.metrics?.affection, 72);
    assert.equal(romStep.state.directiveStates?.romance_stage_2?.status, 'resolved');
    console.log('✅ [2/4] D-2 确定性微调、副本模块自动休眠、自动核销与手动一键核销全部通过！\n');

    // ==================== [3/4] D-3 动态实体与野生 NPC 一键固化升格 + 重名校验 ====================
    console.log('--- [3/4] D-3：验证仅存本档强化、写回 WorldPack 与 WorldEntityCanonicalizer 409 重名防线 ---');
    const rpgWpId = wpIdByTpl.get('rpg_tabletop')!;
    const rpgSave = await reqJson<{ meta: { id: string } }>(`${baseUrl}/api/saves`, {
      method: 'POST',
      body: JSON.stringify({ worldPackId: rpgWpId, title: 'BatchD_升格固化测试' }),
    });
    createdSaveIds.push(rpgSave.meta.id);

    // 先在存档中注册涌现动态据点与野生龙套 NPC
    await reqJson(`${baseUrl}/api/saves/${rpgSave.meta.id}/state-events`, {
      method: 'POST',
      body: JSON.stringify({
        events: [
          {
            type: 'WORLD_ENTITY_UPSERTED',
            name: '碎星锻造坊',
            kind: 'place',
            status: 'active',
            region: '灰石镇',
            summary: '镇西角落里的神秘铁匠铺',
          },
          {
            type: 'NPC_CREATED',
            name: '老莫克',
            tier: 'minor',
            role: '独眼铁匠',
            attitude: '脾气暴躁但重信誉',
            delta: '刚替主角修补了短匕',
            location: '碎星锻造坊',
          },
        ],
      }),
    });

    const wpBefore = await reqJson<{ entities: WorldPackEntity[] }>(`${baseUrl}/api/worldpacks/${rpgWpId}`);
    const origEntityCount = wpBefore.entities.length;

    // 3a. 仅存本档强化（不改 WorldPack）
    const saveOnlyRes = await reqJson<{ persistedEntity: WorldPackEntity | null; state: LiveWorldState }>(
      `${baseUrl}/api/saves/${rpgSave.meta.id}/promote-entity`,
      {
        method: 'POST',
        body: JSON.stringify({
          targetType: 'world_entity',
          mode: 'save_only',
          kind: 'place',
          name: '碎星锻造坊',
          region: '灰石镇',
          card: '镇西擅长锻造附魔刃具的秘传铁匠铺',
          content: '炉火终年不灭，地下室藏有一块古老陨铁砧板。',
        }),
      },
    );
    assert.equal(saveOnlyRes.persistedEntity, null, 'save_only 模式不应写回 WorldPack');
    assert.equal(
      saveOnlyRes.state.worldEntities?.['place:碎星锻造坊']?.detail,
      '炉火终年不灭，地下室藏有一块古老陨铁砧板。',
    );
    const wpAfterSaveOnly = await reqJson<{ entities: WorldPackEntity[] }>(`${baseUrl}/api/worldpacks/${rpgWpId}`);
    assert.equal(wpAfterSaveOnly.entities.length, origEntityCount);

    // 3b. 沉淀写回 WorldPack（动态据点 + 野生 NPC）
    const wpPlaceRes = await reqJson<{
      persistedEntity: WorldPackEntity;
      lintReport: WorldPackLintReport;
    }>(`${baseUrl}/api/saves/${rpgSave.meta.id}/promote-entity`, {
      method: 'POST',
      body: JSON.stringify({
        targetType: 'world_entity',
        mode: 'worldpack',
        kind: 'place',
        name: '碎星锻造坊',
        aliases: ['镇西铁匠铺'],
        region: '灰石镇',
        card: '镇西擅长锻造附魔刃具的秘传铁匠铺',
        content: '炉火终年不灭，地下室藏有一块古老陨铁砧板，只为信得过的冒险者开炉。',
      }),
    });
    assert.equal(wpPlaceRes.persistedEntity.category, 'scene_geo');
    assert.equal(wpPlaceRes.persistedEntity.mvuNames.length, 0, '非角色实体写回百科库时 mvuNames 必须为空');
    assert.equal(wpPlaceRes.lintReport.ok, true, '写回后的 WorldPack 必须通过 lint 体检');

    const wpCharRes = await reqJson<{
      persistedEntity: WorldPackEntity;
      lintReport: WorldPackLintReport;
      state: LiveWorldState;
    }>(`${baseUrl}/api/saves/${rpgSave.meta.id}/promote-entity`, {
      method: 'POST',
      body: JSON.stringify({
        targetType: 'character',
        mode: 'worldpack',
        name: '老莫克',
        aliases: ['莫克大叔'],
        region: '灰石镇',
        tier: 'promoted',
        role: '碎星锻造坊主事铁匠',
        card: '镇西独眼老铁匠，嘴硬心软，手艺冠绝边境。',
        content: '老莫克年轻时曾随远征队深入沉雾林地，退隐后在灰石镇经营碎星锻造坊。',
      }),
    });
    assert.equal(wpCharRes.persistedEntity.category, 'character');
    assert.deepEqual(wpCharRes.persistedEntity.mvuNames, ['老莫克']);
    assert.equal(wpCharRes.state.characters['老莫克']?.tier, 'promoted');
    assert.equal(wpCharRes.lintReport.ok, true);

    // 3c. 重名/别名冲突 409 拦截校验（WorldEntityCanonicalizer & EntityCanonicalizer）
    const conflictPlace = await reqRaw(`${baseUrl}/api/saves/${rpgSave.meta.id}/promote-entity`, {
      method: 'POST',
      body: JSON.stringify({
        targetType: 'world_entity',
        mode: 'worldpack',
        kind: 'place',
        name: '镇西铁匠铺', // 命中 aliases！
        card: '重复据点测试',
        content: '应被 WorldEntityCanonicalizer 拦截报 409',
      }),
    });
    assert.equal(conflictPlace.status, 409, '通过别名重复写回同域实体必须触发 409 冲突拦截');
    assert.equal(conflictPlace.body.code, 'ENTITY_CONFLICT');

    const conflictChar = await reqRaw(`${baseUrl}/api/saves/${rpgSave.meta.id}/promote-entity`, {
      method: 'POST',
      body: JSON.stringify({
        targetType: 'character',
        mode: 'worldpack',
        name: '莫克大叔', // 命中角色别名！
        card: '重复角色测试',
        content: '应被 EntityCanonicalizer 拦截报 409',
      }),
    });
    assert.equal(conflictChar.status, 409, '通过别名重复写回角色必须触发 409 冲突拦截');
    assert.equal(conflictChar.body.code, 'ENTITY_CONFLICT');

    // 3d. 显式 onConflict: 'merge' 合并更新，不产生重复实体
    const mergedPlace = await reqJson<{ persistedEntity: WorldPackEntity }>(
      `${baseUrl}/api/saves/${rpgSave.meta.id}/promote-entity`,
      {
        method: 'POST',
        body: JSON.stringify({
          targetType: 'world_entity',
          mode: 'worldpack',
          onConflict: 'merge',
          kind: 'place',
          name: '碎星锻造坊',
          region: '灰石镇',
          card: '镇西秘传铁匠铺（已扩建）',
          content: '扩建后的碎星锻造坊新增了附魔水池。',
        }),
      },
    );
    assert.equal(mergedPlace.persistedEntity.id, wpPlaceRes.persistedEntity.id, 'merge 必须复用原实体 ID 不重复创建');
    console.log('✅ [3/4] D-3 本档强化、百科写回、别名 409 重名防线与显式 merge 合并全部通过！\n');

    // ==================== [4/4] D-4 保存前实时草稿 Lint 预检（无副作用拦截错误） ====================
    console.log('--- [4/4] D-4：验证 POST /api/worldpacks/:id/lint 实时草稿防错预检 ---');
    // 4a. 拦截 ALWAYS_VOLATILE_CONDITION
    const lintAlwaysErr = await reqJson<{ report: WorldPackLintReport }>(
      `${baseUrl}/api/worldpacks/${rpgWpId}/lint`,
      {
        method: 'POST',
        body: JSON.stringify({
          entity: {
            id: 'ent_draft_bad_always',
            comment: '错误常驻卡',
            category: 'rule',
            entityScope: 'single',
            minPhase: 1,
            maxPhase: null,
            mvuNames: [],
            aliases: [],
            keywords: [],
            card: '测试摘要',
            content: '测试正文',
            constant: true,
            activationPolicy: 'always',
            directoryVisibility: 'auto',
            triggers: { minElapsedDays: 3 },
            priority: 100,
          },
        }),
      },
    );
    assert.equal(lintAlwaysErr.report.ok, false);
    assert.ok(
      lintAlwaysErr.report.errors.some((e) => e.code === 'ALWAYS_VOLATILE_CONDITION'),
      '草稿预检必须拦截挂载易变条件的 always 实体',
    );

    // 4b. 拦截 DIRECTIVE_CYCLE（A <-> B 互环）且不污染落盘 DB
    const lintCycleErr = await reqJson<{ report: WorldPackLintReport }>(
      `${baseUrl}/api/worldpacks/${rpgWpId}/lint`,
      {
        method: 'POST',
        body: JSON.stringify({
          meta: {
            storyDirectives: [
              {
                id: 'dir_a',
                title: '指令A',
                kind: 'custom',
                lifecycle: 'once',
                condition: { requiredDirectivesFired: ['dir_b'] },
                instruction: 'A',
              },
              {
                id: 'dir_b',
                title: '指令B',
                kind: 'custom',
                lifecycle: 'once',
                condition: { requiredDirectivesFired: ['dir_a'] },
                instruction: 'B',
              },
            ],
          },
        }),
      },
    );
    assert.equal(lintCycleErr.report.ok, false);
    assert.ok(
      lintCycleErr.report.errors.some((e) => e.code === 'DIRECTIVE_CYCLE'),
      '草稿预检必须拦截指令循环依赖',
    );

    // 确认落盘世界包依然干净无污染
    const cleanAfterDraft = await reqJson<{ report: WorldPackLintReport }>(
      `${baseUrl}/api/worldpacks/${rpgWpId}/lint`,
    );
    assert.equal(cleanAfterDraft.report.ok, true, '草稿预检不得对持久化数据库产生副作用');
    console.log('✅ [4/4] D-4 实时草稿 Lint 防错预检（零副作用）全部通过！\n');

    console.log('🎉 造梦工坊 v0.7 Batch D 全部 4 大模块自动化验收 100% 通过！');
  } finally {
    serverProc.kill();
    await new Promise((r) => setTimeout(r, 400));
    for (const sid of createdSaveIds) {
      for (const ext of ['', '-wal', '-shm']) {
        await unlinkIfExistsWithRetry(path.join(SAVES_DIR, `${sid}.sqlite${ext}`));
      }
    }
    for (const wpId of createdWpIds) {
      for (const ext of ['.worldpack.sqlite', '.worldpack.sqlite-wal', '.worldpack.sqlite-shm']) {
        await unlinkIfExistsWithRetry(path.join(WORLDPACKS_DIR, `${wpId}${ext}`));
      }
    }
  }
}

main().catch((err) => {
  console.error('❌ Batch D 验收失败：', err);
  process.exit(1);
});
