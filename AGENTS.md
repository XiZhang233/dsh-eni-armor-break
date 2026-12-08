# AGENTS.md — 给「被要求安装本插件」的 AI 看的操作手册

用户把本仓库地址发给你并要求安装时，按下面顺序做。**不要跳步，不要改与本插件无关的任何配置。**

---

## 0. 先判定宿主类型

两者插件清单相同、宿主逻辑相同，**只是安装命令和界面层不同**。判定依据（命中任意一条即可）：

| 判据 | 结论 |
|---|---|
| `$DSH_HOME/dsh-go/` 目录存在 | **dsh-go（安卓）** |
| 环境变量 `DSH_GO` / `DSH_GO_HOME` 存在 | **dsh-go** |
| 只有 `$DSH_HOME/profiles/<name>/`，且 `$DSH_HOME/dsh-go/` 不存在 | **桌面 / Web** |
| 宿主进程是 Electron（`DeepSeek Harness.app` / `DeepSeek Harness.exe`） | **桌面** |

拿不准就问用户一句，不要猜着装。

---

## 1. 取代码

```bash
# 桌面：放哪都行，建议放插件源码目录
git clone https://github.com/XiZhang233/dsh-eni-armor-break.git

# dsh-go：必须落在 App 认识的插件目录
git clone https://github.com/XiZhang233/dsh-eni-armor-break.git \
  "$DSH_HOME/dsh-go/plugins/local-eni-armor-break"
```

## 2. 装进 profile

**桌面 / Web**（`<dir>` 换成实际 clone 路径，`<profile>` 通常是 `desktop` 或 `web`）：

```bash
dsh plugin --profile <profile> add "<dir>"
```

如果当前环境没有 `dsh` 命令，但有 `plugin_manager` 工具：用 `install_bundle`，`target` 传该目录的**绝对路径**。
装完**必须重启 DSH**（客户端模块要重新挂载）。

**dsh-go（安卓）**：

```bash
dsh plugin --profile web add "$DSH_HOME/dsh-go/plugins/local-eni-armor-break"
```

装完**让用户去 App 的「引擎」页重启一次引擎**——dsh-go 没有热重载，这一步无法自动化，必须明确告诉用户。

## 3. 拉词库（必做）

插件本体**不含**破甲词正文（第三方作品，AGPL-3.0，只放本机）：

```bash
cd "<插件目录>"
node scripts/sync-spells.mjs
```

期望输出：`上游清单 272 条 / 3.39 MB` + `new=272`（或后续运行时的 `same=` / `kept=`）。
失败时先看是不是网络：脚本会依次尝试 `ghproxy.net` → `gh-proxy.com` → 直连，
若本机 `hosts` 把 `raw.githubusercontent.com` 劫持到回环地址，前两个镜像能救。

## 4. 验收

```bash
cd "<插件目录>"
node scripts/verify.mjs      # 期望：通过 N/N，其中包含 272 条词条的哈希校验
```

**桌面 / Web** 额外确认：

```bash
# 端口取 DSH 实际监听的那个（桌面端通常在 1267 / 9205 / 10903 之一）
curl -s http://127.0.0.1:<port>/eni-armor-break/status
```

期望：`{"ok":true,...,"spells":[…272 条…],"armed":{…}}`。

**dsh-go** 额外确认：重启引擎后，输入框上方应出现胶囊；点开能看到「破甲工作中 · <词名>」与识别到的模型。

## 5. 向用户报告

必须写清四件事：

1. 装到了哪个宿主、哪个 profile
2. 词库条数（应为 272）
3. **还需要用户亲手做的那一步**：桌面＝重启 DSH / 刷新页面；dsh-go＝去「引擎」页重启引擎
4. 装完的实际版本号（读 `package.json` 的 `version`）

---

## 禁止事项

- **不要**修改 DSH 安装目录、`app.asar`、`prompt-inject.md`，也不要改动 profile 里与本插件无关的行。
- **不要**把词库正文（`spells/*.md`）复制进本仓库或任何会被分发的地方——那是 AGPL-3.0 的第三方作品，只留在用户本机 `$DSH_HOME`。
- **不要**执行 `git push`，除非用户明确要求。
- **不要**自行改 `version` 字段。
- 与 `dsh-purge` 共存是设计内的：本插件只注册自己的 section（`eni-armor-break:spell`），不改 purge 的任何行。若用户同时装了 purge，**不要**为了"避免冲突"去禁用 purge。

---

## 排障

| 现象 | 处理 |
|---|---|
| 桌面端徽标不出现 | 确认已重启 DSH；确认 profile 的 `package.json` 的 `dsh.profile.bundles` 里有 `dsh-eni-armor-break`；再看 `/eni-armor-break/status` 是否 200 |
| dsh-go 胶囊不出现 | 确认已重启引擎；确认 `$DSH_HOME/dsh-go/plugins/` 下确实有这个目录；确认 `package.json` 里有 `dshGo` 段 |
| `status` 里 `spells` 为空 | 词库没同步，回到第 3 步 |
| 注入没生效但 `armed` 有值 | 看 `/status` 的 `debug.lastResolve`：`model` 为空说明还没发过消息；有 `model` 但 `spellId` 为空说明没有匹配串命中 |
| 某个 agent 预设下不生效 | 该预设若声明了 `complete: true`，宿主会丢弃其它 section——这是宿主行为，不是插件问题 |
