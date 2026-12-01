/**
 * useAudioFramer
 *
 * Connects to an existing AudioContext + MediaStreamSource and:
 *   1. Loads the PcmCaptureProcessor AudioWorklet
 *   2. Connects worklet ? GainNode(0) ? destination so Chrome always runs the worklet
 *   3. If ctx.sampleRate === 16000, uses raw samples directly (no resampling)
 *      Otherwise applies a synchronous stateful linear resampler between chunks
 *   4. Accumulates 16 kHz samples into a ring buffer and emits 15600-sample frames
 *      (0.975 s) every 8000 samples (0.5 s hop)
 */

import { useRef, useCallback } from "react"
import { resampleLinear } from "@betaal/core"

const TARGET_SR  = 16_000
const FRAME_SIZE = 15_600  // 16000 � 0.975 s
const HOP_SIZE   =  8_000  // 16000 � 0.5 s
const WORKLET_URL = "/pcm-capture-processor.js"

export type OnFrameCallback = (frame: Float32Array) => void

export interface AudioFramerHandle {
  start: (ctx: AudioContext, source: MediaStreamAudioSourceNode) => Promise<void>
  stop: () => void
}

export function useAudioFramer(onFrame: OnFrameCallback): AudioFramerHandle {
  const workletNodeRef  = useRef<AudioWorkletNode | null>(null)
  const gainNodeRef     = useRef<GainNode | null>(null)
  const ringRef         = useRef<Float32Array>(new Float32Array(FRAME_SIZE + HOP_SIZE))
  const writeRef        = useRef(0)

  // Resampler state � persists across chunks
  const nativeSRRef   = useRef(TARGET_SR)
  const fracOffsetRef = useRef(0)  // how many native samples are "owed" into the next chunk [0, ratio)
  const prevTailRef   = useRef(0)

  const handleChunk = useCallback((raw: Float32Array) => {
    let resampled: Float32Array
    if (nativeSRRef.current === TARGET_SR) {
      resampled = raw
    } else {
      const result = resampleLinear(raw, nativeSRRef.current / TARGET_SR, fracOffsetRef.current, prevTailRef.current)
      fracOffsetRef.current = result.frac
      prevTailRef.current = result.tail
      resampled = result.out
    }

    // Grow ring buffer if needed
    let ring   = ringRef.current
    const needed = writeRef.current + resampled.length
    if (needed > ring.length) {
      const bigger = new Float32Array(needed * 2)
      bigger.set(ring.subarray(0, writeRef.current))
      ring = bigger
      ringRef.current = ring
    }

    ring.set(resampled, writeRef.current)
    writeRef.current += resampled.length

    // Emit complete frames
    while (writeRef.current >= FRAME_SIZE) {
      onFrame(ring.slice(0, FRAME_SIZE))
      const remaining = writeRef.current - HOP_SIZE
      if (remaining > 0) ring.copyWithin(0, HOP_SIZE, writeRef.current)
      writeRef.current = Math.max(0, remaining)
    }
  }, [onFrame])

  const start = useCallback(async (ctx: AudioContext, source: MediaStreamAudioSourceNode) => {
    nativeSRRef.current   = ctx.sampleRate
    fracOffsetRef.current = 0

    await ctx.audioWorklet.addModule(WORKLET_URL)

    const workletNode = new AudioWorkletNode(ctx, "pcm-capture-processor")
    workletNodeRef.current = workletNode

    // Silent gain node � keeps Chrome from suspending the worklet when
    // there is no audible output on the graph
    const silentGain = ctx.createGain()
    silentGain.gain.value = 0
    gainNodeRef.current = silentGain

    source.connect(workletNode)
    workletNode.connect(silentGain)
    silentGain.connect(ctx.destination)

    workletNode.port.onmessage = (ev: MessageEvent<{ pcm: Float32Array }>) => {
      handleChunk(ev.data.pcm)
    }
  }, [handleChunk])

  const stop = useCallback(() => {
    if (workletNodeRef.current) {
      workletNodeRef.current.disconnect()
      workletNodeRef.current.port.onmessage = null
      workletNodeRef.current = null
    }
    gainNodeRef.current?.disconnect()
    gainNodeRef.current = null
    ringRef.current  = new Float32Array(FRAME_SIZE + HOP_SIZE)
    writeRef.current = 0
    fracOffsetRef.current = 0
    prevTailRef.current = 0
  }, [])

  return { start, stop }
}