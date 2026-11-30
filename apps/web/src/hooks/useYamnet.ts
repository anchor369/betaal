/**
 * useYamnet
 *
 * Loads YAMNet from TFHub as a tfjs GraphModel, caches it in IndexedDB via
 * tfjs's built-in `indexeddb://` IO handler so subsequent page loads skip the
 * network download.
 *
 * Model source:
 *   https://tfhub.dev/google/tfjs-model/yamnet/tfjs/1/default/1
 *
 * Input:  Float32Array of exactly 15 600 samples at 16 kHz
 * Output: { scores: Float32Array (521 classes), embedding: Float32Array (1024-d) }
 *
 * Load states:
 *   'idle'     – not started
 *   'loading'  – fetching from network or reading from IndexedDB
 *   'ready'    – model is usable
 *   'error'    – load failed
 */

import { useRef, useState, useCallback, useEffect } from 'react'
import * as tf from '@tensorflow/tfjs'

const YAMNET_URL =
  'https://tfhub.dev/google/tfjs-model/yamnet/tfjs/1/default/1'
// IndexedDB URI used by tfjs's built-in browser storage handler
const IDB_CACHE_URL = 'indexeddb://yamnet-v1'

export type YamnetLoadState = 'idle' | 'loading' | 'ready' | 'error'

export interface YamnetResult {
  /** 521-element softmax class scores */
  scores: Float32Array
  /** 1024-element audio embedding */
  embedding: Float32Array
  /** Inference wall-clock time in ms */
  inferenceMs: number
}

export interface UseYamnetReturn {
  loadState: YamnetLoadState
  /** 0–100 during loading, null otherwise */
  loadProgress: number | null
  errorMessage: string | null
  /**
   * Trigger model load. Safe to call multiple times; subsequent calls are no-ops
   * if loading has already started.
   */
  loadModel: () => void
  /**
   * Run one inference pass. Returns null if the model is not ready yet.
   * The returned Float32Arrays are copies — the underlying tensors are disposed.
   */
  infer: (frame: Float32Array) => YamnetResult | null
}

export function useYamnet(): UseYamnetReturn {
  const modelRef = useRef<tf.GraphModel | null>(null)
  const loadingRef = useRef(false)

  const [loadState, setLoadState] = useState<YamnetLoadState>('idle')
  const [loadProgress, setLoadProgress] = useState<number | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const loadModel = useCallback(async () => {
    if (loadingRef.current || modelRef.current) return
    loadingRef.current = true

    setLoadState('loading')
    setLoadProgress(0)
    setErrorMessage(null)

    // Ensure WebGL backend is set up
    await tf.setBackend('webgl')
    await tf.ready()

    try {
      // Try IndexedDB cache first (skips network on repeat visits)
      let model: tf.GraphModel | null = null

      try {
        model = await tf.loadGraphModel(IDB_CACHE_URL, {
          onProgress: (fraction) => {
            setLoadProgress(Math.round(fraction * 100))
          },
        })
        console.log('[useYamnet] Loaded from IndexedDB cache')
      } catch {
        // Not in cache — download from TFHub
        console.log('[useYamnet] Cache miss — downloading from TFHub')
        model = await tf.loadGraphModel(YAMNET_URL, {
          fromTFHub: true,
          onProgress: (fraction) => {
            setLoadProgress(Math.round(fraction * 100))
          },
        })

        // Persist to IndexedDB for next time
        try {
          await model.save(IDB_CACHE_URL)
          console.log('[useYamnet] Model saved to IndexedDB cache')
        } catch (saveErr) {
          // Non-fatal: caching failed, model still works this session
          console.warn('[useYamnet] Could not save model to IndexedDB:', saveErr)
        }
      }

      modelRef.current = model
      setLoadProgress(100)
      setLoadState('ready')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error('[useYamnet] Model load error:', err)
      setErrorMessage(msg)
      setLoadState('error')
      loadingRef.current = false
    }
  }, [])

  const infer = useCallback((frame: Float32Array): YamnetResult | null => {
    const model = modelRef.current
    if (!model) return null

    const t0 = performance.now()

    // YAMNet expects shape [1, 15600] — a batch of one waveform segment
    const input = tf.tensor2d(Array.from(frame), [1, frame.length], 'float32')

    let scores: Float32Array = new Float32Array(521)
    let embedding: Float32Array = new Float32Array(1024)

    try {
      // Execute the model; YAMNet returns [scores, embeddings, ...] or a named map
      const output = model.execute(input)

      if (Array.isArray(output)) {
        // output[0] = scores (521), output[1] = embeddings (1024)
        const rawScores = output[0]?.dataSync()
        const rawEmbedding = output[1]?.dataSync()
        if (rawScores) scores = new Float32Array(rawScores)
        if (rawEmbedding) embedding = new Float32Array(rawEmbedding)
        output.forEach((t) => t.dispose())
      } else {
        // Single tensor fallback
        const rawScores = output.dataSync()
        scores = new Float32Array(rawScores)
        output.dispose()
      }
    } finally {
      input.dispose()
    }

    const inferenceMs = performance.now() - t0
    return { scores, embedding, inferenceMs }
  }, [])

  // Dispose model on unmount
  useEffect(() => {
    return () => {
      modelRef.current?.dispose()
      modelRef.current = null
    }
  }, [])

  return { loadState, loadProgress, errorMessage, loadModel, infer }
}
