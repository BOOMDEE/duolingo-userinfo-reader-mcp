# ThreeUI Community 登录 UI 评估

本 PR 在 2026-12-13 核对了 ThreeUI 官方 Community 仓库与 MIT 授权：

- [ThreeUI Community 仓库](https://github.com/MengTo/threeui)
- [MIT License](https://github.com/MengTo/threeui/blob/main/LICENSE)
- [UI 标签目录](https://threeui.com/browse/tag/ui)
- [Wireframe Forms（Community 源码入口）](https://github.com/MengTo/threeui/tree/main/src/shaders/neuform-isolated)
- [Dot Border Button（Community 源码）](https://github.com/MengTo/threeui/blob/main/src/shaders/neuform-isolated/sources/dot-border-button.html)
- [Tactile Button（Community 源码）](https://github.com/MengTo/threeui/blob/main/src/shaders/neuform-isolated/sources/nexus-tactile.html)

## 适用性结论

本页面是 VitePress/Vue 的单文件组件。上述 ThreeUI 组件在 Community 公开源码中是 React 包入口或完整 HTML/Canvas/WebGL 场景：`Wireframe Forms` 依赖 React/Three.js 运行时；`Dot Border Button` 和 `Tactile Button` 是完整 Canvas/动画演示，不是可直接挂接 Vue `button` 的无状态组件。直接复制会增加运行时、影响 SSR/静态文档构建、降低 `prefers-reduced-motion` 和键盘/屏幕阅读器可控性，并且组件本身不匹配本页面的双 OAuth 入口结构。因此本 PR **没有声称复用或复制这些组件**，也没有引入 Three.js、React、远程媒体或 Pro/Beta 源码。

本 PR 仅对现有认证 UI 做必要的结构与可访问性调整：把登录入口放入明确的访问面板，保留 VoidID（可选）与 GitHub OAuth（始终可用）入口，并明确 VoidID 不等于完整认证。现有 OAuth/PKCE、回调、token、API Key 和 REST 逻辑未改变。
