`builtin_reuse.png` is React Navigation Elements' `back-icon-mask.png`, preserved
byte-for-byte (SHA-256 `9adb8c5efca932e2b732b293da813bd2e31952263056bce9e2517fec0f0b6a76`).
Its MIT license is included in `builtin_reuse-image-license.txt`.

`builtin_reuse_uncrunched.png` is a synthetic 64×64 RGB gradient made for this
repository, stored with zlib level 0 so that AAPT2's PNG crunch in Android
release builds re-encodes the drawable Nitro UI packages (12,420 bytes before,
a few hundred after).

`_fixture-multi-asset-a.png` is a synthetic 64×64 RGB gradient made for this
repository. The E2E replaces it with random pixels to deploy a changed image.

The example imports all three. The Release build and every OTA write them to
`assets/` beside the bundle, so the E2E checks that the first OTA reuses the
copies in the app instead of downloading them.
