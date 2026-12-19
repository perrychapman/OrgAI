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

const releases = 'https://github.com/k2-fsa/sherpa-onnx/releases/download'

export const MODEL_ASSETS: readonly ModelAsset[] = [
  {
    url: releases + '/asr-models/sherpa-onnx-whisper-tiny.en.tar.bz2',
    bytes: 118071777,
    sha256: '2bd6cf965c8bb3e068ef9fa2191387ee63a9dfa2a4e37582a8109641c20005dd',
    contents: { members: [
      { filename: WHISPER.encoder, maxBytes: 12937772, sha256: '0ce578b827c94a961aacb8fa14b02f096504b337e5c94be37c36238cbe3e8bc6' },
      { filename: WHISPER.decoder, maxBytes: 89853865, sha256: '06c0e6ff6348d427e51839219d1c886c18cfdf411e629e33f5e1679bff9c1527' },
      { filename: WHISPER.tokens, maxBytes: 835554, sha256: '306cd27f03c1a714eca7108e03d66b7dc042abe8c258b44c199a7ed9838dd930' }
    ] }
  },
  {
    url: releases + '/tts-models/kokoro-en-v0_19.tar.bz2',
    bytes: 319625534,
    sha256: '912804855a04745fa77a30be545b3f9a5d15c4d66db00b88cbcd4921df605ac7',
    contents: { members: [
      { filename: KOKORO.model, maxBytes: 360_000_000, sha256: '10ff414106a038ce7e9e0126c6461e4dc8a86efaa89dc91d2009d69fe635e339' },
      { filename: KOKORO.voices, maxBytes: 12_000_000, sha256: 'a372c67b056ef0b695c375d39b99630d23fb07ad4c8d87aa32a19a62fca523ad' },
      { filename: KOKORO.tokens, maxBytes: 100_000, sha256: '4f31c71282d14af4e926cd12462078fe9d20d00c589e63fe2750a8f56d6d7f7b' }
    ] }
  },
  {
    url: releases + '/tts-models/lexicon-en-us.txt',
    bytes: 6305773,
    sha256: '8b67ae549a465eee78f92ecb74644ad90c3c58ce65f19c68baf85878a10ef73a',
    contents: { filename: KOKORO.lexicon }
  },
  {
    url: releases + '/tts-models/english-tn.tar.bz2',
    bytes: 359717,
    sha256: 'd8155f6f4ce83840b740061691594beff9d2d6513e254c727022152457b8d3d0',
    contents: { members: [{ filename: KOKORO.rules, maxBytes: 10_000_000, sha256: 'ef6e6729b44ef95701a568bb06712a9ff75aba298ee24817945fe7b9805dec25' }] }
  }
]
