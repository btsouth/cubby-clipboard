//! One set of size limits for every place Cubby decodes an image.
//!
//! OCR already refused oversized sources. Capture, the thumbnail, paste and the
//! Ditto import did not: they handed whatever the clipboard (or an import file)
//! declared straight to the decoder, which allocates the full pixel buffer up
//! front. A `CF_DIB` or PNG header claiming 60000 x 60000 pixels asks for about
//! 14 GB, and a failed allocation aborts the process, so any program that can
//! write the clipboard (a remote RDP peer included) could take capture down.
//!
//! The limits are checked against the declared dimensions before any pixel
//! memory is requested, and the decoder is given the same ceiling.

use image::io::{Limits, Reader as ImageReader};
use std::io::Cursor;

pub(crate) const MAX_ENCODED_IMAGE_BYTES: usize = 128 * 1024 * 1024;
/// The longest side Cubby will decode. Memory is bounded by the pixel and
/// allocation caps below, not by this; a per-side cap at 16,384 refused tall
/// scrolling screenshots (1080 x 20000 is 22 MP) that fit those caps easily,
/// and stopped such clips already in history from pasting.
///
/// 65,535 is the hard limit of the BMP decoder that reads `CF_DIB` capture
/// (`MAX_WIDTH_HEIGHT` in `image::codecs::bmp`, which refuses anything larger).
/// PNG allows up to 2^31 - 1 per side and `CF_DIB` (`BITMAPINFOHEADER`, signed
/// 32-bit sides) about as much, so the BMP decoder is the tightest real limit.
/// Using it for every format keeps one rule: an image Cubby can capture from
/// `CF_DIB` is one it can store, paste and copy, and Cubby never stores a PNG
/// whose `CF_DIB` rendering its own capture would refuse.
pub(crate) const MAX_SOURCE_DIMENSION: u32 = 65_535;
// Bounds the fully-decoded RGBA buffer (~4 bytes/pixel) and everything derived
// from it. 48 MP keeps 8K desktop screenshots (33 MP) comfortably in range while
// capping the decode near ~192 MB, so the resize / BGRA-swap / WinRT-buffer steps
// that follow don't push the transient peak as high as the old 64 MP (256 MB)
// limit allowed.
pub(crate) const MAX_SOURCE_PIXELS: u64 = 48_000_000;
pub(crate) const MAX_DECODE_ALLOCATION_BYTES: u64 = 256 * 1024 * 1024;

/// Refuse dimensions that are empty or larger than Cubby will decode.
pub(crate) fn check_dimensions(width: u32, height: u32) -> Result<(), String> {
    if width == 0 || height == 0 {
        return Err("image has invalid dimensions".to_string());
    }
    let pixels = u64::from(width).saturating_mul(u64::from(height));
    if width > MAX_SOURCE_DIMENSION || height > MAX_SOURCE_DIMENSION || pixels > MAX_SOURCE_PIXELS {
        return Err(format!(
            "image dimensions {width}x{height} exceed the safe decode limit"
        ));
    }
    Ok(())
}

fn check_encoded_size(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > MAX_ENCODED_IMAGE_BYTES {
        return Err("image is too large to decode safely".to_string());
    }
    Ok(())
}

fn declared_dimensions(bytes: &[u8]) -> Result<(u32, u32), String> {
    ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|error| error.to_string())?
        .into_dimensions()
        .map_err(|error| error.to_string())
}

/// The dimensions an encoded image declares, read from its header alone, once
/// they have passed the limits. Nothing is decoded.
pub(crate) fn encoded_dimensions(bytes: &[u8]) -> Result<(u32, u32), String> {
    check_encoded_size(bytes)?;
    let (width, height) = declared_dimensions(bytes)?;
    check_dimensions(width, height)?;
    Ok((width, height))
}

/// True only for an image whose header is readable and is over the limits. An
/// image that cannot be read at all is not "too large"; callers that treat the
/// two differently need to tell them apart.
pub(crate) fn exceeds_decode_limits(bytes: &[u8]) -> bool {
    if check_encoded_size(bytes).is_err() {
        return true;
    }
    declared_dimensions(bytes).is_ok_and(|(width, height)| check_dimensions(width, height).is_err())
        || declared_decoded_bytes(bytes).is_some_and(|total| total > MAX_DECODE_ALLOCATION_BYTES)
}

/// The decoded buffer size a PNG header asks for, which depends on its color
/// type and bit depth as well as its dimensions: a 16-bit RGBA image within the
/// pixel limit can still be over the allocation cap. `None` when the header
/// cannot be read as PNG, the only format this decoder build reads.
fn declared_decoded_bytes(bytes: &[u8]) -> Option<u64> {
    use image::ImageDecoder;
    image::codecs::png::PngDecoder::new(Cursor::new(bytes))
        .ok()
        .map(|decoder| decoder.total_bytes())
}

/// Decode an encoded image, refusing one that is over the limits before any
/// pixel buffer is allocated.
pub(crate) fn decode_within_limits(bytes: &[u8]) -> Result<image::DynamicImage, String> {
    encoded_dimensions(bytes)?;

    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SOURCE_DIMENSION);
    limits.max_image_height = Some(MAX_SOURCE_DIMENSION);
    limits.max_alloc = Some(MAX_DECODE_ALLOCATION_BYTES);

    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|error| error.to_string())?;
    reader.limits(limits);
    reader.decode().map_err(|error| error.to_string())
}

#[cfg(test)]
pub(crate) mod test_images {
    /// CRC-32 as PNG chunks use it.
    fn crc32(bytes: &[u8]) -> u32 {
        let mut crc = 0xFFFF_FFFFu32;
        for byte in bytes {
            crc ^= u32::from(*byte);
            for _ in 0..8 {
                crc = if crc & 1 == 1 {
                    (crc >> 1) ^ 0xEDB8_8320
                } else {
                    crc >> 1
                };
            }
        }
        !crc
    }

    fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut body = kind.to_vec();
        body.extend_from_slice(data);
        let mut chunk = (data.len() as u32).to_be_bytes().to_vec();
        chunk.extend_from_slice(&body);
        chunk.extend_from_slice(&crc32(&body).to_be_bytes());
        chunk
    }

    /// Under a hundred bytes of well-formed PNG whose header declares
    /// `width` x `height` RGBA pixels and then supplies none of them. This is
    /// what a hostile clipboard owner sends: the cost is all in what the
    /// decoder is asked to allocate.
    pub(crate) fn png_declaring(width: u32, height: u32) -> Vec<u8> {
        png_declaring_depth(width, height, 8)
    }

    /// The same, with `bit_depth` bits per channel (8 or 16).
    pub(crate) fn png_declaring_depth(width: u32, height: u32, bit_depth: u8) -> Vec<u8> {
        let mut header = Vec::new();
        header.extend_from_slice(&width.to_be_bytes());
        header.extend_from_slice(&height.to_be_bytes());
        header.extend_from_slice(&[bit_depth, 6, 0, 0, 0]); // RGBA, no interlace
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        png.extend_from_slice(&chunk(b"IHDR", &header));
        // An empty zlib stream: enough for a reader to accept the header.
        png.extend_from_slice(&chunk(
            b"IDAT",
            &[0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01],
        ));
        png.extend_from_slice(&chunk(b"IEND", &[]));
        png
    }

    /// A real, fully decodable PNG.
    pub(crate) fn png(width: u32, height: u32) -> Vec<u8> {
        let image = image::RgbaImage::from_fn(width, height, |x, y| {
            image::Rgba([x as u8, y as u8, 140, 255])
        });
        let mut bytes = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image)
            .write_to(&mut bytes, image::ImageOutputFormat::Png)
            .expect("png should encode");
        bytes.into_inner()
    }

    /// A packed `CF_DIB` (BITMAPINFOHEADER, 32-bit BI_RGB) that declares
    /// `width` x `height` pixels and supplies none of them.
    pub(crate) fn dib_declaring(width: i32, height: i32) -> Vec<u8> {
        let mut dib = Vec::new();
        dib.extend_from_slice(&40u32.to_le_bytes());
        dib.extend_from_slice(&width.to_le_bytes());
        dib.extend_from_slice(&height.to_le_bytes());
        dib.extend_from_slice(&1u16.to_le_bytes()); // planes
        dib.extend_from_slice(&32u16.to_le_bytes()); // bits per pixel
        dib.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
        dib.extend_from_slice(&[0u8; 20]); // image size, resolution, color counts
        dib
    }
}

#[cfg(test)]
mod tests {
    use super::test_images::{png, png_declaring, png_declaring_depth};
    use super::{
        check_dimensions, decode_within_limits, encoded_dimensions, exceeds_decode_limits,
        MAX_ENCODED_IMAGE_BYTES, MAX_SOURCE_DIMENSION,
    };

    #[test]
    fn everyday_and_8k_sizes_are_within_the_limits() {
        assert!(check_dimensions(1, 1).is_ok());
        assert!(check_dimensions(1920, 1080).is_ok());
        assert!(check_dimensions(7680, 4320).is_ok());
        // The longest side allowed, within the pixel budget.
        assert!(check_dimensions(MAX_SOURCE_DIMENSION, 700).is_ok());
        assert!(check_dimensions(700, MAX_SOURCE_DIMENSION).is_ok());
    }

    /// A scrolling screenshot is long on one side and modest in total. 1080 x
    /// 20000 is 22 MP, under half the pixel budget, and has to be captured,
    /// thumbnailed and pasted like any other screenshot.
    #[test]
    fn tall_scrolling_screenshots_are_within_the_limits() {
        for (width, height) in [
            (1080, 20_000),
            (1920, 24_000),
            (20_000, 1080),
            (720, 65_535),
        ] {
            assert!(check_dimensions(width, height).is_ok(), "{width}x{height}");
            let declared = png_declaring(width, height);
            assert_eq!(encoded_dimensions(&declared), Ok((width, height)));
            assert!(!exceeds_decode_limits(&declared), "{width}x{height}");
        }
        let tall = png(64, 20_000);
        let image = decode_within_limits(&tall).expect("a tall png decodes");
        assert_eq!((image.width(), image.height()), (64, 20_000));
    }

    #[test]
    fn empty_oversized_and_too_many_pixels_are_refused() {
        assert!(check_dimensions(0, 10).is_err());
        assert!(check_dimensions(10, 0).is_err());
        assert!(check_dimensions(MAX_SOURCE_DIMENSION + 1, 1).is_err());
        assert!(check_dimensions(1, MAX_SOURCE_DIMENSION + 1).is_err());
        // Each side is in range; the product (64 MP) is not.
        assert!(check_dimensions(8000, 8000).is_err());
        // Would overflow a 32-bit pixel count.
        assert!(check_dimensions(u32::MAX, u32::MAX).is_err());
    }

    /// The whole point: a header alone can demand gigabytes. It has to be
    /// refused from the header, before the decoder allocates anything.
    #[test]
    fn a_png_declaring_huge_dimensions_is_refused_without_decoding() {
        let hostile = png_declaring(60_000, 60_000);
        assert!(
            hostile.len() < 100,
            "the fixture is a header and nothing else"
        );

        let error = encoded_dimensions(&hostile).unwrap_err();
        assert!(error.contains("60000x60000"), "unexpected error: {error}");
        assert!(exceeds_decode_limits(&hostile));
        let error = decode_within_limits(&hostile).unwrap_err();
        assert!(
            error.contains("exceed the safe decode limit"),
            "the limit, not a decode failure, must be what stops it: {error}"
        );

        // In range on each side, over on total pixels.
        let error = decode_within_limits(&png_declaring(8000, 8000)).unwrap_err();
        assert!(error.contains("exceed the safe decode limit"), "{error}");
    }

    #[test]
    fn an_ordinary_png_decodes_and_reports_its_dimensions() {
        let bytes = png(40, 30);
        assert_eq!(encoded_dimensions(&bytes), Ok((40, 30)));
        assert!(!exceeds_decode_limits(&bytes));
        let image = decode_within_limits(&bytes).expect("an ordinary png decodes");
        assert_eq!((image.width(), image.height()), (40, 30));
    }

    /// The encoded size is checked before anything tries to read the bytes.
    #[test]
    fn bytes_over_the_encoded_size_limit_are_refused_as_too_large() {
        let oversized = vec![0u8; MAX_ENCODED_IMAGE_BYTES + 1];

        let error = encoded_dimensions(&oversized).unwrap_err();
        assert!(
            error.contains("too large to decode safely"),
            "the size limit, not a format error, must be what stops it: {error}"
        );
        assert!(exceeds_decode_limits(&oversized));
        let error = decode_within_limits(&oversized).unwrap_err();
        assert!(error.contains("too large to decode safely"), "{error}");

        // The same bytes one under the limit are merely unreadable.
        let unreadable = &oversized[..MAX_ENCODED_IMAGE_BYTES];
        assert!(!exceeds_decode_limits(unreadable));
    }

    /// 40 MP passes the pixel limit, but at 16 bits per channel it decodes to
    /// 320 MiB. The allocation cap refuses it before the buffer is reserved.
    #[test]
    fn a_deep_image_within_the_pixel_limit_is_stopped_by_the_allocation_cap() {
        let deep = png_declaring_depth(8000, 5000, 16);
        assert_eq!(encoded_dimensions(&deep), Ok((8000, 5000)));
        // Callers that skip what they cannot decode (the storage migration's
        // thumbnail) must see it as too large, not try it and fail.
        assert!(exceeds_decode_limits(&deep));
        assert!(!exceeds_decode_limits(&png_declaring_depth(8000, 5000, 8)));

        let error = decode_within_limits(&deep).unwrap_err().to_lowercase();
        assert!(
            error.contains("memory limit"),
            "the allocation cap, not a decode failure, must be what stops it: {error}"
        );
    }

    /// Unreadable is not the same as too large.
    #[test]
    fn bytes_that_are_not_an_image_fail_without_counting_as_oversized() {
        let garbage = b"definitely not an image".to_vec();
        assert!(encoded_dimensions(&garbage).is_err());
        assert!(decode_within_limits(&garbage).is_err());
        assert!(!exceeds_decode_limits(&garbage));
    }
}
