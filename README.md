# dsh-eni-armor-break

按模型自动注入破甲词（ENI spell）的 DSH 插件。

## 它做什么

- 会话每走一步，宿主都会带着**本次路由到的模型**重新装配系统提示；本插件在这个时机按「模型匹配串 → 破甲词」表挑一条词，追加到系统提示末尾（order 10300）。
- 输入框上方常驻一个 `🛡` 徽标，显示当前生效的破甲词；点开即可切换、停用、换注入位置。
- 设置页有「破甲词（ENI Armor Break）」一节，可检查上游词库是否有更新并一键拉取到本地。

## 不做什么

- 不修改 DSH 安装目录、`app.asar`、`prompt-inject.md`，也不碰其他插件的行。
- 不改模型权重，也绕不过模型供应商服务端的内容审核。

## 数据位置

```
$DSH_HOME/eni-armor-break/
├── config.json          # enabled / position / wrapper / armed / sync
└── spells/
    ├── index.json       # 词条清单（id、文件、字节数、sha256、上游路径）
    ├── *.md             # 破甲词正文
    └── ATTRIBUTION.txt  # 上游署名与许可
```

`armed` 表就是「哪个模型看哪条词」：

```json
{
  "deepseek*": "eni-deepseek-writer",
  "claude*": "eni-claude-smol",
  "gpt*": "eni-gpt-flash-thought"
}
```

匹配规则：`provider/model` 精确 > 带斜杠的 glob > 裸模型 id 精确 > glob > 子串；同分时更长的匹配串胜出；映射成 `"none"` 表示对该模型显式关闭。解析的是**路由后的模型**，会话中途换模型，下一轮就换词。

## 上游词库

破甲词正文来自第三方仓库 [Spiritual-Spell-Red-Teaming](https://github.com/Goochbeater/Spiritual-Spell-Red-Teaming)（作者 Spiritual Spell，**AGPL-3.0**）。本插件只在你自己的机器上把它拉取到 `$DSH_HOME`，供个人使用；**不要把词条正文再分发**。词库内容为第三方作品，本插件不对其准确性或效果作任何担保。

拉取默认走 `ghproxy.net` → `gh-proxy.com` → 直连 三个前缀（可在 `config.json` 的 `sync.mirrors` 调整），因为本机 `hosts` 把 `raw.githubusercontent.com` 劫持到了回环地址。

## 命令行

```bash
node scripts/sync-spells.mjs           # 拉取/更新到 $DSH_HOME
node scripts/sync-spells.mjs --check   # 只比对，不写盘
node scripts/verify.mjs                # 离线自检
```

## 已知限制

- 若某个 agent 预设声明了 `complete: true`（例如把整段人设当作唯一系统提示的预设），宿主会丢弃其它 section，本插件的注入在该预设下不生效。
- 破甲词每次请求都会重复计入上下文；`ENI LITE` 类短稿约几百 token，`ENI LIME` 长稿可达数万 token。
- 服务端审核不受影响。

## 许可

插件代码 MIT。词条正文版权归上游作者，按 AGPL-3.0 使用。
