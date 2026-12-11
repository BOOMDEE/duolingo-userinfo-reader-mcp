# 数据字段与过滤规则

## 数据源

只向固定主机发送 `GET https://www.duolingo.com/2017-06-30/users?username={username}`。用户名通过 URL 参数编码传递。服务不会接受可自定义 URL、主机、查询参数或 HTTP 方法。

当前看到的上游响应是一个 `users` 数组。`profile` 只取用户名与请求值大小写不敏感匹配的资料对象，并且只复制下表列出的字段。未知字段默认丢弃，而不是放进 `profile`。

## 完整原始响应：`rawData`

MCP 工具 `get_user_info` / `get_users_info` 与 REST 单查/批查的每项结果另含 `rawData`：对于 2xx、`Content-Type` 为 JSON 且 body 可解析为 JSON 的上游响应，它保留完整 JSON 数据结构，包括 `users` 外层包装、该响应中所有用户对象以及白名单之外的字段；不只限于匹配到的资料，也不做字段过滤、脱敏或字段长度截断。批量查询会为每个用户名单独查询，并在对应结果内保留那次查询的响应。REST 路径与请求格式见[Playground](PLAYGROUND.md)。

原始响应可能包含邮箱、电话、认证/隐私/课堂信息、内部字段或其他非公开数据。`rawData` 是解析后的 JSON 值，不是字节级响应原文；不会保留空白、键顺序或 HTTP headers。单次上游响应仍受 1 MiB 限制。404、其他非 2xx、非 JSON/无效 JSON、超时及网络错误时为 `null`；解析成功但结构不符合预期的 JSON 会保存在 `rawData`，同时 `status` 为 `error`。调用方应把 `rawData` 视为敏感数据，并谨慎展示、转发和存储。

## 用户资料白名单

| 字段 | 输出说明 |
| --- | --- |
| `id` | 资料 ID，作为用户资料标识 |
| `username` | 用户名 |
| `name` | 公开显示名称 |
| `bio` | 公开个人简介 |
| `picture` | 仅允许 HTTPS 的头像 URL |
| `streak` | 连续打卡天数 |
| `streakData.currentStreak` | 当前连续打卡值；只保留标量，不输出活动日志 |
| `totalXp` | 用户资料总 XP |
| `currentCourseId` | 当前课程 ID |
| `learningLanguage` | 学习语言代码 |
| `fromLanguage` | 基础语言代码 |
| `courses` | 经过嵌套字段过滤的课程数组 |
| `achievements` | 经过嵌套字段过滤的公开成就数组 |

字段是否存在取决于 Duolingo 当前返回内容；缺失字段不会补造。文本值设有长度上限，课程最多 100 条，成就最多 200 条，上游 JSON 最大 1 MiB。

## 课程字段

课程对象只保留：`id`、`title`、`learningLanguage`、`fromLanguage`、`xp`、`crowns`。课程作者 ID、健康/实验功能开关、课堂标识及其他未知值不返回。

## 成就字段

成就对象只保留：`id`、`name`、`displayName`、`title`、`description`、`progress`、`maxProgress`、`currentValue`、`goalValue`、`level`、`tier`、`icon`、`iconUrl`、`completed`、`unlocked`、`achieved`、`total`。其他字段不返回。

## 从 `profile` 中有意排除的数据

以下字段不会放入白名单 `profile`，但若上游在 JSON 响应中提供，可能会出现在 `rawData`：

- 邮箱及邮箱验证状态；电话及电话是否已绑定；密码、Cookie、访问令牌及其他认证信息。
- 社交账号绑定状态、隐私配置、角色/权限、课堂 ID、课堂管理数据。
- 审核工具标志、审核记录、内部实验/功能标志、调查问卷或获客来源。
- 位置/国家字段与账户创建时间：虽然某些接口版本可能返回这些值，但本项目未确认其在 Duolingo 资料页对外可见，因此不输出。
- 原始 `_achievements`、其他未被白名单覆盖的字段、无法识别的嵌套数据。

`profile` 使用“允许列表”而不是只删几个敏感字段，是为了避免 Duolingo 将来新增字段时意外进入筛选后的资料。请注意，`rawData` 不受此白名单限制；若不应接收这些内容，请不要调用单查/批查工具。若上游字段变化，需要先核对其可见性再更新本表、实现和测试。
