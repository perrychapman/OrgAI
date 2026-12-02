# Bundled fonts

| File | Font | Licence | Source | SHA-256 | Fetched |
| --- | --- | --- | --- | --- | --- |
| `SpaceGrotesk-Variable.ttf` | Space Grotesk, variable weight 300 to 700 (Florian Karsten, Copyright 2020 The Space Grotesk Project Authors) | SIL Open Font License 1.1, text in `SpaceGrotesk-OFL.txt` | `https://github.com/google/fonts/raw/main/ofl/spacegrotesk/SpaceGrotesk%5Bwght%5D.ttf` (upstream `https://github.com/floriankarsten/space-grotesk`) | `acad6de1fc93436f5c0f1f4137751ef04f1aea3063e7036535970ffcfbd79f72` | 2026-11-22 |
| `SpaceGrotesk-OFL.txt` | Licence text for the above | | `https://github.com/google/fonts/raw/main/ofl/spacegrotesk/OFL.txt` | `564ce565c371c5e5bbf286006565a7c9aa55a9f56e7ca58d56e05d649dd61a72` | 2026-11-22 |
| `InterVariable.woff2` | Inter 4.1, variable upright, weight 100 to 900 (Rasmus Andersson, Copyright 2016 The Inter Project Authors) | SIL Open Font License 1.1, text in `Inter-OFL.txt` | `web/InterVariable.woff2` inside `https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip` (zip SHA-256 `9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e`) | `693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3` | 2026-12-01 |
| `InterVariable-Italic.woff2` | Inter 4.1, variable italic, weight 100 to 900 | SIL Open Font License 1.1, text in `Inter-OFL.txt` | `web/InterVariable-Italic.woff2` inside the same `Inter-4.1.zip` | `e564f652916db6c139570fefb9524a77c4d48f30c92928de9db19b6b5c7a262a` | 2026-12-01 |
| `Inter-OFL.txt` | Licence text for Inter (`LICENSE.txt` in the zip) | | `LICENSE.txt` inside the same `Inter-4.1.zip` | `262481e844521b326f5ecd053e59b98c8b2da78c8ee1bdbb6e8174305e54935a` | 2026-12-01 |
| `JetBrainsMono-Variable.ttf` | JetBrains Mono 2.304, variable upright, weight 100 to 800 (Copyright 2020 The JetBrains Mono Project Authors) | SIL Open Font License 1.1, text in `JetBrainsMono-OFL.txt` | `fonts/variable/JetBrainsMono[wght].ttf` inside `https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip` (zip SHA-256 `6f6376c6ed2960ea8a963cd7387ec9d76e3f629125bc33d1fdcd7eb7012f7bbf`); upstream publishes no variable woff2 | `662a196d58f1183bf2d77428b6d5283fe3f45161ab021bea4036bc98e5cac016` | 2026-12-01 |
| `JetBrainsMono-OFL.txt` | Licence text for JetBrains Mono | | `OFL.txt` inside the same `JetBrainsMono-2.304.zip` | `30f0c136e3c88e422d0791acd97238870f9054a9729bc34cf2ff0d4ed8cac4ad` | 2026-12-01 |

The fonts are unmodified (extracted from the upstream release archives) and loaded only from the app bundle through
`@font-face` in `styles/global.css` (CSP `font-src 'self' data:`); nothing is fetched at run time. Space Grotesk is used
by `--font-display` (headings), Inter by `--font-sans` (body text; the italic file serves markdown emphasis) and JetBrains
Mono by `--font-mono` (code; its italic is synthesized). The OFL allows bundling with software; the fonts may not be sold
on their own and the Reserved Font Name rules apply to modified versions.
