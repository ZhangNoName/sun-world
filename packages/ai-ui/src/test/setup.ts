import '@testing-library/jest-dom/vitest'

if (!globalThis.PointerEvent) {
  globalThis.PointerEvent = MouseEvent as typeof PointerEvent
}

// Radix positions portals and handles pointer capture in real browsers.
if (typeof HTMLElement !== 'undefined') {
  HTMLElement.prototype.scrollIntoView ??= () => undefined
  HTMLElement.prototype.hasPointerCapture ??= () => false
  HTMLElement.prototype.releasePointerCapture ??= () => undefined
  HTMLElement.prototype.setPointerCapture ??= () => undefined
  globalThis.ResizeObserver ??= class implements ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}
