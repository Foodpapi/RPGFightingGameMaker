/* A jsdom "browser" harness shared by the runtime tests. Canvas is stubbed,
   Web Audio is stubbed and requestAnimationFrame is backed by timers. */

import { JSDOM } from 'jsdom';

/* A jsdom "browser" is enough to run the whole playtest stack: canvas is
   stubbed, audio silently no-ops, and input is synthesized with key events. */

export function stubCanvas(dom: JSDOM): void {
  const win = dom.window as unknown as Window & typeof globalThis;
  const ctx = new Proxy({}, {
    get: (_target, prop) => {
      if (prop === 'canvas') return undefined;
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient' || prop === 'createPattern') {
        return () => ({ addColorStop: () => {} });
      }
      if (prop === 'getImageData') return (x: number, y: number, w = 1, h = 1) => ({ data: new Uint8ClampedArray(Math.max(4, w * h * 4)) });
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'save' || prop === 'restore') return () => {};
      return () => {};
    },
    set: () => true,
  });
  win.HTMLCanvasElement.prototype.getContext = function getContext(this: HTMLCanvasElement, kind: string) {
    if (kind === '2d') return ctx as unknown as CanvasRenderingContext2D;
    return null;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  // jsdom has no layout engine; give the canvas natural dimensions.
  Object.defineProperty(win.HTMLCanvasElement.prototype, 'width', {
    get() { return 960; }, set() {}, configurable: true,
  });
  Object.defineProperty(win.HTMLCanvasElement.prototype, 'height', {
    get() { return 540; }, set() {}, configurable: true,
  });
}

export function installDom(): JSDOM {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    pretendToBeVisual: true,
    url: 'https://playtest.local/',
  });
  const win = dom.window as unknown as Window & typeof globalThis;
  stubCanvas(dom);
  const param = (): Record<string, unknown> => ({
    value: 0,
    setValueAtTime() {}, cancelScheduledValues() {}, linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {}, setTargetAtTime() {}, setValueCurveAtTime() {},
  });
  const node = (): Record<string, unknown> => ({ connect() {}, disconnect() {} });
  (win as unknown as { AudioContext: unknown }).AudioContext = class {
    state = 'running';
    currentTime = 0;
    destination = {};
    createGain() { return { ...node(), gain: param() }; }
    createOscillator() { return { ...node(), type: 'sine', frequency: param(), detune: param(), start() {}, stop() {}, onended: null }; }
    createBuffer() { return { getChannelData: () => new Float32Array(8) }; }
    createBufferSource() { return { ...node(), buffer: null, playbackRate: param(), start() {}, stop() {} }; }
    createBiquadFilter() { return { ...node(), type: 'lowpass', frequency: param(), Q: param() }; }
    createDynamicsCompressor() { return node(); }
    createConvolver() { return { ...node(), buffer: null }; }
    createStereoPanner() { return { ...node(), pan: param() }; }
    createWaveShaper() { return node(); }
    createDelay() { return { ...node(), delayTime: param() }; }
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
  };
  const globals: Record<string, unknown> = {
    window: win,
    document: win.document,
    Image: win.Image,
    navigator: win.navigator,
    HTMLElement: win.HTMLElement,
    HTMLCanvasElement: win.HTMLCanvasElement,
    HTMLImageElement: win.HTMLImageElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLTextAreaElement: win.HTMLTextAreaElement,
    Node: win.Node,
    Event: win.Event,
    KeyboardEvent: win.KeyboardEvent,
    MouseEvent: win.MouseEvent,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage,
    requestAnimationFrame: (cb: FrameRequestCallback) => win.setTimeout(() => cb(performance.now()), 16) as unknown as number,
    cancelAnimationFrame: (id: number) => win.clearTimeout(id),
    getComputedStyle: win.getComputedStyle.bind(win),
    confirm: () => true,
    performance,
    location: win.location,
  };
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  (win as unknown as { requestAnimationFrame: typeof requestAnimationFrame }).requestAnimationFrame =
    globals.requestAnimationFrame as typeof requestAnimationFrame;
  return dom;
}


/* -------------------------------------------------------------------------
   Web Audio for tests. `installDom` above installs a silent stub, which is
   enough for the procedural cues. Character samples go through
   `decodeAudioData` + `fetch(dataURL)`, so the stub is extended with both:
   jsdom's fetch does not understand data URLs, and decoding is asynchronous.
   ------------------------------------------------------------------------- */

interface FakeBuffer { duration: number; sampleRate: number; length: number }

/** Give the window a `fetch` that resolves data URLs into bytes. */
export function stubFetch(dom: JSDOM): { requests: string[] } {
  const win = dom.window as unknown as Window & typeof globalThis;
  const requests: string[] = [];
  const fetchImpl = async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input);
    requests.push(url);
    const comma = url.indexOf(',');
    if (url.startsWith('data:') && comma > 0) {
      const binary = Buffer.from(url.slice(comma + 1), 'base64');
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength),
      } as unknown as Response;
    }
    return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response;
  };
  Object.defineProperty(win, 'fetch', { value: fetchImpl, writable: true, configurable: true });
  Object.defineProperty(globalThis, 'fetch', { value: fetchImpl, writable: true, configurable: true });
  return { requests };
}

/** Record every buffer source that gets started. */
export function stubSamplePlayback(dom: JSDOM): { played: FakeBuffer[] } {
  const win = dom.window as unknown as Window & typeof globalThis;
  const played: FakeBuffer[] = [];
  const Ctor = (win as unknown as { AudioContext: { prototype: Record<string, unknown> } }).AudioContext;
  const proto = Ctor.prototype as unknown as Record<string, unknown>;
  proto.decodeAudioData = (bytes: ArrayBuffer) => Promise.resolve({
    duration: bytes.byteLength / 16000,
    sampleRate: 8000,
    length: bytes.byteLength,
  } as unknown as AudioBuffer);
  const original = proto.createBufferSource as () => Record<string, unknown>;
  proto.createBufferSource = function createBufferSource(this: unknown) {
    const source = original.call(this) as Record<string, unknown> & { buffer: FakeBuffer | null };
    source.buffer = null;
    return {
      ...source,
      get buffer() { return source.buffer; },
      set buffer(value: FakeBuffer | null) { source.buffer = value; },
      start() { if (source.buffer) played.push(source.buffer); },
    };
  };
  return { played };
}
