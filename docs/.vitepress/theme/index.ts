import DefaultTheme from "vitepress/theme";
import type { Theme } from "vitepress";
import ApiPlayground from "./components/ApiPlayground.vue";

const theme: Theme = {
  ...DefaultTheme,
  enhanceApp({ app }) {
    app.component("ApiPlayground", ApiPlayground);
  },
};

export default theme;
