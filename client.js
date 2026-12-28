/**
 * Rules plugin — browser half.
 *
 * Registers the "Rules" settings page. Every read and write goes through the
 * package's Host half (`POST /api/dsh-rules`), which owns the rule files and
 * the same operations the agent tools use.
 *
 * @module @local/dsh-rules
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-rules',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Locale namespace owned by this plugin. */
    const NS = 'dsh-rules'
    /** Settings section id inside the settings panel. */
    const SECTION_ID = 'rules'
    /** Host endpoint that serves this package's rules operations. */
    const ENDPOINT = '/api/dsh-rules'
    /** Local-storage key remembering the last workspace the page edited. */
    const REMEMBERED_WORKSPACE = 'dsh-rules:workspace'

    const DICTIONARIES = {
      en: {
        nav: 'Rules',
        title: 'Rules',
        intro: 'User rules apply in every workspace. Workspace rules apply only in the selected workspace. Enabled rules are added to the agent system prompt before every model step.',
        workspace: 'Workspace',
        refresh: 'Refresh',
        addRule: 'New rule',
        userRules: 'User rules',
        workspaceRules: 'Workspace rules',
        userHint: 'Stored in ~/.dsh/rules — apply to every workspace.',
        workspaceHint: 'Stored in .dsh/rules — apply only in this workspace.',
        empty: 'No rules yet.',
        on: 'On',
        off: 'Off',
        enable: 'Enable',
        disable: 'Disable',
        edit: 'Edit',
        remove: 'Delete',
        save: 'Save',
        cancel: 'Cancel',
        titleField: 'Title',
        titlePlaceholder: 'e.g. Write commit messages in Chinese',
        contentField: 'Rule',
        contentPlaceholder: 'Describe the behavior the agent must follow.',
        scope: 'Applies to',
        scopeUser: 'Every workspace',
        scopeWorkspace: 'This workspace',
        enabledField: 'Enabled',
        createHeading: 'New rule',
        editHeading: 'Edit rule',
        loadFailed: 'Could not load rules.',
        requestFailed: 'The rules endpoint did not answer.',
        saveFailed: 'Could not save the rule.',
        deleteFailed: 'Could not delete the rule.',
        confirmDelete: 'Delete this rule?',
        saving: 'Saving…',
        noWorkspace: 'No workspace is available.',
        created: 'Rule saved.',
        removed: 'Rule deleted.',
      },
      zh: {
        nav: '规则',
        title: '规则',
        intro: '用户规则对所有工作区生效；工作区规则只对所选工作区生效。已启用的规则会在每次模型请求前写入 Agent 的系统提示词。',
        workspace: '工作区',
        refresh: '刷新',
        addRule: '新建规则',
        userRules: '用户规则',
        workspaceRules: '工作区规则',
        userHint: '存放在 ~/.dsh/rules —— 对所有工作区生效。',
        workspaceHint: '存放在 .dsh/rules —— 只对当前工作区生效。',
        empty: '还没有规则。',
        on: '已启用',
        off: '已停用',
        enable: '启用',
        disable: '停用',
        edit: '编辑',
        remove: '删除',
        save: '保存',
        cancel: '取消',
        titleField: '标题',
        titlePlaceholder: '例如：git 提交信息使用中文',
        contentField: '规则内容',
        contentPlaceholder: '描述 Agent 必须遵守的行为。',
        scope: '生效范围',
        scopeUser: '所有工作区',
        scopeWorkspace: '当前工作区',
        enabledField: '启用',
        createHeading: '新建规则',
        editHeading: '编辑规则',
        loadFailed: '加载规则失败。',
        requestFailed: '规则接口没有响应。',
        saveFailed: '保存规则失败。',
        deleteFailed: '删除规则失败。',
        confirmDelete: '确定删除这条规则吗？',
        saving: '保存中…',
        noWorkspace: '当前没有可用的工作区。',
        created: '规则已保存。',
        removed: '规则已删除。',
      },
    }

    /** Active translate function; replaced when the locale service is available. */
    let translate = key => DICTIONARIES.en[key] ?? key
    /** Whether the dictionary was registered with the locale service. */
    let localeReady = false

    const STYLES = `
.dsh-rules-root {
  display: flex;
  flex-direction: column;
  gap: 18px;
  width: 100%;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
}
.dsh-rules-header { display: flex; flex-direction: column; gap: 6px; }
.dsh-rules-title { margin: 0; font-size: 16px; font-weight: 600; }
.dsh-rules-intro { margin: 0; color: var(--dsw-alias-label-secondary); }
.dsh-rules-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}
.dsh-rules-spacer { flex: 1 1 auto; }
.dsh-rules-select, .dsh-rules-input, .dsh-rules-textarea {
  box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  padding: 6px 8px;
}
.dsh-rules-select { max-width: 320px; }
.dsh-rules-input { width: 100%; }
.dsh-rules-textarea { width: 100%; min-height: 120px; resize: vertical; }
.dsh-rules-button {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  padding: 6px 10px;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-rules-button:hover { background: var(--dsw-alias-bg-layer-2); }
.dsh-rules-button:disabled { opacity: 0.5; cursor: default; }
.dsh-rules-button-primary {
  border-color: transparent;
  background: var(--dsw-alias-brand-primary);
  color: #fff;
}
.dsh-rules-button-primary:hover { background: var(--dsw-alias-brand-primary); opacity: 0.92; }
.dsh-rules-button-danger { color: var(--dsw-alias-state-error-primary); }
.dsh-rules-group { display: flex; flex-direction: column; gap: 8px; }
.dsh-rules-group-head { display: flex; flex-direction: column; gap: 2px; }
.dsh-rules-group-title { margin: 0; font-size: 13px; font-weight: 600; }
.dsh-rules-group-hint { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsh-rules-list { display: flex; flex-direction: column; gap: 8px; }
.dsh-rules-card {
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dsh-rules-card-head { display: flex; align-items: center; gap: 8px; }
.dsh-rules-card-title { font-weight: 600; flex: 1 1 auto; overflow-wrap: anywhere; }
.dsh-rules-card-body { color: var(--dsw-alias-label-secondary); white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-rules-card-actions { display: flex; gap: 6px; }
.dsh-rules-pill {
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2);
  padding: 1px 8px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
  white-space: nowrap;
}
.dsh-rules-pill-on { color: var(--dsw-alias-state-success-primary); border-color: var(--dsw-alias-state-success-primary); }
.dsh-rules-pill-off { color: var(--dsw-alias-state-idle-primary); }
.dsh-rules-editor {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dsh-rules-field { display: flex; flex-direction: column; gap: 4px; }
.dsh-rules-label { font-weight: 600; font-size: 12px; }
.dsh-rules-editor-actions { display: flex; gap: 8px; align-items: center; }
.dsh-rules-check { display: flex; align-items: center; gap: 6px; }
.dsh-rules-message { border-radius: 6px; padding: 6px 10px; font-size: 12px; }
.dsh-rules-message-error { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent); color: var(--dsw-alias-state-error-primary); }
.dsh-rules-message-ok { background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent); color: var(--dsw-alias-state-success-primary); }
.dsh-rules-muted { color: var(--dsw-alias-label-secondary); }
`

    /**
     * Read the workspace this page edited last.
     * @returns the remembered workspace path, or an empty string.
     */
    function rememberedWorkspace() {
      try {
        return window.localStorage.getItem(REMEMBERED_WORKSPACE) ?? ''
      } catch {
        return ''
      }
    }

    /**
     * Remember the workspace this page edits.
     * @param value - workspace path.
     */
    function rememberWorkspace(value) {
      try {
        window.localStorage.setItem(REMEMBERED_WORKSPACE, value)
      } catch {}
    }

    /**
     * Read one error's message.
     * @param error - thrown value.
     * @returns the message text.
     */
    function messageOf(error) {
      if (error instanceof Error) return error.message
      return typeof error === 'string' ? error : String(error)
    }

    /**
     * Call the package's Host half.
     * @param payload - operation payload.
     * @returns the operation value.
     */
    async function request(payload) {
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        let detail = ''
        try {
          const body = await response.json()
          detail = typeof body.error === 'string' ? body.error : ''
        } catch {}
        throw new Error(detail || `${translate('requestFailed')} (HTTP ${response.status})`)
      }
      const body = await response.json()
      if (!body.ok) throw new Error(typeof body.error === 'string' ? body.error : translate('requestFailed'))
      return body.value
    }

    /**
     * Render one editable rule list entry.
     * @param props - rule, handlers, and translate function.
     * @returns the card element.
     */
    function RuleCard({ rule, t, onToggle, onEdit, onDelete, busy }) {
      const preview = rule.content.length > 240 ? `${rule.content.slice(0, 240)}…` : rule.content
      return h('div', { className: 'dsh-rules-card' },
        h('div', { className: 'dsh-rules-card-head' },
          h('span', { className: 'dsh-rules-card-title' }, rule.title),
          h('span', {
            className: `dsh-rules-pill ${rule.enabled ? 'dsh-rules-pill-on' : 'dsh-rules-pill-off'}`,
          }, rule.enabled ? t('on') : t('off')),
        ),
        preview === '' ? null : h('div', { className: 'dsh-rules-card-body' }, preview),
        h('div', { className: 'dsh-rules-card-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-rules-button',
            disabled: busy,
            onClick: () => onToggle(rule),
          }, rule.enabled ? t('disable') : t('enable')),
          h('button', {
            type: 'button',
            className: 'dsh-rules-button',
            disabled: busy,
            onClick: () => onEdit(rule),
          }, t('edit')),
          h('button', {
            type: 'button',
            className: 'dsh-rules-button dsh-rules-button-danger',
            disabled: busy,
            onClick: () => onDelete(rule),
          }, t('remove')),
        ),
      )
    }

    /**
     * Settings page for user and workspace rules.
     * @returns the page element.
     */
    function RulesSection() {
      const t = key => translate(key)
      const [state, setState] = React.useState({
        loading: true,
        busy: false,
        data: null,
        error: null,
        notice: null,
      })
      const [workspace, setWorkspace] = React.useState('')
      const [draft, setDraft] = React.useState(null)
      const pendingWorkspace = React.useRef('')

      const applyState = patch => setState(current => ({ ...current, ...patch }))

      const load = React.useCallback(async target => {
        applyState({ loading: true })
        try {
          const wanted = typeof target === 'string' && target !== '' ? target : rememberedWorkspace()
          const payload = { op: 'list' }
          if (wanted !== '') payload.workspace = wanted
          const data = await request(payload)
          pendingWorkspace.current = data.workspacePath
          rememberWorkspace(data.workspacePath)
          setWorkspace(data.workspacePath)
          applyState({ data, loading: false, error: null })
        } catch (error) {
          applyState({ loading: false, error: `${t('loadFailed')} ${messageOf(error)}`.trim() })
        }
      }, [])

      React.useEffect(() => {
        void load('')
      }, [load])

      const mutate = React.useCallback(async (payload) => {
        applyState({ busy: true, error: null, notice: null })
        try {
          await request({ ...payload, workspace: pendingWorkspace.current })
          await load(pendingWorkspace.current)
          applyState({ busy: false, notice: payload.op === 'delete' ? t('removed') : t('created') })
          return true
        } catch (error) {
          applyState({ busy: false, error: `${payload.op === 'delete' ? t('deleteFailed') : t('saveFailed')} ${messageOf(error)}`.trim() })
          return false
        }
      }, [load])

      const startCreate = scope => setDraft({
        mode: 'create',
        scope,
        id: '',
        title: '',
        content: '',
        enabled: true,
      })

      const startEdit = (rule) => setDraft({
        mode: 'edit',
        scope: rule.scope,
        id: rule.id,
        title: rule.title,
        content: rule.content,
        enabled: rule.enabled,
      })

      const submitDraft = async () => {
        if (draft === null) return
        const title = draft.title.trim()
        const content = draft.content.trim()
        if (title === '' || content === '') {
          applyState({ error: `${t('titleField')} / ${t('contentField')}` })
          return
        }
        const ok = await mutate({
          op: 'save',
          scope: draft.scope,
          id: draft.mode === 'edit' ? draft.id : undefined,
          title,
          content,
          enabled: draft.enabled,
        })
        if (ok) setDraft(null)
      }

      const removeRule = async (rule) => {
        if (!window.confirm(t('confirmDelete'))) return
        await mutate({ op: 'delete', scope: rule.scope, id: rule.id })
      }

      const toggleRule = async (rule) => {
        await mutate({ op: 'set-enabled', scope: rule.scope, id: rule.id, enabled: !rule.enabled })
      }

      const data = state.data
      const userRules = data === null ? [] : data.user
      const workspaceRules = data === null ? [] : data.workspace
      const workspaces = data === null ? [] : data.workspaces

      const group = (heading, hint, scope, rules) => h('section', { className: 'dsh-rules-group' },
        h('div', { className: 'dsh-rules-group-head' },
          h('h3', { className: 'dsh-rules-group-title' }, heading),
          h('span', { className: 'dsh-rules-group-hint' }, hint),
        ),
        h('div', { className: 'dsh-rules-list' },
          rules.length === 0
            ? h('div', { className: 'dsh-rules-muted' }, t('empty'))
            : rules.map(rule => h(RuleCard, {
              key: `${rule.scope}:${rule.id}`,
              rule,
              t,
              busy: state.busy,
              onToggle: toggleRule,
              onEdit: startEdit,
              onDelete: removeRule,
            })),
        ),
        h('div', null,
          h('button', {
            type: 'button',
            className: 'dsh-rules-button',
            disabled: state.busy,
            onClick: () => startCreate(scope),
          }, `+ ${t('addRule')}`),
        ),
      )

      const editor = draft === null ? null : h('div', { className: 'dsh-rules-editor' },
        h('h3', { className: 'dsh-rules-group-title' },
          `${draft.mode === 'create' ? t('createHeading') : t('editHeading')} · `
          + (draft.scope === 'user' ? t('userRules') : t('workspaceRules'))),
        h('label', { className: 'dsh-rules-field' },
          h('span', { className: 'dsh-rules-label' }, t('titleField')),
          h('input', {
            className: 'dsh-rules-input',
            value: draft.title,
            placeholder: t('titlePlaceholder'),
            onChange: event => setDraft({ ...draft, title: event.target.value }),
          }),
        ),
        h('label', { className: 'dsh-rules-field' },
          h('span', { className: 'dsh-rules-label' }, t('contentField')),
          h('textarea', {
            className: 'dsh-rules-textarea',
            value: draft.content,
            placeholder: t('contentPlaceholder'),
            onChange: event => setDraft({ ...draft, content: event.target.value }),
          }),
        ),
        h('label', { className: 'dsh-rules-check' },
          h('input', {
            type: 'checkbox',
            checked: draft.enabled,
            onChange: event => setDraft({ ...draft, enabled: event.target.checked }),
          }),
          h('span', null, t('enabledField')),
        ),
        h('div', { className: 'dsh-rules-editor-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-rules-button dsh-rules-button-primary',
            disabled: state.busy,
            onClick: submitDraft,
          }, state.busy ? t('saving') : t('save')),
          h('button', {
            type: 'button',
            className: 'dsh-rules-button',
            disabled: state.busy,
            onClick: () => setDraft(null),
          }, t('cancel')),
        ),
      )

      const workspacePicker = workspaces.length === 0
        ? h('span', { className: 'dsh-rules-muted' }, t('noWorkspace'))
        : h('label', { className: 'dsh-rules-check' },
          h('span', { className: 'dsh-rules-label' }, t('workspace')),
          h('select', {
            className: 'dsh-rules-select',
            value: workspace,
            disabled: state.busy,
            onChange: event => {
              const next = event.target.value
              setWorkspace(next)
              void load(next)
            },
          }, workspaces.map(item => h('option', { key: item.id, value: item.path }, item.title || item.path))),
        )

      return h('div', { className: 'dsh-rules-root' },
        h('style', null, STYLES),
        h('header', { className: 'dsh-rules-header' },
          h('h2', { className: 'dsh-rules-title' }, t('title')),
          h('p', { className: 'dsh-rules-intro' }, t('intro')),
        ),
        h('div', { className: 'dsh-rules-toolbar' },
          workspacePicker,
          h('span', { className: 'dsh-rules-spacer' }),
          h('button', {
            type: 'button',
            className: 'dsh-rules-button',
            disabled: state.loading || state.busy,
            onClick: () => void load(pendingWorkspace.current),
          }, t('refresh')),
        ),
        state.error === null ? null : h('div', { className: 'dsh-rules-message dsh-rules-message-error' }, state.error),
        state.notice === null ? null : h('div', { className: 'dsh-rules-message dsh-rules-message-ok' }, state.notice),
        editor,
        state.loading ? h('div', { className: 'dsh-rules-muted' }, '…') : null,
        group(t('userRules'), t('userHint'), 'user', userRules),
        group(t('workspaceRules'), t('workspaceHint'), 'workspace', workspaceRules),
      )
    }

    return {
      name: 'dsh-rules',
      inject: ['slots', 'locale'],
      apply(ctx) {
        try {
          if (!localeReady) {
            ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'dsh-rules: dictionaries')
            const bound = ctx.locale.bind(NS)
            translate = (key, params) => {
              try {
                const value = bound(key, params)
                return typeof value === 'string' && value !== '' ? value : DICTIONARIES.en[key] ?? key
              } catch {
                return DICTIONARIES.en[key] ?? key
              }
            }
            localeReady = true
          }
        } catch (error) {
          console.warn('[dsh-rules] locale registration failed', error)
        }

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SECTION_ID,
          order: 18,
          label: () => translate('nav'),
          locale: NS,
        }, RulesSection))
      },
    }
  },
})
