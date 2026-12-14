# 技能

技能是内核的 Agent Skills 机制（`packages/coding-agent/src/core/skills.ts`）：一个目录里的 `SKILL.md`，或者一个单独的 `.md`，开头是 frontmatter，后面是给模型的说明。Milo 不在这一层做任何加工，只把会话实际加载到的东西显示出来。

## 模型看到的形式

系统提示里只放每条技能的 `name`、`description`、`location`（`<skills><available_skills>` 段），正文不进去。任务匹配时模型自己用 `read` 打开 `SKILL.md`；也可以人工强制：在输入框打 `/skill:<name> 参数`，会话层展开成 `<skill name=… location=…>正文</skill>` 再加上参数（`agent-session.ts` 的 `expandSkillCommands`）。

所以「技能占多少上下文」= 所有技能名字与描述之和，与正文长度无关。

## 从哪加载

| 来源 | 路径 | 条件 |
| --- | --- | --- |
| 用户 | `~/.milo/agent/skills/**` | 总是 |
| 用户（约定） | `~/.agents/skills/*/SKILL.md` | 总是 |
| 项目 | `<cwd>/.milo/skills/**`，含根级 `.md` | 项目已信任 |
| 项目（约定） | 从 cwd 到 git 根的每级 `.agents/skills/**` | 项目已信任 |
| 设置 | `settings.json` 的 `skills: [...]` | 总是 |
| 包 | pi 包声明的技能 | 安装后 |

同名先到先得，后者产生一条 collision 诊断。名字必须是 `a-z0-9-`，≤64 字符；描述 ≤1024 且**不能为空**（没有描述的技能不加载）。前端 `frontmatter.disable-model-invocation: true` 表示不在系统提示里露出，只能用 `/skill:<name>` 触发。

## 页面

侧栏「能力库 → 技能」列出**当前会话**加载的技能：

- 名字、来源（用户 / 项目 / 包 / 路径）、描述（两行截断）。
- `仅命令` 标记表示模型看不到它（`disable-model-invocation`）。
- 点一行打开详情：`/skill:<name>` 命令、来源、文件绝对路径、完整描述。
- 底部的黄色块是加载器的诊断（坏 frontmatter、名字不合规、重名、路径不存在），带文件路径——技能没出现时先看这里。

页面是只读的：技能是文件，内核在会话启动时读取。改完文件点「重新读取」，它调用 `POST /api/v1/sessions/reload`，对**没有在运行**的会话执行 `session.reload()`（等价于内核的 `/reload`）；正在跑的会话会跳过并列在错误行里。

## 接口

```
GET    /api/v1/skills                 当前会话的技能 + 诊断
POST   /api/v1/sessions/reload        应用到空闲会话（MCP 页也用这个）
```

`GET` 的响应：

```json
{
  "sessionId": "01a2…",
  "skills": [
    {
      "name": "github-work",
      "description": "Work on GitHub issues and pull requests of this repo…",
      "filePath": "F:\\workspace\\pi\\.milo\\skills\\github-work.md",
      "scope": "project",
      "modelVisible": true
    }
  ],
  "diagnostics": [
    { "level": "warning", "message": "name contains invalid characters…", "path": "…\\SKILL.md" }
  ]
}
```

`sessionId` 为 `null` 表示没有打开的会话：技能是按会话发现的（信任、cwd、设置都参与），页面此时显示提示而不是去扫描目录猜一份。

## 为什么不做开关

内核没有「停用某个技能」的概念，只有「这个技能在不在搜索路径里」。要做到真正的开关得在 `skills` 解析后加一层过滤（设置里存一份禁用名单），那是内核改动；当前版本选择不动它：删/移文件、或从 `settings.json` 的 `skills` 列表里去掉路径，就是内核认可的停用方式。页面把「来源」和「文件路径」显示出来，正是为了让这两件事可做。
