use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

const ARCHIVE_FILE: &str = "trips.json";
const MAX_IMAGES: usize = 200;
const MAX_DEPTH: u32 = 2;
const IMAGE_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "heic", "heif", "tif", "tiff", "bmp",
];

fn archive_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join(ARCHIVE_FILE))
}

/// 先写临时文件并落盘，再 rename 覆盖，保证任何时刻磁盘上都有一份完整的文件。
fn write_atomic(path: &Path, contents: impl AsRef<[u8]>) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| format!("非法路径：{}", path.display()))?;
    static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);
    let nonce = NEXT_TEMP.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_file_name(format!("{file_name}.{}.{}.tmp", std::process::id(), nonce));
    let mut created = false;
    let result = (|| -> std::io::Result<()> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        created = true;
        file.write_all(contents.as_ref())?;
        file.sync_all()?;
        fs::rename(&tmp, path)
    })();
    if result.is_err() && created {
        let _ = fs::remove_file(&tmp);
    }
    result.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn load_archive(app: tauri::AppHandle) -> Result<String, String> {
    let path = archive_path(&app)?;
    if !path.try_exists().map_err(|e| e.to_string())? {
        return Ok(String::new());
    }
    fs::read_to_string(path).map_err(|e| e.to_string())
}

const HISTORY_LIMIT: usize = 14;

fn is_day(day: &str) -> bool {
    day.len() == 10
        && day.bytes().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
}

fn is_history_file(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".json") else {
        return false;
    };
    stem.strip_prefix("daily-").is_some_and(is_day)
        || stem
            .strip_prefix("restore-")
            .is_some_and(|s| s.len() == 13 && s.bytes().all(|b| b.is_ascii_digit()))
}

fn history_files(dir: &Path) -> Result<Vec<String>, String> {
    if !dir.try_exists().map_err(|e| e.to_string())? {
        return Ok(vec![]);
    }
    let mut names = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if entry.file_type().map_err(|e| e.to_string())?.is_file() && is_history_file(&name) {
            names.push(name);
        }
    }
    names.sort_by_cached_key(|n| {
        std::cmp::Reverse(fs::metadata(dir.join(n)).and_then(|m| m.modified()).ok())
    });
    Ok(names)
}

fn save_with_history(path: &Path, json: &str, day: &str, restore: bool) -> Result<(), String> {
    if !is_day(day) {
        return Err("无效备份日期".into());
    }
    let dir = path.with_file_name("history");
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let file = dir.join(if restore {
        format!("restore-{stamp}.json")
    } else {
        format!("daily-{day}.json")
    });
    if path.try_exists().map_err(|e| e.to_string())? {
        if file.try_exists().map_err(|e| e.to_string())? {
            if restore || !file.is_file() {
                return Err("备份路径冲突，未修改原档案".into());
            }
            return write_atomic(path, json);
        }
        let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
        write_atomic(&file, &raw)?;
        for old in history_files(&dir)?.iter().skip(HISTORY_LIMIT) {
            let _ = fs::remove_file(dir.join(old));
        }
    }
    write_atomic(path, json)
}

#[tauri::command]
pub async fn save_archive(
    app: tauri::AppHandle,
    json: String,
    day: String,
    restore: bool,
) -> Result<(), String> {
    let path = archive_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || save_with_history(&path, &json, &day, restore))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn archive_info(app: tauri::AppHandle) -> Result<(String, Vec<String>), String> {
    let path = archive_path(&app)?;
    Ok((
        path.to_string_lossy().into_owned(),
        history_files(&path.with_file_name("history"))?,
    ))
}

#[tauri::command]
pub async fn read_history(app: tauri::AppHandle, name: String) -> Result<String, String> {
    let dir = archive_path(&app)?.with_file_name("history");
    if !history_files(&dir)?.contains(&name) {
        return Err("找不到备份".into());
    }
    fs::read_to_string(dir.join(name)).map_err(|e| e.to_string())
}

/// 迁移或读取失败时，保留原件并复制独立备份。
#[tauri::command]
pub async fn backup_archive(
    app: tauri::AppHandle,
    corrupt: Option<bool>,
) -> Result<String, String> {
    let path = archive_path(&app)?;
    if !path.try_exists().map_err(|e| e.to_string())? {
        return Ok(String::new());
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let kind = if corrupt.unwrap_or(false) {
        "corrupt"
    } else {
        "before-migration"
    };
    let backup = path.with_file_name(format!("trips.{kind}-{stamp}.json"));
    let mut source = fs::File::open(&path).map_err(|e| e.to_string())?;
    let mut dest = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&backup)
        .map_err(|e| e.to_string())?;
    std::io::copy(&mut source, &mut dest).map_err(|e| e.to_string())?;
    dest.sync_all().map_err(|e| e.to_string())?;
    Ok(backup.to_string_lossy().into_owned())
}

fn check_export_path(archive: &Path, dest: &Path) -> Result<(), String> {
    // 即使档案已损坏，另存备份也不能绕过档案的写入保护。
    let Some(dir) = archive.parent() else {
        return Err("无法读取档案路径".into());
    };
    if !dir.try_exists().map_err(|e| e.to_string())? {
        return Ok(());
    }
    let dir = dir.canonicalize().map_err(|e| e.to_string())?;
    let parent = dest
        .parent()
        .ok_or("无效导出目录")?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if parent == dir
        && dest
            .file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case(ARCHIVE_FILE))
        || parent.starts_with(dir.join("history"))
    {
        return Err("请选择其他位置，避免覆盖本机档案或历史备份".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn write_text_file(
    app: tauri::AppHandle,
    path: String,
    contents: String,
) -> Result<(), String> {
    check_export_path(&archive_path(&app)?, Path::new(&path))?;
    write_atomic(Path::new(&path), &contents)
}

fn binary_export(body: &[u8]) -> Result<(&Path, &[u8]), String> {
    let mut fields = body.splitn(2, |b| *b == 0);
    let name =
        std::str::from_utf8(fields.next().unwrap_or_default()).map_err(|_| "无效导出路径")?;
    let data = fields.next().ok_or("导出数据不完整")?;
    if name.is_empty() || data.is_empty() {
        return Err("导出路径或内容为空".into());
    }
    Ok((Path::new(name), data))
}

#[tauri::command]
pub async fn write_binary_file(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err("需要二进制导出数据".into());
    };
    let (dest, contents) = binary_export(body)?;
    check_export_path(&archive_path(&app)?, dest)?;
    write_atomic(dest, contents)
}

#[tauri::command]
pub async fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(path).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_images(dir: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::new();
        collect_images(Path::new(&dir), 0, &mut out)?;
        out.sort();
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn collect_images(dir: &Path, depth: u32, out: &mut Vec<String>) -> Result<(), String> {
    if depth > MAX_DEPTH || out.len() >= MAX_IMAGES {
        return Ok(());
    }
    let entries = fs::read_dir(dir).map_err(|err| err.to_string())?;
    for entry in entries {
        if out.len() >= MAX_IMAGES {
            break;
        }
        let path = entry.map_err(|err| err.to_string())?.path();
        if path.is_dir() {
            collect_images(&path, depth + 1, out)?;
        } else if is_image(&path) {
            out.push(path.to_string_lossy().into_owned());
        }
    }
    Ok(())
}

fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| IMAGE_EXTS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn binary_export_retains_unicode_and_embedded_zeros() {
        let body = "足迹 2026.mp4\0\0\0data".as_bytes();
        let (path, bytes) = binary_export(body).unwrap();
        assert_eq!(path, Path::new("足迹 2026.mp4"));
        assert_eq!(bytes, b"\0\0data");
        for invalid in [b"".as_slice(), b"\0data", b"name", b"name\0", b"\xff\0data"] {
            assert!(binary_export(invalid).is_err());
        }
    }

    struct TempDir(PathBuf);
    impl TempDir {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "rail-folio-test-{}-{stamp}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn atomic_write_replaces_complete_archive_and_leaves_no_temp() {
        let dir = TempDir::new();
        let path = dir.0.join("trips.json");
        write_atomic(&path, "old").unwrap();
        write_atomic(&path, "new complete archive").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "new complete archive");
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn daily_snapshot_rolls_over_and_restore_keeps_previous_version() {
        let dir = TempDir::new();
        let path = dir.0.join("trips.json");
        let history = dir.0.join("history");
        write_atomic(&path, "first").unwrap();
        save_with_history(&path, "second", "2026-01-01", false).unwrap();
        save_with_history(&path, "third", "2026-01-01", false).unwrap();
        assert_eq!(
            fs::read_to_string(history.join("daily-2026-01-01.json")).unwrap(),
            "first"
        );
        save_with_history(&path, "restored", "2026-01-01", true).unwrap();
        let backups = history_files(&history).unwrap();
        assert_eq!(backups.len(), 2);
        let before = backups.iter().find(|n| n.starts_with("restore-")).unwrap();
        assert_eq!(fs::read_to_string(history.join(before)).unwrap(), "third");
        for day in 2..20 {
            save_with_history(&path, "next", &format!("2026-01-{day:02}"), false).unwrap();
        }
        assert_eq!(history_files(&history).unwrap().len(), HISTORY_LIMIT);
    }

    #[test]
    fn failed_snapshot_keeps_original_and_exports_cannot_overwrite_it() {
        let dir = TempDir::new();
        let path = dir.0.join("trips.json");
        write_atomic(&path, "original").unwrap();
        let history = dir.0.join("history");
        let daily = history.join("daily-2026-01-01.json");
        fs::create_dir_all(&daily).unwrap();
        assert!(save_with_history(&path, "bad", "2026-01-01", false).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "original");
        assert!(check_export_path(&path, &path).is_err());
        assert!(check_export_path(&path, &daily).is_err());
        assert!(check_export_path(&path, &dir.0.join("personal.json")).is_ok());
        assert!(!is_history_file("restore-1.json"));
        assert!(!is_history_file("daily-2026.json"));
    }

    #[test]
    fn failed_rename_preserves_destination_and_removes_temp() {
        let dir = TempDir::new();
        let path = dir.0.join("trips.json");
        fs::create_dir(&path).unwrap();
        fs::write(path.join("original"), "keep").unwrap();
        assert!(write_atomic(&path, "replacement").is_err());
        assert_eq!(fs::read_to_string(path.join("original")).unwrap(), "keep");
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn concurrent_writes_never_share_a_temp_file() {
        let dir = TempDir::new();
        let path = dir.0.join("trips.json");
        let a = "a".repeat(8192);
        let b = "b".repeat(8192);
        std::thread::scope(|scope| {
            scope.spawn(|| write_atomic(&path, &a).unwrap());
            scope.spawn(|| write_atomic(&path, &b).unwrap());
        });
        let result = fs::read_to_string(&path).unwrap();
        assert!(result == a || result == b);
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }
}
