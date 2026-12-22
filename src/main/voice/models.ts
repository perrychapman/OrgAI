import { NEURAL_SPEAKERS } from '../../shared/studioVoices'
import type { ModelAsset, ModelMember } from './download'

// Six immutable, synthetic reference performances. No recording from a user.
export const STUDIO_PROFILES = {
  file: 'studio-voices.safetensors',
  bytes: 64352,
  sha256: '19f439a5706c603ac7785c54735920b472adfe87400bff64fb21285aaeed47a3'
} as const

// https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx
export const SPEECH_ACTIVITY = {
  file: 'silero_vad.onnx',
  bytes: 643854,
  sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6'
} as const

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

export const NATURAL_KOKORO = {
  folder: 'voice-natural-v1',
  model: 'model.onnx',
  voices: 'voices.bin',
  tokens: 'tokens.txt',
  rules: 'english_tn.fst',
  lexicons: { british: 'lexicon-gb-en.txt', american: 'lexicon-us-en.txt' }
} as const

export const NATURAL_KOKORO_FILES: readonly ModelMember[] = [
  { filename: NATURAL_KOKORO.model, maxBytes: 325560556, sha256: 'b40f62b166ac8164b0627ef48a0b358eda0985e272fb03ef5252e7206305da11' },
  { filename: NATURAL_KOKORO.voices, maxBytes: 28200960, sha256: '1c5a5b983d3d50d8586d437a51f3faa2da7919ce76a013c081e65671a3447c29' },
  { filename: NATURAL_KOKORO.tokens, maxBytes: 687, sha256: '6ebb6bb288f20f3ae8d004d3c2ca27697da27c037d75e81a60e2a6a663f95425' },
  { filename: NATURAL_KOKORO.lexicons.american, maxBytes: 5956885, sha256: '7daaab53a181be9885b853a8582bf1838186317e5dadacbcef9c426d6fa0da14' },
  { filename: NATURAL_KOKORO.lexicons.british, maxBytes: 6366635, sha256: 'c4cbb37316f62210dff52718a7afcaae24f50c032cc75ab47ae67b831d1049e7' },
  { filename: NATURAL_KOKORO.rules, maxBytes: 5605218, sha256: 'ef6e6729b44ef95701a568bb06712a9ff75aba298ee24817945fe7b9805dec25' },
  { filename: 'LICENSE', maxBytes: 11358, sha256: 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30' }
]

export const NATURAL_SPEAKERS = [
  ...NEURAL_SPEAKERS.map(({ id, name, accent }) => ({
    id, name: name + ' · ' + accent, accent: accent === 'British' ? 'british' as const : 'american' as const
  })),
  // Retain the older internal speaker IDs for compatible offline synthesis.
  { id: 321, name: 'Emma · British', accent: 'british' },
  { id: 326, name: 'George · British', accent: 'british' }
] as const

const releases = 'https://github.com/k2-fsa/sherpa-onnx/releases/download'

export const POCKET = 'sherpa-onnx-pocket-tts-int8-2026-01-26'
export const POCKET_ASSETS: readonly ModelAsset[] = [{
  url: releases + '/tts-models/' + POCKET + '.tar.bz2',
  bytes: 98337865,
  sha256: 'f4da7c7bd465f7b91e89191487fe90504396a51d6f0bcf94d0787633e2657293',
  contents: { members: [
    { filename: POCKET + '/decoder.int8.onnx', maxBytes: 22693618, sha256: '12b0857402d31aead94df19d6783b4350d1f740e811f3a3202c70ad89ae11eea' },
    { filename: POCKET + '/encoder.onnx', maxBytes: 72713165, sha256: 'e8f2f6d301ffb96e398b138a7dc6d3038622d236044636b73d920bab85890260' },
    { filename: POCKET + '/LICENSE', maxBytes: 18655, sha256: 'fe7b4ce83b8381cc5b216bbb4af73c570688d1b819c73bbaed8ca401f4677cd6' },
    { filename: POCKET + '/lm_flow.int8.onnx', maxBytes: 9962530, sha256: '8d627d235c44a597da908e1085ebe241cbbe358964c502c5a5063d18851a5529' },
    { filename: POCKET + '/lm_main.int8.onnx', maxBytes: 76341079, sha256: 'bfc0c7e7e3d72864fa3bb2ee499f62f21ddc1474b885f5f3ca570f8be73e787e' },
    { filename: POCKET + '/README.md', maxBytes: 499, sha256: '57398d41e9091ba710054999362805361a5826090711f43c2fe0861abe534678' },
    { filename: POCKET + '/text_conditioner.onnx', maxBytes: 16388343, sha256: '0b84e837d7bfaf2c896627b03e3f080320309f37f4fc7df7698c644f7ba5e6b1' },
    { filename: POCKET + '/token_scores.json', maxBytes: 123616, sha256: '5be2f278caf9b9800741f0fd82bff677f4943ec764c356f907213434b622d958' },
    { filename: POCKET + '/vocab.json', maxBytes: 69478, sha256: '6fb646346cf931016f70c4921aab0900ce7a304b893cb02135c74e294abfea01' },
  ] }
}]

export const VOICE_PROFILES = [
  { id: 200, name: 'Arthur · British', file: 'arthur.wav', sha256: 'b0b58cc8f65e93b3764011fb8ca21b55a75b45ec52cf52ed7a5a47a7fc239dfc' },
  { id: 201, name: 'Ivy · British', file: 'ivy.wav', sha256: '57bd3c824a6b6b9cf4e47f8d03dfa3612f8569a05c4541e60935398a20426117' },
  { id: 202, name: 'Nora · American', file: 'nora.wav', sha256: '486b9b20c9cf496de7d37e5052714320ad55d69d62ab19531ca1b4badea953c4' },
  { id: 203, name: 'Miles · American', file: 'miles.wav', sha256: '85eaf127719153d20aa66016fb2342e0adec07c167ebc08287b9d76557d80441' }
]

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
