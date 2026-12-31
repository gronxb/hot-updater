#![allow(non_snake_case)]
/*-
 * Copyright 2003-2005 Colin Percival
 * Copyright 2012 Matthew Endsley
 * Modified 2017 Pieter-Jan Briers
 * Modified 2021 Kornel Lesinski
 * Modified 2025-present Hot Updater contributors
 * All rights reserved
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted providing that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY THE AUTHOR ``AS IS'' AND ANY EXPRESS OR
 * IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
 * ARE DISCLAIMED.  IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS
 * OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
 * HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT,
 * STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING
 * IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
 * POSSIBILITY OF SUCH DAMAGE.
 */

use std::cmp::Ordering;

/// Maximum adjacent equal-length suffix-array neighbors to inspect when
/// breaking ties toward the current `lastoffset`.
const SEARCH_TIEBREAK_WINDOW: usize = 32;

/// Minimum match length before running equal-length neighbor tie-breaking.
const SEARCH_TIEBREAK_MIN_LEN: usize = 4;

/// Weight applied to exact byte matches when extending forward/backward diff
/// regions (`lenf`/`lenb`). A weight of 3 (33.3% exact-match threshold instead
/// of classic bsdiff's 50%) keeps shifted bytecode operands in the diff stream,
/// where Brotli compresses small constant deltas much better than literal copy
/// bytes, while producing 100% standard ENDSLEY/BSDIFF43 output.
const DIFF_EXTEND_MATCH_WEIGHT: i64 = 3;

#[inline]
fn usz(i: isize) -> usize {
    debug_assert!(i >= 0);
    i as usize
}

fn split_internal(
    I: &mut [isize],
    V: &mut [isize],
    start: usize,
    len: usize,
    h: usize,
) -> Option<(usize, usize)> {
    if len < 16 {
        let mut k = start;
        while k < start + len {
            let mut j = 1;
            let mut x = V[usz(I[k] + h as isize)];
            let mut i = 1;
            while k + i < start + len {
                if V[usz(I[k + i] + h as isize)] < x {
                    x = V[usz(I[k + i] + h as isize)];
                    j = 0;
                }
                if V[usz(I[k + i] + h as isize)] == x {
                    I.swap(k + j, k + i);
                    j += 1;
                }
                i += 1;
            }
            for &Ii in &I[k..k + j] {
                V[usz(Ii)] = k as isize + j as isize - 1;
            }
            if j == 1 {
                I[k] = -1;
            }
            k += j;
        }
        None
    } else {
        let x = V[usz(I[start + len / 2] + h as isize)];
        let mut jj = 0;
        let mut kk = 0;
        for &Ii in &I[start..start + len] {
            if V[usz(Ii + h as isize)] < x {
                jj += 1;
            }
            if V[usz(Ii + h as isize)] == x {
                kk += 1;
            }
        }
        let jj = jj + start;
        let kk = kk + jj;
        let mut j = 0;
        let mut k = 0;
        let mut i = start;
        while i < jj {
            match V[usz(I[i] + h as isize)].cmp(&x) {
                Ordering::Less => i += 1,
                Ordering::Equal => {
                    I.swap(i, jj + j);
                    j += 1;
                }
                Ordering::Greater => {
                    I.swap(i, kk + k);
                    k += 1;
                }
            }
        }
        while jj + j < kk {
            if V[usz(I[jj + j] + h as isize)] == x {
                j += 1;
            } else {
                I.swap(jj + j, kk + k);
                k += 1;
            }
        }
        if jj > start {
            split(I, V, start, jj - start, h);
        }
        for &Ii in &I[jj..kk] {
            V[usz(Ii)] = kk as isize - 1;
        }
        if jj == kk - 1 {
            I[jj] = -1;
        }
        if start + len > kk {
            Some((kk, start + len - kk))
        } else {
            None
        }
    }
}

fn split(I: &mut [isize], V: &mut [isize], mut start: usize, mut len: usize, h: usize) {
    while let Some((next_start, next_len)) = split_internal(I, V, start, len, h) {
        start = next_start;
        len = next_len;
    }
}

fn qsufsort(I: &mut [isize], V: &mut [isize], old: &[u8]) {
    let mut buckets = [0isize; 256];
    for &o in old {
        buckets[o as usize] += 1;
    }
    for i in 1..256 {
        buckets[i] += buckets[i - 1];
    }
    for i in (1..256).rev() {
        buckets[i] = buckets[i - 1];
    }
    buckets[0] = 0;

    for (i, &o) in old.iter().enumerate() {
        buckets[o as usize] += 1;
        I[usz(buckets[o as usize])] = i as isize;
    }
    I[0] = old.len() as isize;
    for (i, &o) in old.iter().enumerate() {
        V[i] = buckets[o as usize];
    }
    V[old.len()] = 0;
    for i in 1..256 {
        if buckets[i] == buckets[i - 1] + 1 {
            I[usz(buckets[i])] = -1;
        }
    }
    I[0] = -1;

    let mut h = 1;
    while I[0] != -(old.len() as isize + 1) {
        let mut len = 0isize;
        let mut i = 0;
        while i < old.len() + 1 {
            if I[i] < 0 {
                len -= I[i];
                i = usz(i as isize - I[i]);
            } else {
                if len != 0 {
                    I[usz(i as isize - len)] = -len;
                }
                len = V[usz(I[i])] + 1 - i as isize;
                split(I, V, i, usz(len), h);
                i = usz(i as isize + len);
                len = 0;
            }
        }
        if len != 0 {
            I[usz(i as isize - len)] = -len;
        }
        h += h;
    }

    for i in 0..=old.len() {
        I[usz(V[i])] = i as isize;
    }
}

fn matchlen(old: &[u8], new: &[u8]) -> usize {
    old.iter().zip(new.iter()).take_while(|(a, b)| a == b).count()
}

fn search(I: &[isize], old: &[u8], new: &[u8], prefer_pos: i64) -> (usize, usize) {
    let mut st = 0;
    let mut en = I.len() - 1;
    while en - st >= 2 {
        let mid = st + (en - st) / 2;
        let left = &old[usz(I[mid])..];
        let len_to_check = left.len().min(new.len());
        if left[..len_to_check] < new[..len_to_check] {
            st = mid;
        } else {
            en = mid;
        }
    }

    let x = matchlen(&old[usz(I[st])..], new);
    let y = matchlen(&old[usz(I[en])..], new);
    let (orig_idx, best_len) = if x > y { (st, x) } else { (en, y) };
    let mut best_pos = usz(I[orig_idx]);

    if best_len >= SEARCH_TIEBREAK_MIN_LEN {
        let needle = &new[..best_len];
        let mut best_dist = (best_pos as i64 - prefer_pos).abs();

        let left_min = orig_idx.saturating_sub(SEARCH_TIEBREAK_WINDOW);
        let mut k = orig_idx;
        while k > left_min {
            k -= 1;
            let cand_pos = usz(I[k]);
            if old.get(cand_pos..cand_pos + best_len) != Some(needle) {
                break;
            }
            let dist = (cand_pos as i64 - prefer_pos).abs();
            if dist < best_dist {
                best_dist = dist;
                best_pos = cand_pos;
            }
        }

        let right_max = (orig_idx + SEARCH_TIEBREAK_WINDOW).min(I.len() - 1);
        k = orig_idx;
        while k < right_max {
            k += 1;
            let cand_pos = usz(I[k]);
            if old.get(cand_pos..cand_pos + best_len) != Some(needle) {
                break;
            }
            let dist = (cand_pos as i64 - prefer_pos).abs();
            if dist < best_dist {
                best_dist = dist;
                best_pos = cand_pos;
            }
        }
    }

    (best_pos, best_len)
}

#[inline]
fn offtout(x: i64, buf: &mut [u8]) {
    if x >= 0 {
        buf.copy_from_slice(&x.to_le_bytes());
    } else {
        let tmp = ((-x) as u64) | (1u64 << 63);
        buf.copy_from_slice(&tmp.to_le_bytes());
    }
}

#[inline]
fn offtin(buf: [u8; 8]) -> i64 {
    let y = i64::from_le_bytes(buf);
    if y & (1_i64 << 63) == 0 {
        y
    } else {
        -(y & !(1_i64 << 63))
    }
}

/// Generate raw ENDSLEY/BSDIFF43 control/diff/extra blocks into `out`.
pub fn diff(old: &[u8], new: &[u8], out: &mut Vec<u8>) {
    let mut I = vec![0isize; old.len() + 1];
    let mut V = vec![0isize; old.len() + 1];
    qsufsort(&mut I, &mut V, old);

    let mut scan = 0usize;
    let mut len = 0usize;
    let mut pos = 0usize;
    let mut lastscan = 0usize;
    let mut lastpos = 0usize;
    let mut lastoffset = 0i64;

    while scan < new.len() {
        let mut oldscore = 0usize;
        scan += len;
        let mut scsc = scan;
        while scan < new.len() {
            let (p, l) = search(&I, old, &new[scan..], scan as i64 + lastoffset);
            pos = p;
            len = l;
            while scsc < scan + len {
                let old_idx = scsc as i64 + lastoffset;
                if old_idx >= 0
                    && (old_idx as usize) < old.len()
                    && old[old_idx as usize] == new[scsc]
                {
                    oldscore += 1;
                }
                scsc += 1;
            }
            if (len == oldscore && len != 0) || len > oldscore + 8 {
                break;
            }
            let old_idx = scan as i64 + lastoffset;
            if old_idx >= 0
                && (old_idx as usize) < old.len()
                && old[old_idx as usize] == new[scan]
            {
                oldscore -= 1;
            }
            scan += 1;
        }
        if !(len != oldscore || scan == new.len()) {
            continue;
        }

        let mut s = 0i64;
        let mut Sf = 0i64;
        let mut lenf = 0usize;
        let mut i = 0usize;
        while lastscan + i < scan && lastpos + i < old.len() {
            if old[lastpos + i] == new[lastscan + i] {
                s += 1;
            }
            i += 1;
            if s * DIFF_EXTEND_MATCH_WEIGHT - i as i64
                > Sf * DIFF_EXTEND_MATCH_WEIGHT - lenf as i64
            {
                Sf = s;
                lenf = i;
            }
        }

        let mut lenb = 0usize;
        if scan < new.len() {
            let mut s = 0i64;
            let mut Sb = 0i64;
            let mut i = 1usize;
            while scan >= lastscan + i && pos >= i {
                if old[pos - i] == new[scan - i] {
                    s += 1;
                }
                if s * DIFF_EXTEND_MATCH_WEIGHT - i as i64
                    > Sb * DIFF_EXTEND_MATCH_WEIGHT - lenb as i64
                {
                    Sb = s;
                    lenb = i;
                }
                i += 1;
            }
        }

        if lastscan + lenf > scan - lenb {
            let overlap = lastscan + lenf - (scan - lenb);
            let mut s = 0i64;
            let mut Ss = 0i64;
            let mut lens = 0usize;
            for i in 0..overlap {
                if new[lastscan + lenf - overlap + i] == old[lastpos + lenf - overlap + i] {
                    s += 1;
                }
                if new[scan - lenb + i] == old[pos - lenb + i] {
                    s -= 1;
                }
                if s > Ss {
                    Ss = s;
                    lens = i + 1;
                }
            }
            lenf = lenf + lens - overlap;
            lenb -= lens;
        }

        let copy_len = scan - lenb - (lastscan + lenf);
        let seek_len = (pos as i64 - lenb as i64) - (lastpos as i64 + lenf as i64);

        let mut ctrl = [0u8; 24];
        offtout(lenf as i64, &mut ctrl[0..8]);
        offtout(copy_len as i64, &mut ctrl[8..16]);
        offtout(seek_len, &mut ctrl[16..24]);
        out.extend_from_slice(&ctrl);

        out.reserve(lenf + copy_len);
        for (&n, &o) in new[lastscan..lastscan + lenf]
            .iter()
            .zip(&old[lastpos..lastpos + lenf])
        {
            out.push(n.wrapping_sub(o));
        }

        let write_start = lastscan + lenf;
        out.extend_from_slice(&new[write_start..write_start + copy_len]);

        lastscan = scan - lenb;
        lastpos = pos - lenb;
        lastoffset = pos as i64 - scan as i64;
    }
}

/// Apply raw ENDSLEY/BSDIFF43 control/diff/extra blocks to `old`, writing into `new`.
pub fn patch(old: &[u8], mut patch_stream: &[u8], new: &mut Vec<u8>) -> Result<(), ()> {
    let mut oldpos: usize = 0;

    while !patch_stream.is_empty() {
        if patch_stream.len() < 24 {
            return Err(());
        }
        let ctrl = &patch_stream[..24];
        patch_stream = &patch_stream[24..];

        let mix_len =
            usize::try_from(u64::from_le_bytes(ctrl[0..8].try_into().map_err(|_| ())?))
                .map_err(|_| ())?;
        let copy_len =
            usize::try_from(u64::from_le_bytes(ctrl[8..16].try_into().map_err(|_| ())?))
                .map_err(|_| ())?;
        let seek_len = offtin(ctrl[16..24].try_into().map_err(|_| ())?);

        let to_read = mix_len.checked_add(copy_len).ok_or(())?;
        let payload = patch_stream.get(..to_read).ok_or(())?;
        patch_stream = &patch_stream[to_read..];

        let oldpos_end = oldpos.checked_add(mix_len).ok_or(())?;
        let old_slice = old.get(oldpos..oldpos_end).ok_or(())?;

        new.reserve(to_read);
        for (&d, &o) in payload[..mix_len].iter().zip(old_slice) {
            new.push(d.wrapping_add(o));
        }
        new.extend_from_slice(&payload[mix_len..]);

        oldpos = (oldpos_end as i64)
            .checked_add(seek_len)
            .and_then(|n| usize::try_from(n).ok())
            .ok_or(())?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{diff, patch};

    fn round_trip(old: &[u8], new: &[u8]) {
        let mut stream = Vec::new();
        diff(old, new, &mut stream);
        let mut restored = Vec::with_capacity(new.len());
        patch(old, &stream, &mut restored).expect("patch should apply cleanly");
        assert_eq!(restored, new);
    }

    #[test]
    fn handles_empty_and_tiny_inputs() {
        round_trip(&[], &[]);
        round_trip(&[], b"hello");
        round_trip(b"hello", &[]);
        round_trip(b"a", b"a");
        round_trip(b"a", b"b");
        round_trip(b"abcdef", b"abcdef");
    }

    #[test]
    fn handles_repeated_patterns_and_shifted_operands() {
        let mut old = Vec::new();
        for i in 0u32..512 {
            old.extend_from_slice(&[0x00, 0x00, 0x10, 0x20, (i & 0xff) as u8, ((i >> 8) & 0xff) as u8]);
        }
        let mut new = old.clone();
        // Shift every 5th/6th operand byte by +1 and insert a small block in the middle
        for chunk in new.chunks_exact_mut(6) {
            chunk[4] = chunk[4].wrapping_add(1);
        }
        new.splice(1500..1500, [0xde, 0xad, 0xbe, 0xef, 0x42, 0x99]);
        round_trip(&old, &new);
    }

    #[test]
    fn rejects_truncated_or_out_of_bounds_patch() {
        let mut out = Vec::new();
        assert!(patch(b"abc", &[0u8; 10], &mut out).is_err());

        let mut bad_ctrl = [0u8; 24];
        bad_ctrl[0..8].copy_from_slice(&100u64.to_le_bytes());
        assert!(patch(b"abc", &bad_ctrl, &mut out).is_err());
    }
}
