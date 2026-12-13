# ThreeUI Community 登录 UI 评估与复用记录

本 PR 复核并实际复用了 ThreeUI 官方 Community 的 Dot Border Button 源码：

- [ThreeUI Community 仓库](https://github.com/MengTo/threeui)
- [MIT License](https://github.com/MengTo/threeui/blob/main/LICENSE)
- [UI 标签目录](https://threeui.com/browse/tag/ui)
- [Dot Border Button 官方源码](https://github.com/MengTo/threeui/blob/main/src/shaders/neuform-isolated/sources/dot-border-button.html)

## 适用性结论

候选源码虽然位于 ThreeUI 的 shader/neuform 目录，但这个组件本身是独立 DOM/CSS：外层相对定位包装器、四条装饰线、四个装饰点，以及一个原生 `<button>`；动效只使用 CSS `:has()`、渐变和 keyframes，不依赖 React、Three.js、Canvas 或远程资源。因此它可以安全适配到本项目的 Vue/VitePress SFC。

`docs/.vitepress/theme/components/ThreeUiDotBorderButton.vue` 保留了上述结构和 Dot Border Button 动效，并做了与宿主环境必要的适配：

- 用 Vue slot 和 props 接入原生 `<button>`，保留键盘、焦点、禁用状态及屏幕阅读器语义；装饰节点使用 `aria-hidden="true"`。
- 使用 scoped CSS 和 VitePress CSS 变量，避免全局 `.btn`、`.line`、`.dot` 样式污染文档站；未引入 Tailwind、React、Three.js 或 Pro/Beta 代码。
- 保留 `prefers-reduced-motion: reduce`，并对 `:disabled`、`:focus-visible` 提供明确行为。
- 使用 `color-mix()` 仅用于颜色混合；不改变 DOM 事件的认证行为。

适配后，`ApiPlayground.vue` 的两个既有入口均使用该组件：可选的“使用 VoidID”和始终可用的“继续使用 GitHub”。它们原有的 `v-if` 条件、禁用状态与 `@click` 处理函数保持不变；VoidID 仍是可选身份验证入口，GitHub OAuth 仍负责本服务 API Key 管理。没有改变 OAuth/PKCE、回调、token、API Key 或 REST 逻辑。

## MIT 归属

适配组件文件顶部保留了 ThreeUI Community Dot Border Button 的来源、MIT 许可证和版权归属（Copyright (c) 2026 Meng To）。本项目整体仍按仓库根目录的 Apache-2.0 发布；该第三方适配文件同时受其保留的 MIT 归属和许可通知约束。
