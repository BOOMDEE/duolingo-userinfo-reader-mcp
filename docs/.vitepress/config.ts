import { defineConfig } from "vitepress";

export default defineConfig({
  title: "Duolingo Userinfo Reader MCP",
  description:
    "MCP tools and documentation for reading public Duolingo profiles through the 2017-06-30 endpoint.",
  cleanUrls: true,
  lastUpdated: true,
  themeConfig: {
    nav: [
      { text: "总览", link: "/" },
      { text: "工具 API", link: "/API" },
      { text: "OAuth 认证", link: "/AUTHENTICATION" },
      { text: "数据字段", link: "/DATA-FIELDS" },
      { text: "安全边界", link: "/SECURITY" },
      { text: "部署", link: "/DEPLOYMENT" },
    ],
    sidebar: [
      {
        text: "项目指南",
        items: [
          { text: "项目总览", link: "/" },
          { text: "MCP API 与工具", link: "/API" },
          { text: "OAuth 身份认证", link: "/AUTHENTICATION" },
          { text: "数据字段与过滤规则", link: "/DATA-FIELDS" },
          { text: "参考资料与来源", link: "/REFERENCES" },
        ],
      },
      {
        text: "开发与运营",
        items: [
          { text: "隐私与安全", link: "/SECURITY" },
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
