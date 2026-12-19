import type { ModelAsset } from './download'

export const WHISPER = {
  encoder: 'sherpa-onnx-whisper-tiny.en/tiny.en-encoder.int8.onnx',
  decoder: 'sherpa-onnx-whisper-tiny.en/tiny.en-decoder.int8.onnx',
  tokens: 'sherpa-onnx-whisper-tiny.en/tiny.en-tokens.txt'
}

export const KOKORO = {
  model: 'kokoro-en-v0_19/model.onnx',
  voices: 'kokoro-en-v0_19/voices.bin',
  tokens: 'kokoro-en-v0_19/tokens.txt',
  lexicon: 'lexicon-en-us.txt',
  rules: 'english-tn/english_tn.fst'
}

export const MODEL_ASSETS: readonly ModelAsset[] = []
