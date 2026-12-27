const LANG_KEY = "omp-web-site-lang";

const STRINGS = {
  zh: {
    "meta.title": "Omp Web — omp 编程智能体的浏览器界面",
    "meta.desc": "Omp Web 是 omp 编程智能体的本地浏览器界面：浏览会话、管理模型与工具、查看 diff、打开终端，全部在本地完成。",
    "lang.other": "English",
    "nav.features": "功能",
    "nav.start": "快速开始",
    "nav.github": "GitHub",
    "hero.eyebrow": "开源 · 本地优先",
    "hero.title": "给 omp 编程智能体的浏览器工作台",
    "hero.lede": "Omp Web 把终端里的编程智能体变成浏览器里的工作台：会话、文件、模型、工具和终端都在一个页面。",
    "hero.star": "去 GitHub 点 Star",
    "hero.start": "本地运行",
    "hero.note": "没有托管服务，也不需要账号——代码和会话都在你自己的电脑上。",
    "hero.cardKicker": "运行时",
    "hero.ompDesc": "omp --mode rpc · 默认",
    "hero.piDesc": "进程内 pi SDK",
    "hero.cardNote": "同一套 HTTP、API 和 SSE 接口可驱动任意一个运行时。",
    "features.title": "围绕会话的一切",
    "features.lede": "保留你已经信任的智能体循环，再给它加上一个工作台。",
    "f1.title": "会话",
    "f1.desc": "按项目分组浏览、继续、搜索、置顶和分支对话，查看运行状态和用量。",
    "f2.title": "文件与 Diff",
    "f2.desc": "查看 Git diff，预览 Markdown、图片、音频、PDF 和 DOCX，还能直接编辑文本文件。",
    "f3.title": "模型与工具",
    "f3.desc": "在顶栏切换会话模型和推理强度，为每个会话选择工具预设。",
    "f4.title": "MCP、技能与插件",
    "f4.desc": "直接管理 MCP 服务器、技能、子代理和插件，读写运行时自己的配置。",
    "f5.title": "内置终端",
    "f5.desc": "在项目目录里打开 shell，不用离开当前对话。",
    "f6.title": "本地、私密",
    "f6.desc": "运行在你的电脑上，使用自己的 agent 目录，离线也能继续工作。",
    "start.title": "一分钟跑起来",
    "start.lede": "需要 Node.js 22.19+，以及 PATH 里的 omp 可执行文件。",
    "start.copy": "复制",
    "start.copied": "已复制",
    "start.note": "然后打开 http://127.0.0.1:30141。去掉 PI_WEB_AGENT_RUNTIME 即可切换到 pi 运行时。",
    "footer.note": "Omp Web · MIT 许可证开源项目",
    "footer.github": "GitHub",
    "footer.license": "MIT 许可证",
  },
};

const $ = (selector) => document.querySelector(selector);
const textNodes = [...document.querySelectorAll("[data-i18n]")];
const description = $('meta[name="description"]');
const title = document.title;
const descriptionEn = description.content;
const toggle = $(".lang-toggle");

for (const node of textNodes) node.dataset.en = node.textContent;
let lang = "en";

function t(key) {
  return STRINGS[lang]?.[key] ?? null;
}

function preferredLanguage() {
  try {
    const stored = localStorage.getItem(LANG_KEY);
    if (stored === "en" || stored === "zh") return stored;
  } catch {
    // Storage can be unavailable (private windows, blocked cookies).
  }
  return (navigator.languages || [navigator.language]).some((tag) => /^zh\b/i.test(tag || "")) ? "zh" : "en";
}

function applyLanguage(next) {
  lang = next;
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  for (const node of textNodes) {
    const key = node.getAttribute("data-i18n");
    node.textContent = lang === "en" ? node.dataset.en : (key ? t(key) : null) ?? node.dataset.en;
  }
  document.title = lang === "en" ? title : t("meta.title") ?? title;
  description.content = lang === "en" ? descriptionEn : t("meta.desc") ?? descriptionEn;
  toggle.textContent = t("lang.other") ?? "中文";
  toggle.hidden = false;
}

toggle.addEventListener("click", () => {
  const next = lang === "en" ? "zh" : "en";
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch {
    // Not remembered; the switch still applies to this visit.
  }
  applyLanguage(next);
});

for (const button of document.querySelectorAll("[data-copy-target]")) {
  button.addEventListener("click", async () => {
    const source = document.getElementById(button.dataset.copyTarget);
    if (!source) return;
    try {
      await navigator.clipboard.writeText(source.textContent);
    } catch {
      return;
    }
    button.textContent = t("start.copied") ?? "Copied";
    setTimeout(() => {
      button.textContent = lang === "en" ? button.dataset.en : t("start.copy") ?? button.dataset.en;
    }, 1500);
  });
}

applyLanguage(preferredLanguage());
