'use client';

import { useEffect } from 'react';

const WEBKIT_GESTURE_EVENTS = ['gesturestart', 'gesturechange', 'gestureend'] as const;

export function isTouchViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0) return true;
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(pointer: coarse)').matches
    : false;
}

/**
 * Prevents iOS Safari / WebKit pinch-to-zoom gestures on touch devices where
 * `user-scalable=no` in the viewport meta tag alone is ignored.
 */
export function MobileZoomLock() {
  useEffect(() => {
    if (!isTouchViewport()) return;

    const preventGestureZoom = (event: Event) => {
      event.preventDefault();
    };

    for (const eventName of WEBKIT_GESTURE_EVENTS) {
      document.addEventListener(eventName, preventGestureZoom, { passive: false });
    }

    return () => {
      for (const eventName of WEBKIT_GESTURE_EVENTS) {
        document.removeEventListener(eventName, preventGestureZoom);
      }
    };
  }, []);

  return null;
}
