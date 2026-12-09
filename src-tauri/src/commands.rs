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
fn write_atomic(path: &Path, contents: &str) -> Result<(), String> {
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
        file.write_all(contents.as_bytes())?;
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
    if !path.exists() {
        return Ok(String::new());
    }
    fs::read_to_string(path).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_archive(app: tauri::AppHandle, json: String) -> Result<(), String> {
    let path = archive_path(&app)?;
    write_atomic(&path, &json)
}

/// 档案损坏时把原文件改名保留，返回备份路径；前端随后从空档案开始。
#[tauri::command]
pub async fn backup_archive(
    app: tauri::AppHandle,
    preserve: Option<bool>,
) -> Result<String, String> {
    let path = archive_path(&app)?;
    if !path.exists() {
        return Ok(String::new());
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let kind = if preserve.unwrap_or(false) {
        "before-migration"
    } else {
        "corrupt"
    };
    let backup = path.with_file_name(format!("trips.{kind}-{stamp}.json"));
    if preserve.unwrap_or(false) {
        let mut source = fs::File::open(&path).map_err(|e| e.to_string())?;
        let mut dest = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&backup)
            .map_err(|e| e.to_string())?;
        std::io::copy(&mut source, &mut dest).map_err(|e| e.to_string())?;
        dest.sync_all().map_err(|e| e.to_string())?;
    } else {
        fs::rename(&path, &backup).map_err(|e| e.to_string())?;
    }
    Ok(backup.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn write_text_file(path: String, contents: String) -> Result<(), String> {
    write_atomic(Path::new(&path), &contents)
}

#[tauri::command]
pub async fn write_binary_file(path: String, contents: Vec<u8>) -> Result<(), String> {
    let dest = Path::new(&path);
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(dest, contents).map_err(|e| e.to_string())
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
