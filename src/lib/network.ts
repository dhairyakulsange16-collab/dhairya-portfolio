export interface NetworkHints {
  saveData: boolean;
  reducedMotion: boolean;
  effectiveType: string | undefined;
  isTouch: boolean;
}

export function getNetworkHints(): NetworkHints {
  if (typeof window === "undefined") {
    return {
      saveData: false,
      reducedMotion: false,
      effectiveType: undefined,
      isTouch: false,
    };
  }

  let saveData = false;
  let effectiveType: string | undefined;
  try {
    const conn = (navigator as unknown as {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    if (conn) {
      saveData = Boolean(conn.saveData);
      effectiveType = conn.effectiveType;
    }
    if (!saveData && window.matchMedia) {
      try {
        if (window.matchMedia("(prefers-reduced-data: reduce)").matches) {
          saveData = true;
        }
      } catch {
        // Unsupported media query
      }
    }
  } catch {
    // Ignore
  }

  let reducedMotion = false;
  try {
    reducedMotion = Boolean(
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    );
  } catch {
    // Ignore
  }

  let isTouch = false;
  try {
    isTouch = Boolean(
      window.matchMedia?.("(hover: none), (pointer: coarse)")?.matches
    );
  } catch {
    // Ignore
  }

  return { saveData, reducedMotion, effectiveType, isTouch };
}

export const HD_BASE_URL = (
  process.env.NEXT_PUBLIC_HD_BASE_URL || ""
).replace(/\/+$/, "");

export function resolveHdUrl(hdSrc?: string): string {
  if (!HD_BASE_URL || !hdSrc) return "";
  if (hdSrc.startsWith("http://") || hdSrc.startsWith("https://")) return hdSrc;
  return `${HD_BASE_URL}${hdSrc.startsWith("/") ? "" : "/"}${hdSrc}`;
}

export function shouldUseHdPlayback(): boolean {
  if (typeof window === "undefined") return false;
  const { saveData, effectiveType } = getNetworkHints();
  const wideViewport = window.innerWidth > 900;
  const goodConnection = !effectiveType || effectiveType === "4g";
  return wideViewport && goodConnection && !saveData;
}
