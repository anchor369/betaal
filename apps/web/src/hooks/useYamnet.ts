/**
 * useYamnet
 *
 * Loads YAMNet from a self-hosted model, caches it in IndexedDB via
 * tfjs's built-in `indexeddb://` IO handler so subsequent loads skip the
 * network download.
 *
 * Model source: /models/yamnet/model.json (served from public/)
 *
 * Input:  Float32Array of exactly 15 600 samples at 16 kHz  (rank-1)
 * Output: { scores: Float32Array (521), embedding: Float32Array (1024) }
 */

import { useRef, useState, useCallback, useEffect } from "react"
import * as tf from "@tensorflow/tfjs"

const YAMNET_URL = "/models/yamnet/model.json"
const IDB_CACHE_URL = "indexeddb://yamnet"

// Output node names in the YAMNet SavedModel graph
const OUT_SCORES = "Identity:0"      // shape [-1, 521]
const OUT_EMBED  = "Identity_1:0"    // shape [-1, 1024]

export type YamnetLoadState = "idle" | "loading" | "ready" | "error"

export interface YamnetResult {
  scores: Float32Array
  embedding: Float32Array
  inferenceMs: number
}

export interface UseYamnetReturn {
  loadState: YamnetLoadState
  loadProgress: number | null
  errorMessage: string | null
  inferError: string | null
  activeBackend: string | null
  loadModel: () => void
  infer: (frame: Float32Array) => YamnetResult | null
}

export function useYamnet(): UseYamnetReturn {
  const modelRef   = useRef<tf.GraphModel | null>(null)
  const loadingRef = useRef(false)

  const [loadState,     setLoadState]     = useState<YamnetLoadState>("idle")
  const [loadProgress,  setLoadProgress]  = useState<number | null>(null)
  const [errorMessage,  setErrorMessage]  = useState<string | null>(null)
  const [inferError,    setInferError]    = useState<string | null>(null)
  const [activeBackend, setActiveBackend] = useState<string | null>(null)

  const loadModel = useCallback(async () => {
    if (loadingRef.current || modelRef.current) return
    loadingRef.current = true

    setLoadState("loading")
    setLoadProgress(0)
    setErrorMessage(null)

    // Backend selection — WebGL preferred, CPU fallback
    try {
      await tf.setBackend("webgl")
      await tf.ready()
    } catch {
      try {
        await tf.setBackend("cpu")
        await tf.ready()
      } catch (cpuErr) {
        const msg = cpuErr instanceof Error ? cpuErr.message : String(cpuErr)
        setErrorMessage(`Could not initialise TF backend: ${msg}`)
        setLoadState("error")
        loadingRef.current = false
        return
      }
    }
    setActiveBackend(tf.getBackend())

    try {
      let model: tf.GraphModel | null = null

      // Try IndexedDB cache first
      try {
        model = await tf.loadGraphModel(IDB_CACHE_URL, {
          onProgress: (f) => setLoadProgress(Math.round(f * 100)),
        })
        console.log("[useYamnet] Loaded from IndexedDB cache")
      } catch {
        // Cache miss — fetch from public/
        console.log("[useYamnet] Cache miss — loading from /models/yamnet/model.json")
        model = await tf.loadGraphModel(YAMNET_URL, {
          onProgress: (f) => setLoadProgress(Math.round(f * 100)),
        })
        // Persist for next session
        try {
          await model.save(IDB_CACHE_URL)
          console.log("[useYamnet] Model saved to IndexedDB")
        } catch (saveErr) {
          console.warn("[useYamnet] Could not cache model:", saveErr)
        }
      }

      modelRef.current = model
      setLoadProgress(100)
      setLoadState("ready")
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error("[useYamnet] Model load error:", err)
      setErrorMessage(msg)
      setLoadState("error")
      loadingRef.current = false
    }
  }, [])

  const infer = useCallback((frame: Float32Array): YamnetResult | null => {
    const model = modelRef.current
    if (!model) return null

    const t0 = performance.now()

    // YAMNet waveform input is rank-1 [-1]
    const input = tf.tensor1d(frame)

    let scores    = new Float32Array(521)
    let embedding = new Float32Array(1024)

    try {
      // Request outputs by name so we get both tensors regardless of model version
      const rawOut = model.execute(input, [OUT_SCORES, OUT_EMBED])
      const outputs = Array.isArray(rawOut) ? rawOut : [rawOut]

      const scoresTensor = outputs[0]
      const embedTensor  = outputs[1]

      if (scoresTensor) {
        // Shape may be [-1, 521]; average rows if >1
        const shape = scoresTensor.shape
        if (shape.length === 2 && shape[0] != null && shape[0] > 1) {
          const avg = tf.mean(scoresTensor, 0)
          scores = new Float32Array(avg.dataSync())
          avg.dispose()
        } else {
          scores = new Float32Array(scoresTensor.dataSync())
        }
        scoresTensor.dispose()
      }

      if (embedTensor) {
        const shape = embedTensor.shape
        if (shape.length === 2 && shape[0] != null && shape[0] > 1) {
          const avg = tf.mean(embedTensor, 0)
          embedding = new Float32Array(avg.dataSync())
          avg.dispose()
        } else {
          embedding = new Float32Array(embedTensor.dataSync())
        }
        embedTensor.dispose()
      }

      setInferError(null)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error("[useYamnet] infer error:", err)
      setInferError(msg)
      return null
    } finally {
      input.dispose()
    }

    const inferenceMs = performance.now() - t0
    return { scores, embedding, inferenceMs }
  }, [])

  useEffect(() => {
    return () => {
      modelRef.current?.dispose()
      modelRef.current = null
    }
  }, [])

  return { loadState, loadProgress, errorMessage, inferError, activeBackend, loadModel, infer }
}