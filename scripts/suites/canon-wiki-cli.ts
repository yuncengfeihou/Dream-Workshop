/**
 * 造梦工坊（DreamForge）原著 Wiki 通用离线 CLI
 *
 * 用法：
 *   pnpm run canon:wiki -- validate --dir <wikiDir> [--stage1 <chId>] [--json]
 *   pnpm run canon:wiki -- slice --dir <wikiDir> --view <reader|objective|epistemic> [--chapter <chId>] [--anchor <anchorId>] [--character <entId>] [--json]
 *   pnpm run canon:wiki -- render --dir <wikiDir> [--out <outDir>]
 *   pnpm run canon:wiki -- trace-impact --dir <wikiDir> [--facts F-1,F-2] [--unresolved U-1] [--json]
 */

import path from 'node:path'
import {
  queryHistoricalSlice,
  renderMarkdownWiki,
  scanTraceImpact,
  validateCanonWiki,
} from './canon-wiki-lib.js'

function printHelp(): void {
  console.log(
    [
      'DreamForge 原著 Wiki 通用离线工具链（canon:wiki）',
      '',
      '子命令：',
      '  validate     --dir <wikiDir> [--stage1 <chapterId>] [--json]',
      '  slice        --dir <wikiDir> --view <reader|objective|epistemic> [--chapter <id>] [--anchor <id>] [--character <entId>] [--json]',
      '  render       --dir <wikiDir> [--out <outDir>]',
      '  trace-impact --dir <wikiDir> [--facts F-1,F-2] [--unresolved U-1] [--json]',
    ].join('\n'),
  )
}

function parseFlags(args: string[]): { flags: Record<string, string | boolean>; positionals: string[] } {
  const flags: Record<string, string | boolean> = {}
  const positionals: string[] = []
  for (let i = 0; i < args.length; i++) {
    const token = args[i]
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const next = args[i + 1]
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true
      } else {
        flags[key] = next
        i++
      }
    } else {
      positionals.push(token)
    }
  }
  return { flags, positionals }
}

function requireStringFlag(flags: Record<string, string | boolean>, name: string): string {
  const val = flags[name]
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new Error(`缺少必填参数 --${name}`)
  }
  return val
}

function main(): void {
  const rawArgs = process.argv.slice(2)
  if (rawArgs.length === 0 || rawArgs.includes('--help') || rawArgs.includes('-h')) {
    printHelp()
    process.exit(0)
  }

  const [command, ...rest] = rawArgs
  const { flags } = parseFlags(rest)
  const asJson = flags.json === true

  if (command === 'validate') {
    const dir = path.resolve(requireStringFlag(flags, 'dir'))
    const stage1OnlyChapter = typeof flags.stage1 === 'string' ? flags.stage1 : undefined
    const report = validateCanonWiki(dir, { stage1OnlyChapter })
    if (asJson) {
      console.log(JSON.stringify(report, null, 2))
    } else {
      console.log(`[canon:wiki validate] dir=${dir}`)
      console.log(`  状态: ${report.ok ? 'PASS' : 'FAIL'} | errors=${report.errors.length} warnings=${report.warnings.length}`)
      console.log(
        `  统计: chapters=${report.stats.chapters} entities=${report.stats.canonicalEntities} facts=${report.stats.canonicalFacts} changes=${report.stats.canonicalStateChanges} unresolved=${report.stats.canonicalUnresolved}`,
      )
      for (const e of report.errors) {
        console.log(`  [ERROR ${e.code}] ${e.file}${e.line ? `:${e.line}` : ''}${e.recordId ? ` (${e.recordId})` : ''} - ${e.message}`)
      }
      for (const w of report.warnings) {
        console.log(`  [WARN  ${w.code}] ${w.file}${w.line ? `:${w.line}` : ''}${w.recordId ? ` (${w.recordId})` : ''} - ${w.message}`)
      }
    }
    process.exit(report.ok ? 0 : 1)
  }

  if (command === 'slice') {
    const dir = path.resolve(requireStringFlag(flags, 'dir'))
    const view = requireStringFlag(flags, 'view')
    let result: unknown
    if (view === 'reader') {
      const chapterId = requireStringFlag(flags, 'chapter')
      result = queryHistoricalSlice(dir, { view: 'reader', chapterId })
    } else if (view === 'objective') {
      const anchorId = requireStringFlag(flags, 'anchor')
      result = queryHistoricalSlice(dir, { view: 'objective', anchorId })
    } else if (view === 'epistemic') {
      const anchorId = requireStringFlag(flags, 'anchor')
      const characterId = requireStringFlag(flags, 'character')
      result = queryHistoricalSlice(dir, { view: 'epistemic', anchorId, characterId })
    } else {
      throw new Error(`不支持的 --view 值: ${view}（可选 reader / objective / epistemic）`)
    }
    console.log(JSON.stringify(result, null, 2))
    process.exit(0)
  }

  if (command === 'render') {
    const dir = path.resolve(requireStringFlag(flags, 'dir'))
    const outDir = typeof flags.out === 'string' ? path.resolve(flags.out) : undefined
    const res = renderMarkdownWiki(dir, outDir)
    console.log(JSON.stringify(res, null, 2))
    process.exit(0)
  }

  if (command === 'trace-impact') {
    const dir = path.resolve(requireStringFlag(flags, 'dir'))
    const factIds =
      typeof flags.facts === 'string'
        ? flags.facts
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : []
    const unresolvedIds =
      typeof flags.unresolved === 'string'
        ? flags.unresolved
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : []
    const res = scanTraceImpact(dir, { factIds, unresolvedIds })
    console.log(JSON.stringify(res, null, 2))
    process.exit(0)
  }

  console.error(`未知子命令: ${command}`)
  printHelp()
  process.exit(1)
}

try {
  main()
} catch (err) {
  console.error(`[canon:wiki ERROR] ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
