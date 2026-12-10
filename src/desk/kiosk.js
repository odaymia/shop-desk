/* A screen that is left running on a wall or a bench: full screen, awake,
   and not easy to knock out of place. Used by the locked bay display.

   What a web page can do, it does here: ask the browser for full screen
   (which browsers only allow from a tap, so the first touch after a reload
   does it), keep the display from sleeping, and turn off the long-press
   menu. What it can't do is stop the tablet's own Home button or app
   switcher; that is Guided Access on an iPad and app pinning on Android. */
import { useEffect } from "react";

/* Opened from the Home Screen icon there are no browser bars to hide. */
export const isInstalledApp = () => {
  try {
    return window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: fullscreen)").matches || window.navigator.standalone === true;
  } catch {
    return false;
  }
};
export const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
export const canFullscreen = () => {
  const el = document.documentElement;
  return !!(el.requestFullscreen || el.webkitRequestFullscreen);
};

/* Only works inside a tap or a key press; anywhere else the browser says no,
   and that is fine: the next tap asks again. */
export function enterFullscreen() {
  const el = document.documentElement;
  try {
    const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: "hide" }) : el.webkitRequestFullscreen ? el.webkitRequestFullscreen() : null;
    if (p && p.catch) p.catch(() => {});
  } catch {
    /* not allowed right now */
  }
}
export function leaveFullscreen() {
  try {
    if (!isFullscreen()) return;
    const p = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen ? document.webkitExitFullscreen() : null;
    if (p && p.catch) p.catch(() => {});
  } catch {
    /* already out */
  }
}

/* Keep the display on while `on`. The browser drops the lock whenever the
   page is hidden, so it is taken again each time the page comes back. */
export function useAwake(on) {
  useEffect(() => {
    if (!on || !navigator.wakeLock) return undefined;
    let lock = null;
    let gone = false;
    const take = () => {
      if (gone || document.visibilityState !== "visible") return;
      navigator.wakeLock
        .request("screen")
        .then((l) => {
          if (gone) l.release().catch(() => {});
          else lock = l;
        })
        .catch(() => {});
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", take);
      if (lock) lock.release().catch(() => {});
    };
  }, [on]);
}

/* While `on`: any touch puts the page back in full screen if it fell out
   (a reload, a swipe, a rotated tablet), and the long-press menu is off. */
export function useKioskScreen(on) {
  useEffect(() => {
    if (!on) return undefined;
    const back = () => {
      if (!isInstalledApp() && canFullscreen() && !isFullscreen()) enterFullscreen();
    };
    const noMenu = (e) => e.preventDefault();
    document.addEventListener("pointerdown", back, true);
    document.addEventListener("contextmenu", noMenu);
    return () => {
      document.removeEventListener("pointerdown", back, true);
      document.removeEventListener("contextmenu", noMenu);
    };
  }, [on]);
}
