/**
 * Light/dark theme: the choice is stored in localStorage and applied as a class on <html>.
 * Dark is the default. THEME_INIT_SCRIPT runs before first paint to avoid a flash of the
 * wrong theme; applyTheme() is used by the toggle afterwards.
 */

export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "dai-theme";
export const THEME_COLORS: Record<Theme, string> = { dark: "#07070c", light: "#f4f5fa" };

/**
 * Inline <head> script (stringified): reads the saved theme and sets html class + theme-color.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(t!=="light"&&t!=="dark")t="dark";var d=document.documentElement;d.classList.remove("light","dark");d.classList.add(t);var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",t==="light"?${JSON.stringify(THEME_COLORS.light)}:${JSON.stringify(THEME_COLORS.dark)});}catch(e){document.documentElement.classList.add("dark");}})();`;

/**
 * Reads the theme currently applied to <html>.
 */
export function currentTheme(): Theme {
  return typeof document !== "undefined" && document.documentElement.classList.contains("light") ? "light" : "dark";
}

/**
 * Applies and persists a theme, cross-fading colors briefly for a smooth switch.
 */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.add("theme-transition");
  root.classList.remove("light", "dark");
  root.classList.add(theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[theme]);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* private mode: theme still applies for this visit */
  }
  window.setTimeout(() => root.classList.remove("theme-transition"), 300);
}
