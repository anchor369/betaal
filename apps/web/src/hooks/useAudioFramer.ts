/**
 * useAudioFramer
 *
 * Connects to an existing AudioContext + MediaStreamSource and:
 *   1. Loads the PcmCaptureProcessor AudioWorklet
 *   2. Resamples each raw chunk from the device's native sample rate to 16 kHz mono
 *      using OfflineAudioContext
 *   3. Accumulates samples into a ring buffer and emits 15600-sample frames
 *      (0.975 s at 16 kHz) every 8000 samples (0.5 s hop)
 *
 * Frame parameters:
 *   TARGET_SR   = 16 000 Hz
 *   FRAME_SIZE  = 15 600 samples  (16000 × 0.975 s)
 *   HOP_SIZE    =  8 000 samples  (16000 × 0.5 s)
 */

import { useRef, useCallback } from 'react'

const TARGET_SR = 16_000
const FRAME_SIZE = 15_600 // 16000 * 0.975
const HOP_SIZE = 8_000   // 16000 * 0.5
const WORKLET_URL = '/pcm-capture-processor.js'

export type OnFrameCallback = (frame: Float32Array) => void

export interface AudioFramerHandle {
  /** Call after getUserMedia + AudioContext are set up. */
  start: (ctx: AudioContext, source: MediaStreamAudioSourceNode) => Promise<void>
  /** Tear down worklet and clear ring buffer. */
  stop: () => void
}

export function useAudioFramer(onFrame: OnFrameCallback): AudioFramerHandle {
  const workletNodeRef = useRef<AudioWorkletNode | null>(null)
  // Ring buffer large enough for one frame + one hop of overshoot
  const ringRef = useRef<Float32Array>(new Float32Array(FRAME_SIZE + HOP_SIZE))
  const writeRef = useRef(0) // number of valid samples in ringRef

  /**
   * Resample a mono Float32Array from `fromRate` to TARGET_SR using
   * OfflineAudioContext, which performs high-quality sample-rate conversion.
   */
  const resampleChunk = useCallback(
    async (pcm: Float32Array, fromRate: number): Promise<Float32Array> => {
      // Number of output frames the OfflineAudioContext should produce
      const outputLength = Math.ceil((pcm.length / fromRate) * TARGET_SR)

      const offline = new OfflineAudioContext(
        1,            // mono
        outputLength,
        TARGET_SR,
      )

      const buf = offline.createBuffer(1, pcm.length, fromRate)
      // Ensure we have a plain ArrayBuffer-backed Float32Array (TS strict check)
      const pcmCopy = new Float32Array(pcm)
      buf.copyToChannel(pcmCopy, 0)

      const bufSrc = offline.createBufferSource()
      bufSrc.buffer = buf
      bufSrc.connect(offline.destination)
      bufSrc.start(0)

      const rendered = await offline.startRendering()
      return rendered.getChannelData(0)
    },
    [],
  )

  const handleChunk = useCallback(
    async (pcm: Float32Array, nativeSR: number) => {
      const resampled = await resampleChunk(pcm, nativeSR)

      // Append resampled samples to ring buffer; grow it if needed
      let ring = ringRef.current
      const needed = writeRef.current + resampled.length
      if (needed > ring.length) {
        const bigger = new Float32Array(needed * 2)
        bigger.set(ring.subarray(0, writeRef.current))
        ring = bigger
        ringRef.current = ring
      }
      ring.set(resampled, writeRef.current)
      writeRef.current += resampled.length

      // Emit frames while we have enough samples
      while (writeRef.current >= FRAME_SIZE) {
        const frame = ring.slice(0, FRAME_SIZE)
        onFrame(frame)

        // Shift ring buffer left by HOP_SIZE
        const remaining = writeRef.current - HOP_SIZE
        if (remaining > 0) {
          ring.copyWithin(0, HOP_SIZE, writeRef.current)
        }
        writeRef.current = Math.max(0, remaining)
      }
    },
    [resampleChunk, onFrame],
  )

  const start = useCallback(
    async (ctx: AudioContext, source: MediaStreamAudioSourceNode) => {
      // Load the worklet module (idempotent if called twice)
      await ctx.audioWorklet.addModule(WORKLET_URL)

      const workletNode = new AudioWorkletNode(ctx, 'pcm-capture-processor')
      workletNodeRef.current = workletNode

      const nativeSR = ctx.sampleRate

      workletNode.port.onmessage = (ev: MessageEvent<{ pcm: Float32Array }>) => {
        // Fire-and-forget; order is preserved per chunk
        void handleChunk(ev.data.pcm, nativeSR)
      }

      source.connect(workletNode)
      // Do NOT connect workletNode to destination — we never want audio playback
    },
    [handleChunk],
  )

  const stop = useCallback(() => {
    if (workletNodeRef.current) {
      workletNodeRef.current.disconnect()
      workletNodeRef.current.port.onmessage = null
      workletNodeRef.current = null
    }
    ringRef.current = new Float32Array(FRAME_SIZE + HOP_SIZE)
    writeRef.current = 0
  }, [])

  return { start, stop }
}
