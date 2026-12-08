# MCP API 与工具

## 连接方式

服务使用 Cloudflare Agents SDK 的无状态 MCP Streamable HTTP handler。远程端点为 `/mcp`；健康检查是普通 HTTP GET `/health`。JSON-RPC/MCP 结果同时包含 MCP `structuredContent` 和可读 JSON 文本，适合支持结构化工具结果的客户端，也能由其他客户端解析文本。

## 输入约束

- `username` 必须是 1–50 个 Unicode 字母、数字、点、下划线或连字符。
- 空格会先去除；邮箱、`@`、URL、斜线和查询表达式会被拒绝。
- 批量 `usernames` 需为 1–10 项，不接受大小写不同但实际重复的用户名。
- `compare_users` 要求 2–10 项。
- 每次单查最多 10 秒；每个批次最多 3 个同时进行的上游请求。
- 不提供“搜索用户名”或“按邮箱查用户”的工具。

## 工具

### `get_user_info`

输入：

```json
{"username":"Duolingo"}
```

输出形状：

```json
{
  "username": "Duolingo",
  "status": "ok",
  "profile": {
    "id": 123456,
    "username": "Duolingo",
    "name": "显示名称",
    "streak": 12,
    "totalXp": 3456,
    "courses": []
  },
  "rawData": {
    "users": [
      {
        "id": 123456,
        "username": "Duolingo",
        "name": "显示名称",
        "streak": 12,
        "totalXp": 3456,
        "email": "可能存在的字段",
        "其他上游字段": "原样保留"
      }
    ]
  }
}
```

上面仅为结构示意；实际字段取决于接口响应且不会合成缺失值。`profile` 仍只含 `DATA-FIELDS.md` 白名单字段；`rawData` 是整份可解析上游 JSON 响应，不做字段过滤或脱敏，可能包含邮箱、电话及内部/非公开字段。详情见 [`DATA-FIELDS.md`](DATA-FIELDS.md) 与 [`SECURITY.md`](SECURITY.md)。

### `get_users_info`

输入：

```json
{"usernames":["learner_one","learner_two"]}
```

输出中 `results` 与输入顺序一致；每项有 `status`：`ok`、`not_found` 或 `error`，并有该用户名查询对应的 `rawData`（无可用 JSON 响应时为 `null`）。汇总 `counts` 分别统计 `found`、`notFound` 和 `errors`。一个用户失败不会丢弃同批其他结果；批量结果中的原始数据也可能包含敏感或内部字段。

### `compare_users`

输入：

```json
{"usernames":["learner_one","learner_two"]}
```

返回查询计数、每个找到用户的 XP/打卡/当前课程/课程数、`totalXp` 与 `streak` 排名，以及未找到或出错项目。没有数值的指标不进入对应排名；并列值采用稳定排序位置，不声称竞赛排名。

### `get_user_learning_stats`

输入：`{"username":"learner_one"}`。返回 `totalXp`、连续打卡、当前课程 ID、课程数、课程 XP 和皇冠总数、课程中出现的语言代码，以及 `totalXp - courseXp`（若总 XP 缺失则为 `null`）。这是简单统计，不表示 Duolingo 的官方进度公式。

### `get_user_courses`

输入：`{"username":"learner_one"}`。返回经过字段白名单过滤的课程详情和 `courseCount`、`courseXp`、`crowns` 合计。

### `get_user_achievements`

输入：`{"username":"learner_one"}`。返回经过字段白名单过滤的成就数组和 `achievementCount`。接口可能返回空数组，或不再提供旧版成就。

## 状态与错误

- `ok`：精确匹配到用户名，并返回过滤后的资料。
- `not_found`：上游没有返回该用户名。
- `error`：请求超时、网络失败、上游限流/错误、非 JSON 或响应结构异常。

`rawData` 保存 2xx JSON 响应的完整解析结果，包括顶层响应结构与未匹配字段；它是 JSON 数据结构而非字节级原文，不含 HTTP headers，单次响应上限为 1 MiB。404、其他非 2xx、非 JSON、无效 JSON、超时或网络错误时 `rawData` 为 `null`。错误对象包含 `code` 和简洁 `message`，不会把非 2xx 错误响应体传回客户端。批量结果按项目报告错误；单用户工具在请求发生错误时会设置 MCP `isError`。
