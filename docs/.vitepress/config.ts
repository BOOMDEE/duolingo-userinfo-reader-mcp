import { defineConfig } from "vitepress";

export default defineConfig({
  title: "Duolingo Userinfo Reader MCP",
  description:
    "中文文档：通过 Cloudflare Workers MCP 读取明确提供的 Duolingo 公开资料。",
  cleanUrls: true,
  lastUpdated: true,
  themeConfig: {
    nav: [
      { text: "首页", link: "/" },
      { text: "快速开始", link: "/QUICKSTART" },
      { text: "Playground", link: "/PLAYGROUND" },
      { text: "工具 API", link: "/API" },
      { text: "OAuth 认证", link: "/AUTHENTICATION" },
      { text: "数据字段", link: "/DATA-FIELDS" },
      { text: "安全边界", link: "/SECURITY" },
      { text: "部署", link: "/DEPLOYMENT" },
    ],
    sidebar: [
      {
        text: "开始使用",
        items: [
          { text: "项目总览", link: "/" },
          { text: "快速开始", link: "/QUICKSTART" },
          { text: "REST API Playground", link: "/PLAYGROUND" },
          { text: "MCP API 与工具", link: "/API" },
          { text: "OAuth 身份认证", link: "/AUTHENTICATION" },
        ],
      },
      {
        text: "数据与边界",
        items: [
          { text: "数据字段与过滤规则", link: "/DATA-FIELDS" },
          { text: "隐私与安全", link: "/SECURITY" },
          { text: "参考资料与来源", link: "/REFERENCES" },
        ],
      },
      {
        text: "开发与部署",
        items: [
          { text: "开发、测试与排错", link: "/DEVELOPMENT" },
          { text: "GitHub Actions 部署", link: "/DEPLOYMENT" },
        ],
      },
    ],
    search: {
      provider: "local",
    },
    socialLinks: [
      {
        icon: "github",
        link: "https://github.com/BOOMDEE/duolingo-userinfo-reader-mcp",
      },
    ],
    footer: {
      message: "独立社区项目，非 Duolingo 官方产品。",
      copyright: "Copyright © 尹嘉骐 · Apache-2.0",
    },
  },
});
