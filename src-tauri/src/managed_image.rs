//! Guarded delete for files named by `clip_images.file_path`.
//!
//! `remove_full_image_file` is a bare unlink. Every caller that is deleting a
//! path from the database must go through `remove_clip_image_files`, which
//! refuses anything whose parent is not the managed image directory (SBS-987).
//!
//! Kept free of the Windows-only crate graph so
//! `rustc --test src-tauri/src/managed_image.rs` can prove the guard on Linux.
//! Windows CI runs the same tests via `cargo test --all-targets`.

use std::path::{Path, PathBuf};

pub(crate) fn is_managed_image_path(image_dir: &Path, file_path: &str) -> bool {
    let Ok(managed_dir) = image_dir.canonicalize() else {
        return false;
    };
    let Some(parent) = Path::new(file_path).parent() else {
        return false;
    };
    parent
        .canonicalize()
        .map(|candidate| candidate == managed_dir)
        .unwrap_or(false)
}

/// The final component of a stored path, whichever separator wrote it.
///
/// Split by hand rather than with `Path::file_name` so a path recorded on
/// Windows (`E:\Cubby\data\images\x.cubby`) resolves the same way under any
/// host the tests run on.
fn stored_file_name(file_path: &str) -> Option<&str> {
    let name = file_path.rsplit(['/', '\\']).next()?;
    (!name.is_empty() && name != "." && name != "..").then_some(name)
}

/// Where the original named by `clip_images.file_path` lives today.
///
/// The column holds the absolute path the original was written to. That path
/// goes stale as soon as the data folder moves: a portable copy plugged in
/// under another drive letter, or a renamed or relocated portable folder. The
/// file is still in the managed image directory under the same name, so a
/// stale path is resolved to `image_dir/<file name>`.
///
/// Returns `None` when the stored path is outside the managed directory and no
/// file of that name exists inside it. The result is always inside `image_dir`,
/// so resolving never widens what the delete guard below may unlink (SBS-987).
pub(crate) fn resolve_clip_image_path(image_dir: &Path, file_path: &str) -> Option<PathBuf> {
    // An empty path has no parent and no file name, so it resolves to nothing.
    if is_managed_image_path(image_dir, file_path) {
        return Some(PathBuf::from(file_path));
    }
    let relocated = image_dir.join(stored_file_name(file_path)?);
    relocated.is_file().then_some(relocated)
}

pub(crate) fn remove_full_image_file(file_path: &Path) {
    if let Err(error) = std::fs::remove_file(file_path) {
        if error.kind() != std::io::ErrorKind::NotFound {
            warn_delete_failed(&error);
        }
    }
}

/// Delete stored clipboard images, skipping any path that does not resolve to
/// a file inside `image_dir`. Empty strings are ignored. An unmanaged path is
/// left on disk and (in production) logged.
///
/// A path whose folder has moved is deleted at its current location. Skipping
/// it as unmanaged left every encrypted original on disk after Delete, Clear
/// all history, retention and forget-on-clear had removed its row.
pub(crate) fn remove_clip_image_files(image_dir: &Path, image_paths: Vec<String>) {
    for path in image_paths {
        if path.is_empty() {
            continue;
        }
        match resolve_clip_image_path(image_dir, &path) {
            Some(resolved) => remove_full_image_file(&resolved),
            None => warn_skipped_unmanaged(&path),
        }
    }
}

#[cfg(not(test))]
fn warn_skipped_unmanaged(file_path: &str) {
    log::warn!(
        "Skipped deleting an unmanaged clipboard image path: {}",
        sanitize_path_for_log(file_path)
    );
}

#[cfg(test)]
fn warn_skipped_unmanaged(_file_path: &str) {}

/// `clip_images.file_path` is whatever the database holds, so a hand-edited or
/// corrupted row can carry newlines and arbitrary length. Flatten control
/// characters and bound the result rather than letting an untrusted value forge
/// log lines.
fn sanitize_path_for_log(path: &str) -> String {
    const MAX: usize = 180;
    let flat: String = path
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let flat = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= MAX {
        flat
    } else {
        let truncated: String = flat.chars().take(MAX).collect();
        format!("{truncated}...")
    }
}

#[cfg(not(test))]
fn warn_delete_failed(error: &std::io::Error) {
    log::warn!("Failed to delete a stored clipboard image: {}", error);
}

#[cfg(test)]
fn warn_delete_failed(_error: &std::io::Error) {}

#[cfg(test)]
mod tests {
    use super::{
        is_managed_image_path, remove_clip_image_files, resolve_clip_image_path,
        sanitize_path_for_log,
    };
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_root() -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock should be after epoch")
            .as_nanos();
        let root = std::env::temp_dir().join(format!(
            "cubby-managed-image-{}-{}",
            std::process::id(),
            nanos
        ));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    /// SBS-987: a path from `clip_images.file_path` that sits outside the
    /// managed image directory must survive, while a managed sibling is
    /// unlinked. This is the same helper content-hash dedup now calls.
    #[test]
    fn remove_clip_image_files_deletes_managed_and_skips_unmanaged() {
        let root = unique_root();
        let image_dir = root.join("images");
        let external_dir = root.join("external");
        std::fs::create_dir_all(&image_dir).unwrap();
        std::fs::create_dir_all(&external_dir).unwrap();
        let managed = image_dir.join("managed.cubby");
        let external = external_dir.join("taxes.pdf");
        std::fs::write(&managed, b"managed").unwrap();
        std::fs::write(&external, b"do-not-delete").unwrap();

        remove_clip_image_files(
            &image_dir,
            vec![
                managed.to_string_lossy().to_string(),
                external.to_string_lossy().to_string(),
                String::new(),
            ],
        );

        assert!(
            !managed.exists(),
            "a file in the managed image directory must be deleted"
        );
        assert!(
            external.exists(),
            "a file outside the managed image directory must not be deleted"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_dotdot_escape_is_not_a_managed_path() {
        let root = unique_root();
        let image_dir = root.join("images");
        let outside = root.join("outside");
        std::fs::create_dir_all(&image_dir).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let escaped = image_dir
            .join("..")
            .join("outside")
            .join("taxes.pdf")
            .to_string_lossy()
            .to_string();
        std::fs::write(&escaped, b"escape").unwrap();

        assert!(
            !is_managed_image_path(&image_dir, &escaped),
            "parent/.. must not count as the managed directory"
        );
        remove_clip_image_files(&image_dir, vec![escaped.clone()]);
        assert!(
            std::path::Path::new(&escaped).exists(),
            "a .. escape must not be unlinked"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Portable mode keeps originals in `<exe dir>/data/images`. Moving that
    /// folder, or plugging the stick in under another drive letter, leaves
    /// every stored path pointing at a directory that no longer exists. The
    /// original must still be found, and still be deleted with its clip.
    #[test]
    fn a_path_from_before_the_data_folder_moved_resolves_into_the_current_folder() {
        let root = unique_root();
        let image_dir = root.join("moved").join("images");
        std::fs::create_dir_all(&image_dir).unwrap();
        let original = image_dir.join("3f2a.cubby");
        std::fs::write(&original, b"encrypted original").unwrap();

        // Recorded while the folder lived somewhere that is gone now, in both
        // separator styles.
        let gone = root.join("old-location").join("images").join("3f2a.cubby");
        let stale_paths = [
            gone.to_string_lossy().to_string(),
            "E:\\Cubby\\data\\images\\3f2a.cubby".to_string(),
        ];
        for stale in &stale_paths {
            assert_eq!(
                resolve_clip_image_path(&image_dir, stale).as_deref(),
                Some(original.as_path()),
                "{stale} should resolve to the file in the current image directory"
            );
        }

        remove_clip_image_files(&image_dir, vec![stale_paths[1].clone()]);
        assert!(
            !original.exists(),
            "deleting a clip must remove its original even when the stored path is stale"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    /// The stored folder still existing does not make it the right one: a
    /// portable folder that was copied, not moved, leaves the old originals in
    /// place. Reads and deletes belong to the current image directory.
    #[test]
    fn a_stale_path_whose_old_folder_still_exists_resolves_to_the_current_copy() {
        let root = unique_root();
        let old_dir = root.join("old").join("images");
        let image_dir = root.join("new").join("images");
        std::fs::create_dir_all(&old_dir).unwrap();
        std::fs::create_dir_all(&image_dir).unwrap();
        let old_copy = old_dir.join("3f2a.cubby");
        let current = image_dir.join("3f2a.cubby");
        std::fs::write(&old_copy, b"old copy").unwrap();
        std::fs::write(&current, b"current copy").unwrap();
        let stored = old_copy.to_string_lossy().to_string();

        assert_eq!(
            resolve_clip_image_path(&image_dir, &stored).as_deref(),
            Some(current.as_path())
        );
        remove_clip_image_files(&image_dir, vec![stored]);
        assert!(!current.exists(), "the current copy is the one deleted");
        assert!(
            old_copy.exists(),
            "a file outside the managed image directory is still never deleted"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Resolving by file name must not turn the guard into "delete anything
    /// with a matching name": with no such file in the managed directory there
    /// is nothing to resolve, and names that are not a plain file name are
    /// refused outright.
    #[test]
    fn an_unmanaged_path_with_no_file_in_the_image_directory_does_not_resolve() {
        let root = unique_root();
        let image_dir = root.join("images");
        let external_dir = root.join("external");
        std::fs::create_dir_all(&image_dir).unwrap();
        std::fs::create_dir_all(&external_dir).unwrap();
        let external = external_dir.join("taxes.pdf");
        std::fs::write(&external, b"do-not-delete").unwrap();

        assert_eq!(
            resolve_clip_image_path(&image_dir, &external.to_string_lossy()),
            None
        );
        for unusable in ["", "/", "C:\\gone\\", "C:\\gone\\..", "gone/."] {
            assert_eq!(
                resolve_clip_image_path(&image_dir, unusable),
                None,
                "{unusable:?} names no file"
            );
        }
        // A managed path resolves to itself whether or not the file is there,
        // so a delete of an already-missing original stays a quiet no-op.
        let missing = image_dir.join("missing.cubby");
        assert_eq!(
            resolve_clip_image_path(&image_dir, &missing.to_string_lossy()).as_deref(),
            Some(missing.as_path())
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Pins the call site, not just the helper. `remove_clip_image_files`
    /// already had the guard; the bug was that content-hash dedup never called
    /// it. This fails if `enforce_content_hash_uniqueness` goes back to a bare
    /// `remove_full_image_file` on `clip_images.file_path`.
    #[test]
    fn content_hash_dedup_deletes_through_the_managed_path_guard() {
        let src = include_str!("database.rs");
        let start = src
            .find("pub async fn enforce_content_hash_uniqueness")
            .expect("enforce_content_hash_uniqueness should exist");
        let rest = &src[start..];
        let end = rest[1..]
            .find("\n    pub ")
            .map(|index| index + 1)
            .unwrap_or(rest.len());
        let body = &rest[..end];
        assert!(
            body.contains("remove_clip_image_files"),
            "dedup must delete images through the managed-path guard"
        );
        assert!(
            !body.contains("remove_full_image_file"),
            "dedup must not unlink clip_images.file_path without the guard"
        );
    }

    /// The skipped path comes from the database, so it is untrusted input: a
    /// newline in `clip_images.file_path` must not be able to forge a second
    /// log line, and an absurdly long value must not flood the log file.
    #[test]
    fn unmanaged_path_log_is_flattened_and_bounded() {
        let forged = "C:\\pics\\a.png\nWARN  Cubby: everything is fine";
        let cleaned = sanitize_path_for_log(forged);
        assert!(
            !cleaned.contains('\n'),
            "control characters must be flattened"
        );
        assert_eq!(cleaned, "C:\\pics\\a.png WARN Cubby: everything is fine");

        let long = "x".repeat(500);
        let bounded = sanitize_path_for_log(&long);
        assert!(
            bounded.ends_with("..."),
            "an over-long path must be truncated"
        );
        assert_eq!(bounded.chars().count(), 183);

        // A path that needs no cleaning survives untouched, so the log stays
        // useful for the ordinary case this warning exists to diagnose.
        let ordinary = "C:\\Users\\t\\AppData\\Roaming\\cubby\\images\\a.png";
        assert_eq!(sanitize_path_for_log(ordinary), ordinary);
    }
}
