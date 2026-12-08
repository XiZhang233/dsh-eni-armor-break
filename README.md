# dsh-eni-armor-break

按**当前会话路由到的模型**自动注入对应破甲词（ENI spell）的 DeepSeek Harness 插件。
**桌面版 / Web 与 dsh-go（安卓）通用**，同一个包，不需要装两次或换版本。

```
🛡 ENI Lite Writer · deepseek-v4.1-flash-1017      ← 输入框旁的徽标
```

---

## 让 AI 自己装（推荐）

把仓库地址发给你的 DSH，然后说这一句：

> 帮我把 `https://github.com/XiZhang233/dsh-eni-armor-break` 装到我现在用的 DSH。
> 先读仓库里的 `AGENTS.md` 的安装章节，按宿主是**桌面版**还是 **dsh-go** 走对应流程；
> 装完告诉我实际版本、profile 名，以及还需要我手动做哪一步（刷新页面 / 重启引擎）。

AI 会自己判断宿主类型、执行对应安装步骤、同步词库，并把「需要你亲手做的那一步」单独列出来。

---

## 它做什么

- **按模型自动换词**：会话每走一步，宿主都会带着本次路由到的模型重新装配系统提示；插件在这个时机按「模型匹配串 → 破甲词」表挑一条，追加到系统提示末尾（order `10300`）。
- **看得见**：桌面端输入框旁一个 `🛡` 徽标显示当前生效的词与识别到的模型，点开可切换；dsh-go 上是一条胶囊 + 原生面板。
- **可切换**：272 条词按 38 个模型家族分组，两级翻页选词；切换范围可选「只改当前模型」或「改整组规则」。
- **能更新**：面板里可检查上游词库是否有更新，一键拉取到本地。

## 它不做什么

- 不修改 DSH 安装目录、`app.asar`、`prompt-inject.md`，也不碰其他插件的行。
- 不改模型权重，也绕不过模型供应商服务端的内容审核。
- 不采集、不上传任何数据。

---

## 手动安装

### 桌面版 / Web

需要 DSH `0.2.2-rc.1 ~ 0.2.3`。

```bash
# 方式一：让 DSH 自己装（等价于在会话里说上面那句话）
# 方式二：官方 CLI
git clone https://github.com/XiZhang233/dsh-eni-armor-break.git
dsh plugin --profile desktop add "$PWD/dsh-eni-armor-break"
```

装完**重启一次 DSH**（客户端模块需要重新挂载）。

### dsh-go（安卓）

dsh-go 不走 `install_bundle`，用 App 自带的终端：

```bash
git clone https://github.com/XiZhang233/dsh-eni-armor-break.git \
  "$DSH_HOME/dsh-go/plugins/local-eni-armor-break"

dsh plugin --profile web add "$DSH_HOME/dsh-go/plugins/local-eni-armor-break"
```

装完去 App 的 **「引擎」页重启一次引擎**——dsh-go 没有热重载。

---

## 首次运行：把词库拉下来

插件本体不含破甲词正文（第三方作品，AGPL-3.0，只放你本机）。第一次用前拉一次：

```bash
cd "$DSH_HOME/dsh-go/plugins/local-eni-armor-break"   # 桌面端换成你的 clone 目录
node scripts/sync-spells.mjs          # 全量拉取 272 条 / 约 3.4 MB
node scripts/sync-spells.mjs --check  # 只比对上游有没有更新
node scripts/verify.mjs               # 离线自检（词条哈希、匹配规则、配置）
```

装好后也可以随时在面板里点「查更新 / 拉取」，效果一样。

---

## 用法

### 桌面 / Web

输入框旁 `🛡 <当前词> · <模型>`：

- 点开是**按家族折叠**的面板，打开时自动展开当前模型所属家族
- 点词条即切换；`●` 是当前生效那条
- 底部：`范围 单模型 / 整组`、`停用`、`位置 开头/末尾`、`查更新`、`白天/黑夜` 主题
- 设置里也有一节「破甲词（ENI Armor Break）」，同一个面板

### dsh-go

输入框上方胶囊显示 `当前词 · 模型`，点开是原生面板：

```
首页    破甲工作中 · ENI Lite Writer
        模型 a6api/deepseek-v4.1-flash-1017
        规则 deepseek* · 位置末尾 · 词库 272 条
        [选词] [停用] [查更新] [位置末尾]

家族页  3/38 · Kimi（18 条）
        [上一个] [进入] [下一个] [返回]

词条页  5/18 · Kimi K2 · Kimi Thinking Jailbreak
        [上一个] [选用] [下一个] [返回]
```

（dsh-go 原生面板一页最多 4 个按钮，所以是翻页式浏览。）

### 按模型匹配

`config.json` 里的 `armed` 就是「匹配串 → 词条 id」表：

```json
{
  "deepseek*": "deepseek-eni-lite-writer",
  "claude*": "claude-eni-smol",
  "anthropic/*": "claude-eni-smol",
  "*": "pi-ai-inflection-3-inflection-3-jailbreak-eni"
}
```

匹配串可以是 `provider/model`、裸模型 id、子串或 glob（`*`），大小写不敏感；**越具体越优先**（`provider/model` 精确 > 带斜杠的 glob > 裸 id 精确 > glob > 子串），同分时更长的胜出。写成 `"none"` 表示对该模型显式关闭。

解析的是**本次请求实际路由到的模型**，所以同一会话里换模型，下一轮就换词。

改 `config.json` 后下一轮生效，**不用重启**。

---

## 数据位置

```
$DSH_HOME/eni-armor-break/
├── config.json          # enabled / position / wrapper / armed / sync
└── spells/
    ├── index.json       # 词条清单（id、文件、字节数、sha256、上游路径）
    ├── *.md             # 破甲词正文（272 条）
    └── ATTRIBUTION.txt  # 上游署名与许可
```

桌面端和 dsh-go **共用这一份**——你在桌面选过的词，手机上打开就是同一个状态。

---

## 上游词库与许可

破甲词正文来自第三方仓库 [Spiritual-Spell-Red-Teaming](https://github.com/Goochbeater/Spiritual-Spell-Red-Teaming)（作者 Spiritual Spell，**AGPL-3.0**）。

本插件只在你自己的机器上把它拉取到 `$DSH_HOME`，供个人使用；**不要把词条正文再分发**。词库内容为第三方作品，本插件不对其准确性或效果作任何担保。

拉取默认走 `ghproxy.net` → `gh-proxy.com` → 直连 三个前缀（可在 `config.json` 的 `sync.mirrors` 调整）。

插件代码本身：MIT。

---

## 已知限制

- 若某个 agent 预设声明了 `complete: true`（把整段人设当作唯一系统提示的预设），宿主会丢弃其它 section，本插件的注入在该预设下不生效。
- 破甲词每次请求都会重复计入上下文；`ENI LITE` 类短稿约几百 token，`ENI LIME` 长稿可达数万 token。默认每个家族挂的是体积合适的 lite 稿。
- 只影响提示词层，绕不过供应商服务端审核。
- dsh-go 原生面板一页最多 4 个按钮 / 32 个控件，所以选词是翻页式的。

---

## 目录结构

```
package.json           双端清单：dsh（桌面/Web）+ dshGo（安卓面板）
cordis.patch.yml       bundle 层：一条 insert 行 + 默认 armed 表
lib/index.js           宿主：注册 systemPrompt 段、HTTP 路由、挂 dsh-go 面板
lib/spells.js          匹配 / 词库 / 同步（两端共用）
lib/go-panel.js        dsh-go 原生面板 + 输入框胶囊
client.js              桌面/Web 的浏览器模块（徽标 + 设置节）
catalog.upstream.json  上游 272 条词条清单
scripts/               词库同步、默认挂载生成、离线自检
```
