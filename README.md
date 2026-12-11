# DSH Rules

User-level and workspace-level rules for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) agents.

[中文说明](#中文说明)

A rule is a short instruction the agent must follow. Enabled rules are added to
the agent's system prompt before every model step, so a change applies to the
next request without restarting the session.

- **User rules** live in `$DSH_HOME/rules/*.md` and apply in every workspace.
  `$DSH_HOME` is `%USERPROFILE%\.dsh` on Windows, `~/.dsh` elsewhere.
- **Workspace rules** live in `<workspace>/.dsh/rules/*.md` and apply only in
  that workspace. Commit them with the repository to share them with the team.

When both scopes define a conflicting rule, the workspace rule wins. No rule
overrides system, developer, or direct user instructions.

## Screenshots

**Settings → Rules**, with one user rule and one workspace rule:

![Rules settings page](docs/screenshots/settings-light.png)

<details>
<summary>Dark theme</summary>

![Rules settings page in dark theme](docs/screenshots/settings-dark.png)

</details>

## Install

This package is a DeepSeek Harness bundle, installed from its directory rather
than published to a registry:

1. Clone this repository anywhere on the machine.
2. In DeepSeek Harness open **Plugins → Add plugin** and choose that directory.
3. Open **Settings → Rules** to manage rules, or ask the agent to add one.

The bundle is a local link, so `git pull` plus a restart picks up changes.

## Manage rules

- **Settings → Rules** — create, edit, enable/disable, and delete rules. The
  page lists user rules and the workspace rules of the selected workspace.
- **Ask the agent** — `rule_list` lists the rules that apply, `rule_save`
  creates or updates one, and `rule_delete` removes one. For example: “记住：
  git 提交信息一律用中文” adds a user rule.

## File format

Each rule is one Markdown file. Optional front matter carries its title and
state; the body is the rule text.

```markdown
---
title: Commit messages in Chinese
enabled: true
order: 10
---

Always write git commit messages in Chinese.
```

| Front matter | Meaning |
|---|---|
| `title` | Display title. Falls back to the first heading, then the file name. |
| `enabled` | `false` disables the rule without deleting it. Defaults to `true`. |
| `order` | Sort position in the prompt and the settings list. Defaults to `1000`. |

The rule id is the file name without `.md`; renaming the file changes the id.
`AGENTS.md` files keep their own, separate loading behavior.

## Development

- `index.js` — Host half: rule storage, the `systemPrompt` section registered
  per agent, the `rule_list`/`rule_save`/`rule_delete` tools, and the
  owner-only `POST /api/dsh-rules` endpoint used by the settings page.
- `client.js` — browser half: the **Rules** settings page. Plain JavaScript,
  no build step.
- Host changes need a restart (or a profile reload); client changes need a page
  refresh.

## Limitations

- Rules are read when a model step assembles its prompt; a rule file edited
  outside the app is picked up on the next step without a watcher.
- Files above 64 KiB are ignored, and the rendered section is capped at 12,000
  characters; rules beyond the cap are omitted with a notice.
- The settings page needs the Web GUI host; other fronts still get the tools
  and the prompt section.
- Only `*.md` and `*.markdown` files directly inside the rules directory of the
  workspace root are read.

## License

MIT

---

## 中文说明

一个 DeepSeek Harness 的规则管理插件：**用户规则**对所有工作区生效，**工作区规则**
只对所在工作区生效，已启用的规则会在每次模型请求前写入 Agent 的系统提示词，改完下
一次请求即生效。

| 作用域 | 存放位置 | 生效范围 |
|---|---|---|
| 用户规则 | `~/.dsh/rules/*.md` | 所有工作区 |
| 工作区规则 | `<工作区>/.dsh/rules/*.md` | 仅该工作区，可随仓库提交共享 |

同一作用域内冲突时工作区规则优先；规则不会覆盖系统指令或用户的直接指令。与内置的
`AGENTS.md` 加载互不影响。

**界面**：见上方截图（设置 → 规则），亮色与暗色主题都已适配。

**安装**：克隆本仓库后，在 DeepSeek Harness 的「插件 → 添加插件」中选择该目录即可
（本地目录安装，`git pull` 后重启生效）。

**使用**：

- 「设置 → 规则」中新建、编辑、启用停用、删除，可按工作区查看工作区规则。
- 或者直接让 Agent 调用 `rule_list`、`rule_save`、`rule_delete`；例如说“记住：git
  提交信息一律用中文”。

每个规则一个 Markdown 文件，可选的 front matter 支持 `title`、`enabled`、`order`，
正文即规则内容；文件名（去掉 `.md`）就是规则 id。

**限制**：单个文件上限 64 KiB，注入段落上限 12000 字符；只读取工作区根目录下
`.dsh/rules` 中的 `*.md` / `*.markdown`；设置页需要 Web GUI 宿主。
