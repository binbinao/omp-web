import { currentDemoLocale } from "./locale";

/** Message for actions that need a real Omp Web server. */
export function demoOnlyMessage(): string {
  return currentDemoLocale() === "zh"
    ? "这是静态演示，此操作需要真实的 Omp Web 服务。运行 npx @binbinao/omp-web@latest 即可完整体验。"
    : "This is a static demo, so this action needs a real Omp Web server. Run npx @binbinao/omp-web@latest to try it for real.";
}
