/**
 * Rules plugin — Host half.
 *
 * User rules live in `$DSH_HOME/rules/*.md` and apply to every workspace.
 * Workspace rules live in `<workspace>/.dsh/rules/*.md` and apply only there.
 * Enabled rules are projected into each agent's system prompt and can be
 * managed by the agent (`rule_list` / `rule_save` / `rule_delete`) or from the
 * Web GUI settings page, which calls this half through `POST /api/dsh-rules`.
 *
 * @module @local/dsh-rules
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'dsh-rules'
export const inject = ['tools', 'systemPrompt']

/** Stable prompt-section name owned by this plugin. */
const SECTION_NAME = 'rules:user-and-workspace'
/** Prompt order: after the deployment persona (0), before the first-party policies (500). */
const SECTION_ORDER = 450
/** Owner-only JSON endpoint used by the settings page. */
const ROUTE_PATH = '/api/dsh-rules'
/** One rule file is ignored above this size. */
const MAX_RULE_FILE_BYTES = 64 * 1024
/** Cap on the rendered rules section of the system prompt. */
const MAX_PROMPT_CHARS = 12_000
/** Rule scopes. */
const SCOPES = ['user', 'workspace']
/** Extensions a rule file may use. */
const RULE_EXTENSIONS = ['.md', '.markdown']
/** Ids accepted for a rule file name. */
const RULE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/

/**
 * Resolve the DeepSeek Harness home directory.
 * @returns the absolute home path.
 */
function dshHome() {
  const configured = process.env.DSH_HOME
  if (typeof configured === 'string' && configured.trim() !== '') return path.resolve(configured.trim())
  return path.join(os.homedir(), '.dsh')
}

/**
 * Whether a value is a plain object.
 * @param value - candidate value.
 * @returns whether it is a non-array object.
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Read the main directory of one workspace. DSH 0.4 stores directories on the
 * workspace's default environment; older releases stored them as `path`.
 * @param registry - workspace registry.
 * @param workspace - workspace record.
 * @returns the absolute workspace directory, or undefined when unavailable.
 */
function workspaceDirectoryOf(registry, workspace) {
  try {
    const directory = registry?.environments?.mainDirectory?.(workspace.defaultEnvironmentId)
    if (typeof directory === 'string' && directory !== '') return path.resolve(directory)
  } catch {}
  const legacy = workspace?.path
  if (typeof legacy === 'string' && legacy !== '') return path.resolve(legacy)
  return undefined
}

/**
 * Parse the small YAML subset accepted in a rule's front matter: scalar
 * `key: value` lines, quoted strings, booleans and numbers.
 * @param block - front-matter text without its fences.
 * @returns parsed key/value pairs.
 */
function parseFrontMatter(block) {
  const meta = {}
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const separator = line.indexOf(':')
    if (separator <= 0) continue
    const key = line.slice(0, separator).trim()
    let value = line.slice(separator + 1).trim()
    if (value.length >= 2
      && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith('\'') && value.endsWith('\'')))) {
      value = value.slice(1, -1).replace(/\\(["\\])/g, '$1')
    }
    if (value === 'true') meta[key] = true
    else if (value === 'false') meta[key] = false
    else if (/^-?\d+(?:\.\d+)?$/.test(value)) meta[key] = Number(value)
    else meta[key] = value
  }
  return meta
}

/**
 * Render one scalar for a front-matter line, quoting when needed.
 * @param value - scalar value.
 * @returns a YAML-safe representation.
 */
function formatScalar(value) {
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  const text = String(value ?? '')
  return /^[A-Za-z0-9\u4e00-\u9fff][^:#\n]*$/.test(text) && !/\s$/.test(text)
    ? text
    : `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/**
 * Derive a readable title from a rule body.
 * @param body - rule markdown.
 * @returns the first heading text, or undefined.
 */
function headingOf(body) {
  const match = /^#{1,6}\s+(.+?)\s*$/m.exec(body)
  return match === null ? undefined : match[1].trim()
}

/**
 * Read and parse one rule file, applying the manifest defaults.
 * @param file - absolute file path.
 * @param scope - owning scope.
 * @param cache - per-plugin stat/content cache.
 * @returns the parsed rule, or undefined when it cannot be read.
 */
function readRuleFile(file, scope, cache) {
  let stat
  try {
    stat = fs.statSync(file)
  } catch {
    cache.delete(file)
    return undefined
  }
  if (!stat.isFile()) return undefined
  if (stat.size > MAX_RULE_FILE_BYTES) return undefined
  const cached = cache.get(file)
  if (cached !== undefined && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.rule

  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    cache.delete(file)
    return undefined
  }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1)

  let meta = {}
  let body = raw
  const fence = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw)
  if (fence !== null) {
    meta = parseFrontMatter(fence[1])
    body = raw.slice(fence[0].length)
  }
  const fallbackTitle = path.basename(file, path.extname(file))
  const title = typeof meta.title === 'string' && meta.title.trim() !== ''
    ? meta.title.trim()
    : headingOf(body) ?? fallbackTitle
  const rule = {
    id: path.basename(file, path.extname(file)),
    scope,
    title,
    content: body.replace(/^\s*\r?\n/, '').trimEnd(),
    enabled: meta.enabled !== false,
    order: typeof meta.order === 'number' && Number.isFinite(meta.order) ? meta.order : undefined,
    path: file,
    updatedAt: stat.mtimeMs,
  }
  cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, rule })
  return rule
}

/**
 * List the rules of one rules directory, ordered by `order` and then title.
 * @param dir - rules directory; a missing directory yields no rules.
 * @param scope - owning scope.
 * @param cache - per-plugin stat/content cache.
 * @returns the parsed rules.
 */
function listRules(dir, scope, cache) {
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  const rules = []
  for (const entry of names) {
    if (entry.startsWith('.')) continue
    const extension = path.extname(entry).toLowerCase()
    if (!RULE_EXTENSIONS.includes(extension)) continue
    const rule = readRuleFile(path.join(dir, entry), scope, cache)
    if (rule !== undefined) rules.push(rule)
  }
  rules.sort((a, b) => {
    const left = a.order ?? 1000
    const right = b.order ?? 1000
    return left === right ? a.title.localeCompare(b.title) : left - right
  })
  return rules
}

/**
 * Serialize one rule to file text with front matter.
 * @param rule - rule fields to persist.
 * @returns the file contents.
 */
function serializeRule(rule) {
  const lines = ['---', `title: ${formatScalar(rule.title)}`]
  if (rule.enabled === false) lines.push('enabled: false')
  if (typeof rule.order === 'number') lines.push(`order: ${rule.order}`)
  lines.push('---', '', rule.content.trim(), '')
  return lines.join('\n')
}

/**
 * Turn a title into a reusable rule id.
 * @param title - rule title.
 * @returns a file-name-safe id.
 */
function slugOf(title) {
  const slug = String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return slug === '' ? `rule-${Date.now().toString(36)}` : slug
}

/**
 * Pick an id that is not yet used in one rules directory.
 * @param dir - rules directory.
 * @param wanted - preferred id.
 * @returns a free id.
 */
function uniqueRuleId(dir, wanted) {
  let candidate = marshalId(wanted)
  let suffix = 2
  while (true) {
    const file = path.join(dir, `${candidate}.md`)
    if (!fs.existsSync(file)) return candidate
    candidate = `${marshalId(wanted)}-${suffix}`
    suffix += 1
  }
}

/**
 * Force an id into the accepted file-name shape.
 * @param id - candidate id.
 * @returns a usable id.
 */
function marshalId(id) {
  const cleaned = String(id ?? '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '')
  return cleaned === '' ? `rule-${Date.now().toString(36)}` : cleaned.slice(0, 80)
}

/**
 * Write one file through a temporary sibling so a reader never sees a partial rule.
 * @param file - destination path.
 * @param text - complete file contents.
 */
function writeFileAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, text, 'utf8')
  try {
    fs.renameSync(temporary, file)
  } catch (error) {
    try {
      fs.unlinkSync(temporary)
    } catch {}
    throw error
  }
}

/**
 * Render the enabled rules of both scopes for one agent's system prompt.
 * @param userRules - user-scope rules.
 * @param workspaceRules - workspace-scope rules.
 * @param workspacePath - workspace the rules belong to.
 * @returns the prompt section text, or an empty string when no rule applies.
 */
function renderPromptText(userRules, workspaceRules, workspacePath) {
  const enabledUser = userRules.filter(rule => rule.enabled)
  const enabledWorkspace = workspaceRules.filter(rule => rule.enabled)
  if (enabledUser.length === 0 && enabledWorkspace.length === 0) return ''

  const blocks = []
  let total = 0
  const push = (text) => {
    if (total >= MAX_PROMPT_CHARS) return false
    const remaining = MAX_PROMPT_CHARS - total
    const chunk = text.length > remaining ? `${text.slice(0, Math.max(0, remaining - 1))}…` : text
    blocks.push(chunk)
    total += chunk.length
    return text.length <= remaining
  }

  blocks.push(
    '## Rules\n\n'
    + 'The user registered the following rules for this session. Apply them to your work. '
    + 'Workspace rules take precedence over user rules when they conflict; no rule here overrides system, '
    + 'developer, or direct user instructions.',
  )
  const renderGroup = (heading, note, rules) => {
    if (rules.length === 0) return
    if (!push(`\n\n### ${heading}\n\n${note}`)) return
    for (const rule of rules) {
      if (!push(`\n\n**${rule.title}**\n\n${rule.content.trim()}`)) break
    }
  }
  renderGroup('User rules', 'These rules apply in every workspace.', enabledUser)
  renderGroup(
    'Workspace rules',
    `These rules apply only to work under \`${workspacePath}\`.`,
    enabledWorkspace,
  )
  if (total >= MAX_PROMPT_CHARS) blocks.push('\n\n(More rules are registered than fit in this prompt.)')
  return blocks.join('')
}

/**
 * Register the rules plugin.
 * @param ctx - the plugin's Host context.
 */
export function apply(ctx) {
  const logger = (() => {
    try {
      return ctx.logger('dsh-rules')
    } catch {
      return console
    }
  })()
  /** Stat/content cache shared by the prompt provider, the tools and the route. */
  const ruleCache = new Map()

  /** @returns every workspace this profile knows about, most recently used first. */
  const listWorkspaces = () => {
    const result = []
    try {
      const registry = ctx.get('workspaceRegistry')
      if (registry !== undefined) {
        for (const workspace of registry.list()) {
          const directory = workspaceDirectoryOf(registry, workspace)
          if (directory === undefined) continue
          result.push({
            id: String(workspace.id),
            title: workspace.title,
            path: directory,
            updatedAt: String(workspace.updatedAt ?? ''),
          })
        }
      }
    } catch (error) {
      logger.warn(`cannot list workspaces: ${error instanceof Error ? error.message : String(error)}`)
    }
    result.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return result
  }

  /** @returns the directory DSH falls back to when no workspace applies. */
  const defaultDirectory = () => {
    try {
      const workingDirectory = ctx.get('workingDirectory')
      if (workingDirectory !== undefined) return workingDirectory.defaultDirectory
    } catch {}
    return process.cwd()
  }

  /** @returns the workspace a caller means when it names none. */
  const defaultWorkspacePath = () => {
    const workspaces = listWorkspaces()
    if (workspaces.length > 0) return path.resolve(workspaces[0].path)
    return resolveWorkspacePath(defaultDirectory())
  }

  /**
   * Resolve the workspace that owns one directory.
   * @param directory - a session working directory or an explicit path.
   * @returns the nearest registered workspace path, or the directory itself.
   */
  const resolveWorkspacePath = (directory) => {
    const target = path.resolve(directory)
    let best
    for (const workspace of listWorkspaces()) {
      const candidate = path.resolve(workspace.path)
      if (target === candidate || target.startsWith(candidate + path.sep)) {
        if (best === undefined || candidate.length > best.length) best = candidate
      }
    }
    return best ?? target
  }

  /** @returns the rules directory of one scope. */
  const rulesDirectory = (scope, workspacePath) => {
    if (scope === 'user') return path.join(dshHome(), 'rules')
    if (workspacePath === undefined || workspacePath === '') throw new Error('a workspace path is required for workspace rules')
    return path.join(workspacePath, '.dsh', 'rules')
  }

  /**
   * Resolve one workspace path for a caller that may or may not name it.
   * @param requested - an explicit workspace path from the UI or a tool.
   * @param fallbackToDefault - whether an unknown path falls back instead of failing.
   * @returns the validated workspace path.
   */
  const requireWorkspace = (requested, fallbackToDefault = false) => {
    if (typeof requested !== 'string' || requested.trim() === '') return defaultWorkspacePath()
    const target = path.resolve(requested.trim())
    const known = listWorkspaces()
    if (known.length === 0) return target
    const match = known.find(workspace => path.resolve(workspace.path) === target)
    if (match !== undefined) return path.resolve(match.path)
    if (fallbackToDefault) return defaultWorkspacePath()
    throw new Error(`unknown workspace directory: ${target}`)
  }

  /** @returns the rules of one scope. */
  const readScope = (scope, workspacePath) => {
    try {
      return listRules(rulesDirectory(scope, workspacePath), scope, ruleCache)
    } catch (error) {
      logger.warn(`cannot read ${scope} rules: ${error instanceof Error ? error.message : String(error)}`)
      return []
    }
  }

  /**
   * Persist one rule.
   * @param input - scope, workspace, optional id, and rule fields.
   * @returns the stored rule.
   */
  const saveRule = (input) => {
    const scope = input.scope
    if (!SCOPES.includes(scope)) throw new Error(`scope must be one of ${SCOPES.join(', ')}`)
    const workspacePath = scope === 'workspace' ? requireWorkspace(input.workspace) : undefined
    const directory = rulesDirectory(scope, workspacePath)

    const title = typeof input.title === 'string' ? input.title.trim() : ''
    if (title === '') throw new Error('title is required')
    const content = typeof input.content === 'string' ? input.content.trim() : ''
    if (content === '') throw new Error('content is required')

    let id
    let previous
    if (typeof input.id === 'string' && input.id !== '') {
      if (!RULE_ID_PATTERN.test(input.id)) throw new Error(`invalid rule id: ${input.id}`)
      if (!fs.existsSync(path.join(directory, `${input.id}.md`))) throw new Error(`rule not found: ${input.id}`)
      id = input.id
      previous = readRuleFile(path.join(directory, `${id}.md`), scope, ruleCache)
    } else {
      id = uniqueRuleId(directory, slugOf(title))
    }

    const rule = {
      title,
      content,
      enabled: input.enabled !== false,
      order: typeof input.order === 'number' && Number.isFinite(input.order)
        ? input.order
        : previous?.order,
    }
    const file = path.join(directory, `${id}.md`)
    writeFileAtomic(file, serializeRule(rule))
    ruleCache.delete(file)
    const stored = readRuleFile(file, scope, ruleCache)
    logger.info(`saved ${scope} rule "${id}"`)
    return stored ?? { ...rule, id, scope, path: file, updatedAt: Date.now() }
  }

  /**
   * Delete one rule file.
   * @param input - scope, workspace, and rule id.
   * @returns the removed rule id.
   */
  const deleteRule = (input) => {
    const scope = input.scope
    if (!SCOPES.includes(scope)) throw new Error(`scope must be one of ${SCOPES.join(', ')}`)
    const workspacePath = scope === 'workspace' ? requireWorkspace(input.workspace) : undefined
    if (typeof input.id !== 'string' || !RULE_ID_PATTERN.test(input.id)) throw new Error('a valid rule id is required')
    const file = path.join(rulesDirectory(scope, workspacePath), `${input.id}.md`)
    try {
      fs.unlinkSync(file)
    } catch (error) {
      throw new Error(`cannot delete rule "${input.id}": ${error instanceof Error ? error.message : String(error)}`)
    }
    ruleCache.delete(file)
    logger.info(`deleted ${scope} rule "${input.id}"`)
    return { id: input.id }
  }

  /**
   * Enable or disable one rule without touching its text.
   * @param input - scope, workspace, rule id, and the requested state.
   * @returns the stored rule.
   */
  const setRuleEnabled = (input) => {
    const scope = input.scope
    if (!SCOPES.includes(scope)) throw new Error(`scope must be one of ${SCOPES.join(', ')}`)
    const workspacePath = scope === 'workspace' ? requireWorkspace(input.workspace) : undefined
    if (typeof input.id !== 'string' || !RULE_ID_PATTERN.test(input.id)) throw new Error('a valid rule id is required')
    const directory = rulesDirectory(scope, workspacePath)
    const existing = readRuleFile(path.join(directory, `${input.id}.md`), scope, ruleCache)
    if (existing === undefined) throw new Error(`rule not found: ${input.id}`)
    return saveRule({
      scope,
      workspace: workspacePath,
      id: input.id,
      title: existing.title,
      content: existing.content,
      enabled: input.enabled !== false,
      order: existing.order,
    })
  }

  /**
   * Describe one scope's rules for a caller.
   * @param scope - requested scope or `all`.
   * @param workspacePath - workspace path for workspace rules.
   * @returns the rules grouped by scope.
   */
  const describeRules = (scope, workspacePath) => {
    const wantUser = scope !== 'workspace'
    const wantWorkspace = scope !== 'user'
    return {
      user: wantUser ? readScope('user', undefined) : [],
      workspace: wantWorkspace ? readScope('workspace', workspacePath) : [],
      workspacePath,
    }
  }

  /**
   * Resolve the workspace path that applies to one live session.
   * @param session - live session, optionally attached to a workspace.
   * @returns the workspace directory for prompt text and tool calls.
   */
  const workspaceForSession = (session) => {
    if (session === undefined) return defaultWorkspacePath()
    try {
      const registry = ctx.get('workspaceRegistry')
      if (registry !== undefined && typeof registry.resolveBySession === 'function') {
        const workspace = registry.resolveBySession(session.id)
        if (workspace !== undefined) {
          const directory = workspaceDirectoryOf(registry, workspace)
          if (directory !== undefined) return directory
        }
      }
    } catch {}
    try {
      const workingDirectory = ctx.get('workingDirectory')
      if (workingDirectory !== undefined) {
        const directory = workingDirectory.get(session)
        if (typeof directory === 'string' && directory !== '') return resolveWorkspacePath(directory)
      }
    } catch {}
    return defaultWorkspacePath()
  }

  /** @returns the workspace path that applies to one live agent. */
  const workspaceForAgent = (agent) => workspaceForSession(agent?.session)

  /**
   * Build the system-prompt text for one session.
   * @param session - the session whose workspace selects workspace rules.
   * @returns the section text.
   */
  const promptTextFor = (session) => {
    const workspacePath = workspaceForSession(session)
    return renderPromptText(
      readScope('user', undefined),
      readScope('workspace', workspacePath),
      workspacePath,
    )
  }

  /**
   * Register one global prompt section whose text resolves the workspace of
   * the session being assembled. DSH 0.4 passes the live session and agent to
   * section callbacks, so each agent sees only the rules that apply to it.
   */
  ctx.effect(() => ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: SECTION_ORDER,
    interpolate: false,
    text: context => promptTextFor(context?.agent?.session ?? context?.session),
  }), 'dsh-rules: prompt section')

  ctx.effect(() => () => {
    ruleCache.clear()
  }, 'dsh-rules: rule cache')

  // ------------------------------------------------------------------------- //
  // Agent tools                                                               //
  // ------------------------------------------------------------------------- //

  /** @returns the agent that issued a tool call, when the call came from one. */
  const callAgent = (exec) => exec?.agent

  /**
   * Format rules for a tool result.
   * @param groups - rules grouped by scope.
   * @returns readable text.
   */
  const formatRules = (groups) => {
    const sections = []
    const append = (heading, rules) => {
      if (rules.length === 0) {
        sections.push(`${heading}: none`)
        return
      }
      sections.push(`${heading} (${rules.length}):`)
      for (const rule of rules) {
        sections.push(`- [${rule.enabled ? 'on' : 'off'}] ${rule.title} (id: ${rule.id}, scope: ${rule.scope})`)
        const preview = rule.content.replace(/\s+/g, ' ').trim()
        sections.push(`  ${preview.length > 240 ? `${preview.slice(0, 240)}…` : preview}`)
      }
    }
    if (groups.user !== undefined) append(`User rules — ${path.join(dshHome(), 'rules')}`, groups.user)
    if (groups.workspace !== undefined) {
      append(`Workspace rules — ${path.join(groups.workspacePath, '.dsh', 'rules')}`, groups.workspace)
    }
    return sections.join('\n')
  }

  /** Text output shape shared by every rule tool. */
  const textOutput = {
    schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
    render: (_args, value) => [{ type: 'text', text: value.text }],
  }

  ctx.effect(() => ctx.tools.register({
    name: 'rule_list',
    description: 'List the DeepSeek Harness rules that apply here: user rules (every workspace) and workspace rules (this workspace only).',
    parameters: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['all', 'user', 'workspace'],
          description: 'Which rules to list. Defaults to all.',
        },
      },
      additionalProperties: false,
    },
    output: textOutput,
    async execute(args, exec) {
      const requested = isRecord(args) && typeof args.scope === 'string' ? args.scope : 'all'
      const scope = ['all', 'user', 'workspace'].includes(requested) ? requested : 'all'
      const workspacePath = workspaceForAgent(callAgent(exec))
      const groups = describeRules(scope, workspacePath)
      return { text: formatRules({ ...groups, user: scope === 'workspace' ? undefined : groups.user }) }
    },
  }), 'dsh-rules: rule_list')

  ctx.effect(() => ctx.tools.register({
    name: 'rule_save',
    description: 'Create or update a DeepSeek Harness rule. Use it when the user says to always follow a behavior, or to change one of their rules.',
    parameters: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['user', 'workspace'],
          description: 'user applies in every workspace; workspace applies only in the current workspace.',
        },
        title: { type: 'string', description: 'Short rule title shown in the settings page.' },
        content: { type: 'string', description: 'The rule text the agent must follow, in markdown.' },
        id: { type: 'string', description: 'Id of an existing rule to update. Omit to create a new rule.' },
        enabled: { type: 'boolean', description: 'Whether the rule applies. Defaults to true.' },
      },
      required: ['scope', 'title', 'content'],
      additionalProperties: false,
    },
    output: textOutput,
    async execute(args, exec) {
      if (!isRecord(args)) throw new Error('invalid arguments')
      const scope = args.scope
      if (!SCOPES.includes(scope)) throw new Error(`scope must be one of ${SCOPES.join(', ')}`)
      const workspacePath = scope === 'workspace' ? workspaceForAgent(callAgent(exec)) : undefined
      const stored = saveRule({
        scope,
        workspace: workspacePath,
        id: typeof args.id === 'string' ? args.id : undefined,
        title: args.title,
        content: args.content,
        enabled: args.enabled,
      })
      return {
        text: `${typeof args.id === 'string' && args.id !== '' ? 'Updated' : 'Created'} ${stored.scope} rule "${stored.title}" (id: ${stored.id}).`
          + `\nFile: ${stored.path}`,
      }
    },
  }), 'dsh-rules: rule_save')

  ctx.effect(() => ctx.tools.register({
    name: 'rule_delete',
    description: 'Delete one DeepSeek Harness rule by id. Ask the user before removing a rule they did not explicitly name.',
    parameters: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['user', 'workspace'], description: 'Scope that owns the rule.' },
        id: { type: 'string', description: 'Rule id from rule_list.' },
      },
      required: ['scope', 'id'],
      additionalProperties: false,
    },
    output: textOutput,
    async execute(args, exec) {
      if (!isRecord(args)) throw new Error('invalid arguments')
      const scope = args.scope
      if (!SCOPES.includes(scope)) throw new Error(`scope must be one of ${SCOPES.join(', ')}`)
      if (typeof args.id !== 'string') throw new Error('id is required')
      const workspacePath = scope === 'workspace' ? workspaceForAgent(callAgent(exec)) : undefined
      deleteRule({ scope, workspace: workspacePath, id: args.id })
      return { text: `Deleted ${scope} rule "${args.id}".` }
    },
  }), 'dsh-rules: rule_delete')

  // ------------------------------------------------------------------------- //
  // Web GUI endpoint                                                          //
  // ------------------------------------------------------------------------- //

  /**
   * Answer one settings-page request.
   * @param operation - requested operation.
   * @param payload - request body fields.
   * @returns the operation result.
   */
  const runOperation = (operation, payload) => {
    switch (operation) {
      case 'list': {
        const workspacePath = requireWorkspace(payload.workspace, true)
        return {
          workspaces: listWorkspaces(),
          defaultDirectory: defaultDirectory(),
          workspacePath,
          userDirectory: rulesDirectory('user', undefined),
          workspaceDirectory: rulesDirectory('workspace', workspacePath),
          user: readScope('user', undefined),
          workspace: readScope('workspace', workspacePath),
        }
      }
      case 'save': {
        const scope = payload.scope
        const work = scope === 'workspace' ? requireWorkspace(payload.workspace) : undefined
        return { rule: saveRule({ ...payload, workspace: work }) }
      }
      case 'delete': {
        const scope = payload.scope
        const work = scope === 'workspace' ? requireWorkspace(payload.workspace) : undefined
        return deleteRule({ ...payload, workspace: work })
      }
      case 'set-enabled': {
        const scope = payload.scope
        const work = scope === 'workspace' ? requireWorkspace(payload.workspace) : undefined
        return { rule: setRuleEnabled({ ...payload, workspace: work }) }
      }
      default:
        throw new Error(`unknown operation: ${String(operation)}`)
    }
  }

  ctx.inject(['connection'], (connectionCtx) => {
    try {
      connectionCtx.effect(() => connectionCtx.connection.fetch.register({
        path: ROUTE_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        async fetch(request) {
          let payload
          try {
            payload = await request.json()
          } catch {
            return Response.json({ ok: false, error: 'request body must be JSON' }, { status: 400 })
          }
          const operation = isRecord(payload) ? payload.op : undefined
          try {
            const value = runOperation(operation, isRecord(payload) ? payload : {})
            return Response.json({ ok: true, value })
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            logger.warn(`${String(operation)} failed: ${message}`)
            return Response.json({ ok: false, error: message }, { status: 400 })
          }
        },
      }), 'dsh-rules: settings endpoint')
    } catch (error) {
      logger.warn(`cannot register the settings endpoint: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}
