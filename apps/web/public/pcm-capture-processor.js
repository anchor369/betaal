/**
 * AudioWorklet processor: collects raw PCM samples from the audio graph
 * and posts them to the main thread in fixed-size chunks.
 *
 * The Web Audio API calls process() with 128-sample blocks (one render quantum).
 * We accumulate those blocks and post a chunk whenever CHUNK_SIZE samples are ready.
 * The main thread resamples each chunk from the device's native sample rate to 16 kHz.
 */

const CHUNK_SIZE = 4096 // samples per chunk sent to the main thread

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this._buffer = new Float32Array(CHUNK_SIZE)
    this._writePos = 0
  }

  process(inputs) {
    const input = inputs[0]
    if (!input || input.length === 0) return true

    // Use first channel only (we convert to mono on the main thread if needed)
    const channel = input[0]
    if (!channel) return true

    let srcPos = 0
    while (srcPos < channel.length) {
      const space = CHUNK_SIZE - this._writePos
      const toCopy = Math.min(space, channel.length - srcPos)
      this._buffer.set(channel.subarray(srcPos, srcPos + toCopy), this._writePos)
      this._writePos += toCopy
      srcPos += toCopy

      if (this._writePos === CHUNK_SIZE) {
        // Transfer the buffer to avoid copying
        const out = this._buffer.buffer
        this.port.postMessage({ pcm: this._buffer }, [out])
        this._buffer = new Float32Array(CHUNK_SIZE)
        this._writePos = 0
      }
    }

    return true // keep processor alive
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor)
