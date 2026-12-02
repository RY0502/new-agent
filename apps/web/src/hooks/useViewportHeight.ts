'use client';

import { useEffect } from "react";

/**
 * Publishes the *visual* viewport as CSS variables on <html>:
 *   --app-height  visible height (shrinks when the on-screen keyboard opens)
 *   --app-top     how far iOS Safari has panned the page to reveal a focused input
 * The app shell sizes itself with these, so the composer always sits right above the
 * keyboard on iOS Safari (where 100dvh ignores the keyboard) and never scrolls away.
 */
export function useViewportHeight(): void {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    const update = () => {
      const height = vv ? vv.height : window.innerHeight;
      root.style.setProperty("--app-height", `${Math.round(height)}px`);
      root.style.setProperty("--app-top", `${Math.round(vv ? vv.offsetTop : 0)}px`);
    };
    update();
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, []);
}
