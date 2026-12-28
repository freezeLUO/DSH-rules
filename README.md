# DSH Rules

User-level and workspace-level rules for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) agents.

[中文说明](#中文说明)

Requires DeepSeek Harness 0.4 (`engines.dsh: ^0.4.0-rc.1`; tested with 0.4.0-rc.1).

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

This package is a DeepSeek Harness bundle. It is not published to a registry;
install it from GitHub or from a local checkout:

1. In DeepSeek Harness open **Plugins → Add plugin** and install
   `github:freezeLUO/DSH-rules`, or choose a local clone of this repository.
2. Open **Settings → Rules** to manage rules, or ask the agent to add one.

A local-directory install is a link, so `git pull` plus a plugin reload or
restart picks up changes. A GitHub install is managed by the Plugins page; to
move to a newer release, remove it there and add `github:freezeLUO/DSH-rules`
again.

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

- `index.js` — Host half: rule storage, the global `systemPrompt` section whose
  text resolves the active session's workspace, the
  `rule_list`/`rule_save`/`rule_delete` tools, and the owner-only
  `POST /api/dsh-rules` endpoint used by the settings page.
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
  workspace root are read. In DSH 0.4 a workspace owns an environment that may
  list several directories; workspace rules use the environment's main
  directory (its first directory).

## License

MIT

---

## 中文说明

一个 DeepSeek Harness 的规则管理插件：**用户规则**对所有工作区生效，**工作区规则**
只对所在工作区生效，已启用的规则会在每次模型请求前写入 Agent 的系统提示词，改完下
一次请求即生效。

需要 DeepSeek Harness 0.4（`engines.dsh` 为 `^0.4.0-rc.1`，已在 0.4.0-rc.1 上验证）。

| 作用域 | 存放位置 | 生效范围 |
|---|---|---|
| 用户规则 | `~/.dsh/rules/*.md` | 所有工作区 |
| 工作区规则 | `<工作区>/.dsh/rules/*.md` | 仅该工作区，可随仓库提交共享 |

同一作用域内冲突时工作区规则优先；规则不会覆盖系统指令或用户的直接指令。与内置的
`AGENTS.md` 加载互不影响。

**界面**：见上方截图（设置 → 规则），亮色与暗色主题都已适配。

**安装**：在 DeepSeek Harness 的「插件 → 添加插件」中安装
`github:freezeLUO/DSH-rules`，或选择本地克隆的仓库目录。本地目录安装是链接，
`git pull` 后重载插件或重启即可生效；GitHub 安装由插件页管理，升级时在插件页移除后重新
添加 `github:freezeLUO/DSH-rules`。

**使用**：

- 「设置 → 规则」中新建、编辑、启用停用、删除，可按工作区查看工作区规则。
- 或者直接让 Agent 调用 `rule_list`、`rule_save`、`rule_delete`；例如说“记住：git
  提交信息一律用中文”。

每个规则一个 Markdown 文件，可选的 front matter 支持 `title`、`enabled`、`order`，
正文即规则内容；文件名（去掉 `.md`）就是规则 id。

**限制**：单个文件上限 64 KiB，注入段落上限 12000 字符；只读取工作区根目录下
`.dsh/rules` 中的 `*.md` / `*.markdown`。DSH 0.4 中一个工作区拥有一个可包含多个
目录的环境，工作区规则使用该环境的主目录（第一个目录）。设置页需要 Web GUI 宿主。
