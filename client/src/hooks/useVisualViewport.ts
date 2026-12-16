import { useEffect, useState } from "react";

export interface ViewportMetrics {
  height: number;
  width: number;
  isKeyboardOpen: boolean;
  isCompactHeight: boolean;
}

/**
 * Tracks exact visible area above mobile virtual keyboards via window.visualViewport.
 * Keeps `--app-vh` bound to the live height so the 3D board, top HUD, typable word bar,
 * and all 4 Yu-Gi-Oh cards stay 100% visible even while typing on a smartphone.
 */
export function useVisualViewport(): ViewportMetrics {
  const getInitial = (): ViewportMetrics => {
    const h =
      typeof window !== "undefined"
        ? window.visualViewport?.height ?? window.innerHeight
        : 800;
    const w =
      typeof window !== "undefined"
        ? window.visualViewport?.width ?? window.innerWidth
        : 400;
    return {
      height: h,
      width: w,
      isKeyboardOpen: false,
      isCompactHeight: h < 540,
    };
  };

  const [metrics, setMetrics] = useState<ViewportMetrics>(getInitial);

  useEffect(() => {
    let baselineHeight = window.innerHeight;

    const update = () => {
      const vv = window.visualViewport;
      const height = Math.round(vv ? vv.height : window.innerHeight);
      const width = Math.round(vv ? vv.width : window.innerWidth);

      // Refresh baseline if window grows (orientation change or keyboard closed)
      if (height > baselineHeight) {
        baselineHeight = height;
      }

      const keyboardDelta = baselineHeight - height;
      const isKeyboardOpen = keyboardDelta > 110 || height < 480;
      const isCompactHeight = isKeyboardOpen || height < 560;

      document.documentElement.style.setProperty("--app-vh", `${height}px`);
      document.documentElement.dataset.kbOpen = isKeyboardOpen ? "true" : "false";

      // Guard against iOS Safari shifting the visual viewport downward when an input focuses
      if (vv && vv.offsetTop > 0) {
        window.scrollTo(0, 0);
      }

      setMetrics({
        height,
        width,
        isKeyboardOpen,
        isCompactHeight,
      });
    };

    const onOrientation = () => {
      baselineHeight = window.innerHeight;
      setTimeout(update, 120);
    };

    update();
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", onOrientation);

    return () => {
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", onOrientation);
    };
  }, []);

  return metrics;
}
