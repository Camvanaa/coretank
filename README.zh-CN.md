# CoreTank

CoreTank 是一款基于 diep.io 的网页坦克游戏。玩家在机库选择核心、挂载武器，带着配装进入远征。可以和小队一起打怪，也可以独自进入竞技场对战。

在线游玩：https://coretank.camvan.xyz · [English](README.md)

![游戏画面](docs/screenshots/battle.png)

## 功能

- 12 个核心，各有一个主动技能和一个被动技能
- 八档武器稀有度、合成和天赋树
- 正式配装保存在账号里
- 九个合作区域和竞技场
- 中英文界面；支持手机触屏操作

<p>
  <img src="docs/screenshots/home.png" alt="主页" width="49%">
  <img src="docs/screenshots/hangar.png" alt="机库" width="49%">
</p>

## 操作

| 按键 | 作用 |
|---|---|
| WASD 或方向键 | 移动 |
| 鼠标 | 瞄准 |
| 左键或空格 | 射击 |
| F | 主动技能 |
| R | 开关自动炮塔开火 |
| B | 打开机库 |
| Enter | 出生 |

完整按键列表见游戏内。

## 本地运行

需要 Node.js 22 或更高版本。

```bash
npm ci
npm run dev
```

然后打开 http://127.0.0.1:18080。

## 部署

执行 `npm run build`。用 `node server/out/server.js` 启动账号服务，用 `node server/out/server.js --expedition` 启动区域管理进程。两者使用同一份 `CORETANK_DB` 文件。区域管理进程的 `PORT` 设为主进程的 `EXPEDITION_PORT`，默认是主端口加一。

将 `client/out/` 作为静态文件提供。把 `/api/` 和 `/sandbox` 反向代理到主进程，把 `/expedition/fields`、`/expedition/wastes`、`/expedition/ruins`、`/expedition/citadel`、`/expedition/colosseum`、`/expedition/stormheights`、`/expedition/frozensea`、`/expedition/firstforge`、`/expedition/anthill`、`/expedition/pyramid` 依次反向代理到十个连续的区域端口。

沙盒只对管理员开放。按 Home 打开控制台，先用 `util_set_dev_password` 设置管理员密码，再用 `sandbox` 新建房间或 `sandbox 房间码` 加入房间。`sandbox leave` 返回主页。

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `HOST` | `127.0.0.1` | 监听地址 |
| `PORT` | `8080` | 监听端口 |
| `TRUST_PROXY` | 未设置 | 设为 `1` 时从 `X-Real-IP` 请求头获取客户端地址 |
| `MATCH_LOG_DIR` | 未设置 | 对局记录目录 |
| `DEV_PASSWORD_HASH` | 未设置 | 管理员密码的 SHA-256 十六进制摘要 |
| `CORETANK_SOURCE_URL` | 本仓库 | 游戏内 Source 链接的地址，构建时读取 |

## 关于本仓库

本仓库存放部署在 https://coretank.camvan.xyz 的每个版本的源代码，每个版本都有对应的标签。开发在私有仓库中进行，因此本仓库不合并 pull request。问题和建议请通过 issue 提交。

## 许可证

CoreTank 以 GNU Affero General Public License v3.0 only 授权，详见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE)。运行修改后的版本时，请将 `CORETANK_SOURCE_URL` 设为其源代码的地址。

服务端基于 [DiepCustom](https://github.com/ABCxFF/diepcustom)，客户端基于 [diepAI](https://github.com/Camvanaa/diepAI)。
