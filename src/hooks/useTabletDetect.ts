import { useState, useEffect } from 'react';

export interface TabletInfo {
  isTablet: boolean;
  hasStylusSupport: boolean;
  isTouchPrimary: boolean;
  isHighRefreshRate: boolean; // 120Hz+ tablets
}

/**
 * useTabletDetect — Centralized tablet detection hook.
 * Detects stylus capability, touch-primary input, and screen class.
 * All canvas components should use this instead of duplicating UA checks.
 */
export const useTabletDetect = (): TabletInfo => {
  const [info, setInfo] = useState<TabletInfo>({
    isTablet: false,
    hasStylusSupport: false,
    isTouchPrimary: false,
    isHighRefreshRate: false,
  });

  useEffect(() => {
    const update = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      const maxDim = Math.max(width, height);
      const minDim = Math.min(width, height);

      // Tablet: min dimension >= 600px and max dimension <= 1400px
      const isTablet = minDim >= 500 && maxDim <= 1400;

      // Stylus support: multiple touch points + fine pointer indicates stylus capable
      // Apple Pencil / S Pen: pointerType 'pen' events appear
      const hasStylusSupport = navigator.maxTouchPoints > 1 &&
        window.matchMedia('(pointer: fine), (pointer: coarse)').matches;

      // Touch-primary devices
      const isTouchPrimary = window.matchMedia('(hover: none) and (pointer: coarse)').matches;

      // High refresh rate detection (120Hz iPad Pro, Samsung Tab S)
      // We can't directly measure Hz, but flag flag large tablets with touch as likely 120Hz
      const isHighRefreshRate = isTablet && navigator.maxTouchPoints > 1;

      setInfo({ isTablet, hasStylusSupport, isTouchPrimary, isHighRefreshRate });
    };

    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  return info;
};
