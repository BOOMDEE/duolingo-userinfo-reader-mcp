# 数据字段与过滤规则

## 数据源

只向固定主机发送 `GET https://www.duolingo.com/2017-06-30/users?username={username}`。用户名通过 URL 参数编码传递。服务不会接受可自定义 URL、主机、查询参数或 HTTP 方法。

当前看到的上游响应是一个 `users` 数组。服务只取用户名与请求值大小写不敏感匹配的资料对象，并且只复制下表列出的字段。未知字段默认丢弃，而不是原样透传。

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

## 有意排除的数据

包括但不限于：

- 邮箱及邮箱验证状态；电话及电话是否已绑定；密码、Cookie、访问令牌及其他认证信息。
- 社交账号绑定状态、隐私配置、角色/权限、课堂 ID、课堂管理数据。
- 审核工具标志、审核记录、内部实验/功能标志、调查问卷或获客来源。
- 位置/国家字段与账户创建时间：虽然某些接口版本可能返回这些值，但本项目未确认其在 Duolingo 资料页对外可见，因此不输出。
- 原始 `_achievements`、其他未被白名单覆盖的字段、无法识别的嵌套数据。

这里使用“允许列表”而不是只删几个敏感字段，是为了避免 Duolingo 将来新增字段时意外将它们带给 MCP 客户端。若上游字段变化，需要先核对其可见性再更新本表、实现和测试。
