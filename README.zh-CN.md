# CoreTank

CoreTank 是一款基于 diep.io 的网页坦克游戏。玩家选择核心，在核心的火力上限内挂载武器，在 FFA、3v3 或沙盒模式中对战。

在线游玩：https://coretank.camvan.xyz · [English](README.md)

![游戏画面](docs/screenshots/battle.png)

## 功能

- 12 个核心，各有一个主动技能和一个被动技能
- 17 种武器，每种 5 档
- 机库：摆放武器、分配属性点；配装保存在浏览器中，可导出为代码分享
- FFA（最多 30 人）、3v3 团队死斗、私人沙盒房间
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

执行 `npm run build`，然后用 `node server/out/server.js` 启动服务端。将 `client/out/` 作为静态文件提供，并把 `/api/` 和 WebSocket 路径 `/ffa`、`/3v3`、`/sandbox`（包括 `/sandbox/<房间码>`）反向代理到服务端。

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
