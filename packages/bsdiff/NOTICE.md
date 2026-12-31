# Notices for @hot-updater/bsdiff

This package contains Hot Updater code plus a precompiled WebAssembly artifact
that incorporates a third-party bsdiff implementation.

## Hot Updater package code

- Source: https://github.com/gronxb/hot-updater
- License: MIT
- Copyright: 2025-present Hot Updater contributors

## bsdiff

- Derived from: `bsdiff` 0.2.1 (inlined into `rust/hdiff-wasm/src/bsdiff.rs`)
- Source: https://github.com/space-wizards/bsdiff-rs
- Crates.io: https://crates.io/crates/bsdiff
- License: BSD-2-Clause

The Rust crate is a port of Matthew Endsley's bsdiff library:

- Source: https://github.com/mendsley/bsdiff
- Copyright: 2003-2005 Colin Percival
- Copyright: 2012 Matthew Endsley
- Modified: 2017 Pieter-Jan Briers
- Modified: 2021 Kornel Lesinski

Hot Updater uses this implementation to produce and apply the control/diff/extra
stream that is wrapped as a Brotli-compressed `ENDSLEY/BSDIFF43` patch.
