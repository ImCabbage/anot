const rejectPlatform = (feature) => async () => {
  throw new Error(feature + ' is not supported on this platform.')
}

// This adapter keeps the app loadable on Linux/Windows. A future adapter implements the same object.
export function createUnsupportedPlatform({ platform }) {
  return {
    id: platform,
    supported: false,
    capabilities: { popup: false, locator: false },
    selection: {
      opening: false,
      show: rejectPlatform('The selection popup'),
      send() {},
      hide() {},
      suppress() {},
      watch: async () => {},
      readSelection: rejectPlatform('Reading a selection'),
      dispose: async () => {}
    },
    locator: {
      check: async () => ({ accessibility: false }),
      currentTitle: async () => null,
      locate: rejectPlatform('Locating source text'),
      dispose: async () => {}
    },
    setup: {
      specifications: [],
      probe: async () => ({}),
      open: rejectPlatform('Opening platform setup')
    }
  }
}
