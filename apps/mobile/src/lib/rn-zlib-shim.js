// bwip-js/react-native imports `react-zlib-js` only to DEFLATE PNG image data
// (createDeflate + two constants). That package's React Native bundle also
// ships Brotli/Zstd code which, at load time, parses Function.prototype.toString
// output. Hermes does not return source text, so the bundle throws
// "Cannot read property 'slice' of null" and the Print Labels route never loads.
// metro.config.js redirects the import here: the same deflate, done with pako
// (a dependency of react-zlib-js, so it is always installed alongside it).
const pako = require('pako');
const { Buffer } = require('buffer');

module.exports = {
  Z_DEFAULT_COMPRESSION: -1,
  Z_DEFAULT_STRATEGY: 0,

  /** Minimal stand-in for zlib.createDeflate(): on('data' | 'end' | 'error') + end(buffer). */
  createDeflate(options) {
    const handlers = {};
    return {
      on(event, handler) {
        handlers[event] = handler;
        return this;
      },
      end(data) {
        try {
          const out = pako.deflate(data, {
            level: options?.level ?? -1,
            strategy: options?.strategy ?? 0,
          });
          handlers.data?.(Buffer.from(out));
          handlers.end?.();
        } catch (error) {
          handlers.error?.(error);
        }
      },
    };
  },
};
