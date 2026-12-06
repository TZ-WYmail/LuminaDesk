export { version as appVersion } from "../../package.json";

export const appEnvironment = import.meta.env.VITE_APP_ENV ?? "development";
export const appLabel = import.meta.env.VITE_APP_LABEL ?? "";
export const ghostShortcut = {
  development: "Alt+Shift+D",
  staging: "Alt+Shift+S",
  production: "Alt+Shift+G",
}[appEnvironment];
export const ghostShortcutCode = `Key${ghostShortcut.slice(-1)}`;

export function withBuildLabel(title: string): string {
  return appLabel ? `${title} · ${appLabel}` : title;
}
