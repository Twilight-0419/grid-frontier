# 方格战线

四人策略网页游戏。你使用红色，黄、蓝、绿三名 AI 对手分别偏重扩张、封锁和多铺格子。大肥鱼的对话气泡显示落子理由，并可展开同回合的候选落点。

**[直接试玩](https://grid-frontier-twilight.netlify.app/guest)**。访客默认使用本地策略，无需登录。点「使用自己的 API」可输入自己的 DeepSeek 密钥。每次请求都经本站 Netlify 函数转发至 DeepSeek，费用由该密钥对应账户承担。游戏只在页面内存中保留密钥，刷新或清除后需重新输入。访客棋局保存在浏览器中，与站主存档分开。

[个人入口](https://grid-frontier-twilight.netlify.app) 使用用户名 `player` 和站主设置的游戏访问码，支持 Supabase 云存档。请只分享访客链接。

个人入口每天可用站主密钥玩 10 局，按北京时间零点重置。当天首次为一局申请模型决策或点评时计入，模型超时也占一局。同日续玩或刷新不会重复计局，跨日继续调用计入新一天。第 10 局可以继续，超额新局自动使用本地策略。数据库不可用时暂停站主密钥调用。本地策略不消耗额度。这个限制仅作用于独立站，无法限制密钥在站外的使用。

## 本地启动

需要 Node.js 24。运行 `npm start` 后访问 [本地棋盘](http://127.0.0.1:4173)。

项目已支持 DeepSeek 官方 API。如果需要更新配置，将 `.env.example` 复制为 `.env`，在服务端填写 `MODEL_API_KEY` 并重启。密钥留在服务端。没有密钥、手动切换为本地策略或模型不可用时，AI 仍能对局。

## 规则

每位玩家有 21 块棋子，从 20 × 20 棋盘的各自角落出发。每次放一块新棋子，允许旋转或镜像。首块要盖住起始角。之后新棋子至少与一块同色棋子斜角相接，且不能共边。

每覆盖一格得 1 分。无合法位置的玩家自动停手。总分最高者获胜，同分时比较成功放下的方块数。仍相同则并列。

## 验证与构建

运行 `npm test` 验证规则和对战接口。运行 `npm ci` 和 `npm run build` 构建 Sites 所需的 Worker 文件。

## Netlify 独立部署

运行 `npx netlify-cli login` 登录部署账号，配置下方的服务器变量和数据库后再运行 `npx netlify-cli deploy --prod` 发布。`netlify.toml` 已配置网站和服务端函数。请勿将含密钥的配置文件提交至 Git。

生成一个随机访问码，计算 `player:访问码` 的 SHA-256 十六进制摘要，将摘要配置为 Netlify Functions 的 `GRID_ACCESS_SHA256`。将 DeepSeek 与 Supabase 连接变量配置在同一服务端环境。

## 头像素材

四张头像合在 [fish-avatars.png](public/fish-avatars.png) 中。内置 ImageGen 以用户提供的截图为视觉参考绘制，按红、黄、蓝、绿的顺序排列。

> Use case: stylized-concept. Asset: a 2×2 PNG sprite atlas for a four-player strategy game. Use the attached screenshot as a visual reference for the central chibi anime whale-girl only. Redraw that kind of character as crisp head-and-shoulder game avatars, with the same recognizable large eyes, long wavy hair and central bangs, single curled ahoge, scalloped white lace maid headband, small whale-fin ears with pale interiors, small bow near one ear and dark frilled maid collar with bow. Keep the style gentle and cute. Keep the blue version close to the reference's deep ocean-blue and pale blue accents. Make exactly four portraits with this consistent costume and character silhouette, top-left coral/crimson red, top-right rich yellow/gold, bottom-left navy/blue, bottom-right emerald/sea green. Each portrait's hair, eyes, fins and clothing reflect its seat color. Vary expressions subtly: confident red, cheery yellow, focused blue, calm green. Exactly one centered character per equal square quadrant, with transparent padding around each portrait and clear separation at both midlines. The four faces must read at small avatar size. Transparent background throughout. Render no background, video UI, lettering, watermark, signature, logo, white card, or sticker outline.

表情版使用 [fish-expressions.png](public/fish-expressions.png)，四行分别是红、黄、蓝、绿，四列分别是平静、思考、得意、不服。以下为内置 ImageGen 的表情提示词。

> Use case: stylized-concept. Game asset: one transparent 4×4 square sprite atlas, 16 head-and-shoulder chibi whale-maid reaction portraits. Restyle expression only from the supplied four-color whale-maid sheet; preserve its recognizable big face, scalloped white lace headband, curled strand, whale fins and bow, same flattering linework and framing. Strict grid indexing: entire ROW 1 red/crimson, ROW 2 yellow/gold, ROW 3 navy-blue, ROW 4 sea-green. In EVERY row render exactly these four expressions LEFT TO RIGHT: (1) relaxed friendly smile; (2) visibly thinking, eyes up, small hand at chin; (3) cheeky triumphant grin, confident eyebrows and wink; (4) visibly grumpy blocked pout, lowered brow and a tiny comic anger accent. The face and costume identity stay consistent across columns within a row. Face centered at exactly each of the 16 equal cell centers, equal portrait size, entire silhouette with consistent transparent separation. All 16 cells filled, no overlap, no frames, captions, lettering, icons, watermark, or background. Clean small-size readability.

台词在 [fish-voice.mjs](public/fish-voice.mjs) 中，参考 [dafeiyu](https://github.com/IceLeach/dafeiyu/blob/master/SKILL.md) 和 [FeiYu-Bot 鲸鱼娘角色卡](https://github.com/GzSakura1338/FeiYu-Bot/blob/main/personas/%E5%A4%A7%E8%82%A5%E9%B1%BC.md) 的社区口吻。棋盘数据决定台词中的数字。红方由玩家落子，DeepSeek 根据实走选择点评重点和相应表情。

## Supabase 云存档

使用 [Supabase Free](https://supabase.com/pricing) 项目。应用 [存档表迁移](supabase/migrations/20261129000000_grid_matches.sql) 和 [存档接口迁移](supabase/migrations/20261129010000_grid_save_rpc.sql)。为游戏生成随机连接令牌，将其 SHA-256 摘要写入 `grid_private.save_connection.token_sha256`。在私有 Sites 部署的运行时环境配置 `SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY` 和 `SUPABASE_SAVE_TOKEN`，保存后重新部署。站点根据登录身份保存棋局，游戏令牌仅能调用存档接口。

云同步失败时进度继续保存在浏览器。不同页面编辑同一局时，数据库会校验修订号，避免覆盖在另一页面保存的棋步。

给独立部署配置云同步时，先应用 [存档连接迁移](supabase/migrations/20261201000000_grid_save_scoped_connections.sql)。将该部署专用的 `SUPABASE_SAVE_TOKEN` 的 SHA-256 摘要登记为 `token_sha256`，将 `grid-frontier-netlify-v1` 的 SHA-256 十六进制摘要登记为 `owner_key`。独立站用自己的存档身份。

最后应用 [每日限额迁移](supabase/migrations/20261222000000_daily_games.sql)。数据库按天串行核对局数，记录对局编号、已请求的步数和规范化的棋步，拒绝重复步骤或分叉棋局。访客不使用该表。
