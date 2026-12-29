// jsdom draws nothing, so it leaves these out; Lurt measures with them.
if (typeof window !== 'undefined' && !('ResizeObserver' in window)) {
  class ResizeObserverStub implements ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.assign(globalThis, { ResizeObserver: ResizeObserverStub });
}
