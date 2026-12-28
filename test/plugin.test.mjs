import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { apply, inject, name } from '../index.js'

const originalDshHome = process.env.DSH_HOME

/**
 * Build a DSH 0.4-style workspace registry. Workspace records deliberately do
 * not carry the removed `path` field; directories live on environments.
 */
function createRegistry(workspaces, sessionWorkspaces) {
  const byId = new Map(workspaces.map(workspace => [workspace.id, workspace]))
  const environments = new Map(workspaces.map(workspace => [workspace.environmentId, {
    id: workspace.environmentId,
    resources: [{ kind: 'dir', path: workspace.directory }],
  }]))
  return {
    list: () => workspaces,
    environments: {
      mainDirectory: (id) => {
        const environment = environments.get(id)
        if (environment === undefined) throw new Error(`unknown environment: ${id}`)
        return environment.resources[0].path
      },
      get: id => environments.get(id),
    },
    resolveBySession: sessionId => {
      const workspaceId = sessionWorkspaces.get(sessionId)
      return workspaceId === undefined ? undefined : byId.get(workspaceId)
    },
  }
}

/**
 * Create a plugin harness with the small subset of Cordis used by the plugin.
 * @param options - workspace directories and session routing.
 * @returns harness helpers.
 */
function createHarness({
  root,
  home,
  workspaces,
  sessionDirectories,
  withConnection = true,
  withWorkspaceServices = true,
}) {
  const ruleHome = home
  const sessionDirs = new Map(Object.entries(sessionDirectories))
  const sessionWorkspaces = new Map()
  const workspaceRecords = workspaces.map((workspace, index) => {
    sessionWorkspaces.set(workspace.sessionId, workspace.id)
    return {
      id: workspace.id,
      title: workspace.title,
      defaultEnvironmentId: `env-${workspace.id}`,
      updatedAt: workspace.updatedAt ?? `2026-12-0${index + 1}T00:00:00.000Z`,
      sessionIds: [workspace.sessionId],
      environmentId: `env-${workspace.id}`,
      directory: path.resolve(workspace.directory),
    }
  })
  const registry = createRegistry(workspaceRecords, sessionWorkspaces)
  const defaultDirectory = path.join(root, 'default-workspace')
  fs.mkdirSync(defaultDirectory, { recursive: true })

  const tools = new Map()
  const sections = []
  const routes = new Map()
  const cleanups = []
  const logger = {
    infos: [],
    warns: [],
    info(message) { this.infos.push(String(message)) },
    warn(message) { this.warns.push(String(message)) },
  }

  const services = {}
  if (withWorkspaceServices) {
    services.workspaceRegistry = registry
    services.workingDirectory = {
      defaultDirectory,
      get: session => sessionDirs.get(session.id) ?? defaultDirectory,
    }
  }

  const pendingInjections = []
  const connect = () => {
    services.connection = {
      fetch: {
        register(route) {
          routes.set(route.path, route)
          return async () => { routes.delete(route.path) }
        },
      },
    }
    for (const run of pendingInjections) run()
  }
  if (withConnection) connect()

  const ctx = {
    logger: () => logger,
    get: key => services[key],
    tools: {
      register(tool) {
        tools.set(tool.name, tool)
        return () => { tools.delete(tool.name) }
      },
    },
    systemPrompt: {
      section(section) {
        sections.push(section)
        return () => {
          const index = sections.indexOf(section)
          if (index >= 0) sections.splice(index, 1)
        }
      },
    },
    effect(factory, label) {
      const cleanup = factory()
      cleanups.push({ label, cleanup })
      return () => { if (typeof cleanup === 'function') cleanup() }
    },
    inject(dependencies, callback) {
      let done = false
      const run = () => {
        if (done || dependencies.some(dependency => services[dependency] === undefined)) return
        done = true
        const scope = Object.create(ctx)
        for (const dependency of dependencies) scope[dependency] = services[dependency]
        callback(scope)
      }
      pendingInjections.push(run)
      run()
      return () => { done = true }
    },
  }

  apply(ctx)

  return {
    root,
    home: ruleHome,
    tools,
    sections,
    routes,
    logger,
    registry,
    sessionWorkspaces,
    connect,
    pendingInjections,
    dispose() {
      for (const entry of cleanups.splice(0).reverse()) {
        if (typeof entry.cleanup === 'function') entry.cleanup()
      }
    },
  }
}

/**
 * Create isolated user/workspace directories and a harness.
 * @param t - test context for cleanup registration.
 * @returns harness and paths.
 */
function setup(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rules-'))
  const home = path.join(root, 'home')
  const wsA = path.join(root, 'workspace-a')
  const wsB = path.join(root, 'workspace-b')
  fs.mkdirSync(path.join(home, 'rules'), { recursive: true })
  fs.mkdirSync(path.join(wsA, '.dsh', 'rules'), { recursive: true })
  fs.mkdirSync(path.join(wsB, '.dsh', 'rules'), { recursive: true })
  process.env.DSH_HOME = home

  const workspaces = options.workspaces ?? [
    {
      id: 'w-a',
      title: 'Workspace A',
      directory: wsA,
      sessionId: 'session-a',
      updatedAt: '2026-12-03T00:00:00.000Z',
    },
    {
      id: 'w-b',
      title: 'Workspace B',
      directory: wsB,
      sessionId: 'session-b',
      updatedAt: '2026-12-02T00:00:00.000Z',
    },
  ]
  const sessionDirectories = options.sessionDirectories ?? {
    'session-a': path.join(wsA, 'packages', 'app'),
    'session-b': wsB,
  }
  const harness = createHarness({
    root,
    home,
    workspaces,
    sessionDirectories,
    withConnection: options.withConnection ?? true,
    withWorkspaceServices: options.withWorkspaceServices ?? true,
  })

  t.after(() => {
    harness.dispose()
    if (originalDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = originalDshHome
    fs.rmSync(root, { recursive: true, force: true })
  })

  return { root, home, wsA, wsB, harness }
}

function writeRule(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, 'utf8')
}

test('exports the DSH 0.4 Host plugin surface', () => {
  assert.equal(name, 'dsh-rules')
  assert.deepEqual(inject, ['tools', 'systemPrompt'])
})

test('resolves workspace rules through the DSH 0.4 workspace environment', async (t) => {
  const { home, wsA, wsB, harness } = setup(t)
  writeRule(
    path.join(home, 'rules', 'global.md'),
    '---\ntitle: Global rule\norder: 20\n---\n\nAlways answer in Chinese.\n',
  )
  writeRule(
    path.join(wsA, '.dsh', 'rules', 'workspace-a.md'),
    '---\ntitle: Workspace A rule\norder: 10\n---\n\nUse the A conventions.\n',
  )
  writeRule(
    path.join(wsB, '.dsh', 'rules', 'workspace-b.md'),
    '---\ntitle: Workspace B rule\n---\n\nUse the B conventions.\n',
  )
  writeRule(
    path.join(home, 'rules', 'disabled.md'),
    '---\ntitle: Disabled rule\nenabled: false\n---\n\nThis must stay out of the prompt.\n',
  )

  assert.equal('path' in harness.registry.list()[0], false, 'V0.4 workspaces have no path field')

  const list = harness.tools.get('rule_list')
  assert.ok(list, 'rule_list is registered')
  const resultA = await list.execute(
    { scope: 'all' },
    { agent: { session: { id: 'session-a' } } },
  )
  assert.match(resultA.text, /Global rule/)
  assert.match(resultA.text, /Workspace A rule/)
  assert.doesNotMatch(resultA.text, /Workspace B rule/)
  assert.match(resultA.text, /\[off\] Disabled rule/)

  const resultB = await harness.tools.get('rule_list').execute(
    { scope: 'workspace' },
    { agent: { session: { id: 'session-b' } } },
  )
  assert.match(resultB.text, /Workspace B rule/)
  assert.doesNotMatch(resultB.text, /Workspace A rule|Global rule/)

  const section = harness.sections.find(entry => entry.name === 'rules:user-and-workspace')
  assert.ok(section, 'the global systemPrompt section is registered')
  assert.equal(section.order, 450)
  assert.equal(section.interpolate, false)

  const prompt = section.text({
    agent: { session: { id: 'session-a' } },
    session: { id: 'session-a' },
  })
  assert.match(prompt, /Global rule/)
  assert.match(prompt, /Workspace A rule/)
  assert.match(prompt, /workspace-a/)
  assert.doesNotMatch(prompt, /Workspace B rule/)
  assert.doesNotMatch(prompt, /Disabled rule/)

  // A session with no recorded workspace membership still falls back to the
  // directory of the session and resolves its nearest registered workspace.
  harness.sessionWorkspaces.clear()
  const located = section.text({ session: { id: 'session-a' } })
  assert.match(located, /Workspace A rule/)
  assert.doesNotMatch(located, /Workspace B rule/)
})

test('writes and deletes workspace rules in the main directory of the environment', async (t) => {
  const { wsA, harness } = setup(t)
  const session = { id: 'session-a' }
  const exec = { agent: { session } }

  const save = harness.tools.get('rule_save')
  const created = await save.execute(
    { scope: 'workspace', title: 'Saved rule', content: 'Do the thing.' },
    exec,
  )
  assert.match(created.text, /Created workspace rule "Saved rule"/)
  const file = path.join(wsA, '.dsh', 'rules', 'saved-rule.md')
  assert.equal(fs.existsSync(file), true)
  assert.match(fs.readFileSync(file, 'utf8'), /title: Saved rule/)

  const updated = await save.execute(
    { scope: 'workspace', id: 'saved-rule', title: 'Saved rule v2', content: 'Do the new thing.' },
    exec,
  )
  assert.match(updated.text, /Updated workspace rule "Saved rule v2"/)
  assert.match(fs.readFileSync(file, 'utf8'), /Do the new thing\./)

  const removed = await harness.tools.get('rule_delete').execute(
    { scope: 'workspace', id: 'saved-rule' },
    exec,
  )
  assert.match(removed.text, /Deleted workspace rule "saved-rule"/)
  assert.equal(fs.existsSync(file), false)
})

test('settings endpoint lists environment workspaces and mutates rules', async (t) => {
  const { home, wsA, wsB, harness } = setup(t)
  writeRule(path.join(home, 'rules', 'global.md'), '---\ntitle: Global rule\n---\n\nGlobal.\n')
  const route = harness.routes.get('/api/dsh-rules')
  assert.ok(route, 'the settings route is registered')
  assert.deepEqual(route.methods, ['POST'])
  assert.equal(route.requestBody, 'buffered')

  const call = async (payload) => {
    const request = new Request('http://127.0.0.1/api/dsh-rules', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
    })
    const response = await route.fetch(request)
    return { status: response.status, body: await response.json() }
  }

  const listed = await call({ op: 'list', workspace: wsA })
  assert.equal(listed.status, 200)
  assert.equal(listed.body.ok, true)
  assert.equal(listed.body.value.workspacePath, path.resolve(wsA))
  assert.deepEqual(
    listed.body.value.workspaces.map(workspace => workspace.path),
    [path.resolve(wsA), path.resolve(wsB)],
  )
  assert.equal(listed.body.value.userDirectory, path.join(home, 'rules'))
  assert.equal(listed.body.value.workspaceDirectory, path.join(wsA, '.dsh', 'rules'))
  assert.equal(listed.body.value.user.length, 1)

  const saved = await call({
    op: 'save',
    scope: 'workspace',
    workspace: wsA,
    title: 'Endpoint rule',
    content: 'Use the endpoint.',
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.value.rule.id, 'endpoint-rule')
  assert.equal(fs.existsSync(path.join(wsA, '.dsh', 'rules', 'endpoint-rule.md')), true)

  const disabled = await call({
    op: 'set-enabled',
    scope: 'workspace',
    workspace: wsA,
    id: 'endpoint-rule',
    enabled: false,
  })
  assert.equal(disabled.status, 200)
  assert.equal(disabled.body.value.rule.enabled, false)

  const badOperation = await call({ op: 'missing' })
  assert.equal(badOperation.status, 400)
  assert.equal(badOperation.body.ok, false)

  const badJson = await call('{')
  assert.equal(badJson.status, 400)
  assert.equal(badJson.body.error, 'request body must be JSON')

  const removed = await call({ op: 'delete', scope: 'workspace', workspace: wsA, id: 'endpoint-rule' })
  assert.equal(removed.status, 200)
  assert.equal(fs.existsSync(path.join(wsA, '.dsh', 'rules', 'endpoint-rule.md')), false)
})

test('registers the settings route when the optional connection activates later', (t) => {
  const { harness } = setup(t, { withConnection: false })
  assert.equal(harness.routes.size, 0)
  assert.equal(harness.pendingInjections.length, 1)
  assert.equal(harness.logger.warns.length, 0)
  assert.ok(harness.tools.has('rule_list'))
  assert.equal(harness.sections.length, 1)

  harness.connect()
  assert.equal(harness.routes.has('/api/dsh-rules'), true)

  harness.dispose()
  assert.equal(harness.tools.size, 0)
  assert.equal(harness.sections.length, 0)
  assert.equal(harness.routes.size, 0)
})

test('degrades gracefully without optional workspace services', async (t) => {
  const { harness } = setup(t, { withWorkspaceServices: false })
  assert.equal(harness.logger.warns.length, 0)
  const section = harness.sections.find(entry => entry.name === 'rules:user-and-workspace')
  assert.equal(typeof section.text({}), 'string')
  const listed = await harness.tools.get('rule_list').execute({}, {})
  assert.match(listed.text, /User rules/)
})
