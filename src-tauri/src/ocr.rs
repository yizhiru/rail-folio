//! 本机 OCR：PaddleOCR（PP-OCRv5 mobile）ONNX 模型 + ONNX Runtime，macOS 与 Windows 共用同一套实现。
//!
//! 模型不随安装包分发，由用户在应用内下载（或手动导入），存放在应用数据目录的 `ocr-models/` 下。

use image::{DynamicImage, ImageDecoder, ImageReader, RgbImage};
use paddle_ocr_rs::{ocr_lite::OcrLite, ocr_result::TextBlock};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

/// 模型缺失时 `ocr_images` 返回的错误文案，前端据此引导用户去下载。
pub const MODEL_MISSING: &str = "OCR 模型未安装，请先在「OCR 模型」里下载或导入";

const MODEL_DIR: &str = "ocr-models";
/// 检测时图片长边上限；识别用的是原图裁剪，不受影响。
const DETECT_MAX_SIDE: u32 = 1280;
/// 超大照片先缩小，避免内存和耗时失控。
const LOAD_MAX_SIDE: u32 = 3600;
const MIN_SIDE: u32 = 16;
/// 低于该置信度的文本块视为噪声丢弃。
const MIN_TEXT_SCORE: f32 = 0.3;
const MAX_WORKERS: usize = 4;

#[derive(Serialize, Clone)]
pub struct OcrItem {
    pub path: String,
    pub text: String,
    pub error: Option<String>,
}

struct ModelSpec {
    role: Role,
    label: &'static str,
    file: &'static str,
    size: u64,
    sha256: &'static str,
    urls: &'static [&'static str],
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Role {
    Det,
    Cls,
    Rec,
}

impl Role {
    fn as_str(self) -> &'static str {
        match self {
            Role::Det => "det",
            Role::Cls => "cls",
            Role::Rec => "rec",
        }
    }
}

const MODELS: [ModelSpec; 3] = [
    ModelSpec {
        role: Role::Det,
        label: "文字检测",
        file: "ch_PP-OCRv5_det_mobile.onnx",
        size: 4_819_576,
        sha256: "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae",
        urls: &[
            "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/master/onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx",
            "https://hf-mirror.com/ogkalu/ppocr-v5-onnx/resolve/main/ch_PP-OCRv5_mobile_det.onnx",
            "https://huggingface.co/ogkalu/ppocr-v5-onnx/resolve/main/ch_PP-OCRv5_mobile_det.onnx",
        ],
    },
    ModelSpec {
        role: Role::Cls,
        label: "方向分类",
        file: "ch_ppocr_mobile_v2.0_cls_mobile.onnx",
        size: 585_532,
        sha256: "e47acedf663230f8863ff1ab0e64dd2d82b838fceb5957146dab185a89d6215c",
        urls: &[
            "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/master/onnx/PP-OCRv4/cls/ch_ppocr_mobile_v2.0_cls_mobile.onnx",
            "https://hf-mirror.com/SWHL/RapidOCR/resolve/main/PP-OCRv1/ch_ppocr_mobile_v2.0_cls_infer.onnx",
            "https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv1/ch_ppocr_mobile_v2.0_cls_infer.onnx",
        ],
    },
    ModelSpec {
        role: Role::Rec,
        label: "文字识别",
        file: "ch_PP-OCRv5_rec_mobile.onnx",
        size: 16_631_306,
        sha256: "5825fc7ebf84ae7a412be049820b4d86d77620f204a041697b0494669b1742c5",
        urls: &[
            "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/master/onnx/PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile.onnx",
            "https://hf-mirror.com/ogkalu/ppocr-v5-onnx/resolve/main/ch_PP-OCRv5_rec_mobile_infer.onnx",
            "https://huggingface.co/ogkalu/ppocr-v5-onnx/resolve/main/ch_PP-OCRv5_rec_mobile_infer.onnx",
        ],
    },
];

fn spec_for(role: Role) -> &'static ModelSpec {
    MODELS
        .iter()
        .find(|spec| spec.role == role)
        .expect("每个角色都有对应模型")
}

fn model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join(MODEL_DIR))
}

#[derive(Clone)]
struct ModelPaths {
    det: PathBuf,
    cls: PathBuf,
    rec: PathBuf,
}

impl ModelPaths {
    fn in_dir(dir: &Path) -> Self {
        Self {
            det: dir.join(spec_for(Role::Det).file),
            cls: dir.join(spec_for(Role::Cls).file),
            rec: dir.join(spec_for(Role::Rec).file),
        }
    }

    fn all_present(&self) -> bool {
        [&self.det, &self.cls, &self.rec]
            .iter()
            .all(|path| file_len(path) > 0)
    }

    fn load(&self, threads: usize) -> Result<OcrLite, String> {
        let read = |path: &Path| {
            fs::read(path).map_err(|e| format!("读取模型失败 {}：{e}", path.display()))
        };
        // 从内存加载，避免路径里的非 ASCII 字符（如中文用户名）影响 ONNX Runtime。
        let (det, cls, rec) = (read(&self.det)?, read(&self.cls)?, read(&self.rec)?);
        let mut ocr = OcrLite::new();
        ocr.init_models_from_memory(&det, &cls, &rec, threads)
            .map_err(|e| format!("OCR 模型无法加载：{e}"))?;
        Ok(ocr)
    }
}

fn file_len(path: &Path) -> u64 {
    fs::metadata(path).map(|meta| meta.len()).unwrap_or(0)
}

// ---------------------------------------------------------------------------
// 引擎：每个识别线程独占一个 OcrLite（detect 需要 &mut），用完放回池里复用。
// ---------------------------------------------------------------------------

#[derive(Default)]
struct EngineInner {
    pool: Mutex<Vec<OcrLite>>,
    generation: AtomicU64,
}

#[derive(Clone, Default)]
pub struct OcrEngine(Arc<EngineInner>);

impl OcrEngine {
    /// 模型文件变化后丢弃已加载的会话。
    fn reset(&self) {
        self.0.generation.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut pool) = self.0.pool.lock() {
            pool.clear();
        }
    }

    fn acquire(&self, models: &ModelPaths, threads: usize) -> Result<Lease, String> {
        let generation = self.0.generation.load(Ordering::SeqCst);
        let pooled = self.0.pool.lock().ok().and_then(|mut pool| pool.pop());
        let ocr = match pooled {
            Some(ocr) => ocr,
            None => models.load(threads)?,
        };
        Ok(Lease {
            engine: Arc::clone(&self.0),
            ocr: Some(ocr),
            generation,
        })
    }
}

struct Lease {
    engine: Arc<EngineInner>,
    ocr: Option<OcrLite>,
    generation: u64,
}

impl Lease {
    fn ocr(&mut self) -> &mut OcrLite {
        self.ocr.as_mut().expect("lease 在 drop 前一定持有会话")
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        let Some(ocr) = self.ocr.take() else { return };
        if self.engine.generation.load(Ordering::SeqCst) != self.generation {
            return;
        }
        if let Ok(mut pool) = self.engine.pool.lock() {
            pool.push(ocr);
        }
    }
}

// ---------------------------------------------------------------------------
// 识别
// ---------------------------------------------------------------------------

/// 在后台线程池里并行识别，每张完成立即通过 channel 推给前端，不阻塞主线程。
#[tauri::command]
pub async fn ocr_images(
    app: AppHandle,
    engine: State<'_, OcrEngine>,
    paths: Vec<String>,
    on_item: Channel<OcrItem>,
) -> Result<(), String> {
    let models = ModelPaths::in_dir(&model_dir(&app)?);
    if !models.all_present() {
        return Err(MODEL_MISSING.into());
    }
    let engine = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let cores = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(2);
        let workers = cores.clamp(1, MAX_WORKERS).min(paths.len().max(1));
        let threads = (cores / workers).max(1);
        let queue = Arc::new(Mutex::new(paths.into_iter()));
        std::thread::scope(|scope| {
            for _ in 0..workers {
                let queue = Arc::clone(&queue);
                let on_item = on_item.clone();
                let engine = engine.clone();
                let models = models.clone();
                scope.spawn(move || loop {
                    let next = queue.lock().ok().and_then(|mut iter| iter.next());
                    let Some(path) = next else { break };
                    let _ = on_item.send(ocr_one(&engine, &models, threads, path));
                });
            }
        });
    })
    .await
    .map_err(|e| e.to_string())
}

fn ocr_one(engine: &OcrEngine, models: &ModelPaths, threads: usize, path: String) -> OcrItem {
    let result = engine
        .acquire(models, threads)
        .and_then(|mut lease| recognize(lease.ocr(), &path));
    match result {
        Ok(text) => OcrItem {
            path,
            text,
            error: None,
        },
        Err(error) => OcrItem {
            path,
            text: String::new(),
            error: Some(error),
        },
    }
}

fn recognize(ocr: &mut OcrLite, path: &str) -> Result<String, String> {
    let image = load_image(path)?;
    let result = ocr
        .detect_angle_rollback(&image, 50, DETECT_MAX_SIDE, 0.5, 0.3, 1.6, true, false, 0.8)
        .map_err(|e| e.to_string())?;
    Ok(blocks_to_text(result.text_blocks))
}

fn load_image(path: &str) -> Result<RgbImage, String> {
    let is_heic = Path::new(path)
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "heic" | "heif"))
        .unwrap_or(false);
    if is_heic {
        return load_heic(path);
    }
    decode_image(Path::new(path))
}

/// 按 EXIF 方向摆正（手机拍的票），超大图缩小后转 RGB。
fn decode_image(path: &Path) -> Result<RgbImage, String> {
    let reader = ImageReader::open(path)
        .map_err(|e| format!("无法读取图片：{e}"))?
        .with_guessed_format()
        .map_err(|e| format!("无法读取图片：{e}"))?;
    let mut decoder = reader
        .into_decoder()
        .map_err(|e| format!("不支持的图片格式：{e}"))?;
    let orientation = decoder.orientation().ok();
    let mut image =
        DynamicImage::from_decoder(decoder).map_err(|e| format!("图片解码失败：{e}"))?;
    if let Some(orientation) = orientation {
        image.apply_orientation(orientation);
    }
    if image.width().min(image.height()) < MIN_SIDE {
        return Err("图片太小，无法识别".into());
    }
    if image.width().max(image.height()) > LOAD_MAX_SIDE {
        image = image.resize(
            LOAD_MAX_SIDE,
            LOAD_MAX_SIDE,
            image::imageops::FilterType::Triangle,
        );
    }
    Ok(image.to_rgb8())
}

#[cfg(target_os = "macos")]
fn load_heic(path: &str) -> Result<RgbImage, String> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let tmp = std::env::temp_dir().join(format!(
        "rail-folio-heic-{}-{}.png",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    // macOS 自带 sips 能解 HEIC；解码完立即删除临时文件。
    let output = std::process::Command::new("sips")
        .args(["-s", "format", "png", path, "--out"])
        .arg(&tmp)
        .output()
        .map_err(|e| format!("无法转换 HEIC：{e}"))?;
    let result = if output.status.success() {
        decode_image(&tmp)
    } else {
        Err(format!(
            "HEIC 转换失败：{}",
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    };
    let _ = fs::remove_file(&tmp);
    result
}

#[cfg(not(target_os = "macos"))]
fn load_heic(_path: &str) -> Result<RgbImage, String> {
    Err("暂不支持 HEIC / HEIF，请先转成 JPG 或 PNG".into())
}

/// 把检测到的文本块按阅读顺序拼成多行文本：同一水平带内按 x 排序、空格连接，行间换行。
fn blocks_to_text(blocks: Vec<TextBlock>) -> String {
    struct Cell {
        left: f32,
        center_y: f32,
        height: f32,
        text: String,
    }
    let mut cells: Vec<Cell> = blocks
        .into_iter()
        .filter(|block| {
            !block.text.trim().is_empty()
                && (block.text_score.is_nan() || block.text_score >= MIN_TEXT_SCORE)
        })
        .filter_map(|block| {
            let xs = block.box_points.iter().map(|p| p.x as f32);
            let ys = block.box_points.iter().map(|p| p.y as f32);
            let left = xs.fold(f32::INFINITY, f32::min);
            let top = ys.clone().fold(f32::INFINITY, f32::min);
            let bottom = ys.fold(f32::NEG_INFINITY, f32::max);
            if !left.is_finite() || !top.is_finite() || !bottom.is_finite() {
                return None;
            }
            Some(Cell {
                left,
                center_y: (top + bottom) / 2.0,
                height: (bottom - top).max(1.0),
                text: block.text.trim().to_string(),
            })
        })
        .collect();
    cells.sort_by(|a, b| a.center_y.total_cmp(&b.center_y));

    let mut lines: Vec<Vec<Cell>> = Vec::new();
    for cell in cells {
        let joined = lines.last().is_some_and(|line| {
            let n = line.len() as f32;
            let center = line.iter().map(|c| c.center_y).sum::<f32>() / n;
            let height = line.iter().map(|c| c.height).sum::<f32>() / n;
            (cell.center_y - center).abs() <= 0.5 * height.min(cell.height)
        });
        if joined {
            lines.last_mut().expect("刚检查过非空").push(cell);
        } else {
            lines.push(vec![cell]);
        }
    }
    lines
        .into_iter()
        .map(|mut line| {
            line.sort_by(|a, b| a.left.total_cmp(&b.left));
            line.into_iter()
                .map(|cell| cell.text)
                .collect::<Vec<_>>()
                .join(" ")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

// ---------------------------------------------------------------------------
// 模型管理：状态、下载、手动导入
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrModelFile {
    role: &'static str,
    label: &'static str,
    file: &'static str,
    /// 手动下载地址。
    url: &'static str,
    present: bool,
    size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrModelStatus {
    ready: bool,
    dir: String,
    files: Vec<OcrModelFile>,
}

fn status_in(dir: &Path) -> OcrModelStatus {
    let files: Vec<OcrModelFile> = MODELS
        .iter()
        .map(|spec| {
            let size = file_len(&dir.join(spec.file));
            OcrModelFile {
                role: spec.role.as_str(),
                label: spec.label,
                file: spec.file,
                url: spec.urls[0],
                present: size > 0,
                size,
            }
        })
        .collect();
    OcrModelStatus {
        ready: files.iter().all(|file| file.present),
        dir: dir.to_string_lossy().into_owned(),
        files,
    }
}

#[tauri::command]
pub async fn ocr_model_status(app: AppHandle) -> Result<OcrModelStatus, String> {
    Ok(status_in(&model_dir(&app)?))
}

#[tauri::command]
pub async fn ocr_open_model_dir(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let dir = model_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OcrDownloadProgress {
    file_index: usize,
    file_count: usize,
    label: &'static str,
    downloaded: u64,
    total: u64,
}

/// 下载缺失的模型文件；已存在的跳过。每个文件先写 `.part`，校验 SHA-256 通过后才改名生效。
#[tauri::command]
pub async fn ocr_download_models(
    app: AppHandle,
    engine: State<'_, OcrEngine>,
    on_progress: Channel<OcrDownloadProgress>,
) -> Result<OcrModelStatus, String> {
    let dir = model_dir(&app)?;
    let engine = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let missing: Vec<&ModelSpec> = MODELS
            .iter()
            .filter(|spec| file_len(&dir.join(spec.file)) == 0)
            .collect();
        let file_count = missing.len();
        for (index, spec) in missing.into_iter().enumerate() {
            let mut last_sent = Instant::now() - Duration::from_secs(1);
            download_model(spec, &dir, &mut |downloaded, total| {
                let done = downloaded >= total;
                if done || last_sent.elapsed() >= Duration::from_millis(120) {
                    last_sent = Instant::now();
                    let _ = on_progress.send(OcrDownloadProgress {
                        file_index: index + 1,
                        file_count,
                        label: spec.label,
                        downloaded,
                        total,
                    });
                }
            })?;
        }
        engine.reset();
        Ok(status_in(&dir))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn http_agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .provider(ureq::tls::TlsProvider::NativeTls)
                .build(),
        )
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        // 整个文件的上限：某个源中途卡住时，超时后才会换下一个源。
        .timeout_recv_body(Some(Duration::from_secs(300)))
        .build()
        .into()
}

fn download_model(
    spec: &ModelSpec,
    dir: &Path,
    on_progress: &mut dyn FnMut(u64, u64),
) -> Result<(), String> {
    let agent = http_agent();
    let mut failures = Vec::new();
    for url in spec.urls {
        match download_from(&agent, url, spec, dir, on_progress) {
            Ok(()) => return Ok(()),
            Err(err) => failures.push(format!("{url}：{err}")),
        }
    }
    Err(format!(
        "下载「{}」失败，可以手动下载后用「导入模型文件」。\n{}",
        spec.label,
        failures.join("\n")
    ))
}

fn download_from(
    agent: &ureq::Agent,
    url: &str,
    spec: &ModelSpec,
    dir: &Path,
    on_progress: &mut dyn FnMut(u64, u64),
) -> Result<(), String> {
    let response = agent.get(url).call().map_err(|e| e.to_string())?;
    let total = response.body().content_length().unwrap_or(spec.size);
    let mut reader = response.into_body().into_reader();

    let part = dir.join(format!("{}.part", spec.file));
    let result = (|| -> Result<(), String> {
        let mut file = fs::File::create(&part).map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut buffer = vec![0u8; 64 * 1024];
        let mut downloaded = 0u64;
        loop {
            let n = reader.read(&mut buffer).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            hasher.update(&buffer[..n]);
            file.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
            downloaded += n as u64;
            on_progress(downloaded, total.max(downloaded));
        }
        file.sync_all().map_err(|e| e.to_string())?;
        let digest = hex(&hasher.finalize());
        if !digest.eq_ignore_ascii_case(spec.sha256) {
            return Err("文件校验失败（下载不完整或被篡改）".into());
        }
        fs::rename(&part, dir.join(spec.file)).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&part);
    }
    result
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// 手动导入：选中的 `.onnx` 文件（或包含它们的文件夹）按文件名里的 det / cls / rec 归类，
/// 通过试加载后才覆盖现有模型。
#[tauri::command]
pub async fn ocr_import_models(
    app: AppHandle,
    engine: State<'_, OcrEngine>,
    paths: Vec<String>,
) -> Result<OcrModelStatus, String> {
    let dir = model_dir(&app)?;
    let engine = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let mut candidates = Vec::new();
        for path in &paths {
            collect_onnx(Path::new(path), 0, &mut candidates);
        }
        let picked: Vec<(Role, PathBuf)> = [Role::Det, Role::Cls, Role::Rec]
            .into_iter()
            .filter_map(|role| pick_for_role(role, &candidates).map(|path| (role, path)))
            .collect();
        if picked.is_empty() {
            return Err(
                "没有找到可用的模型文件：文件名需要包含 det、cls 或 rec，且扩展名为 .onnx".into(),
            );
        }

        // 先复制成 `.import`，验证通过再改名，避免坏模型覆盖掉能用的。
        let staged: Vec<(Role, PathBuf)> = picked
            .iter()
            .map(|(role, source)| {
                let temp = dir.join(format!("{}.import", spec_for(*role).file));
                fs::copy(source, &temp)
                    .map(|_| (*role, temp))
                    .map_err(|e| format!("复制 {} 失败：{e}", source.display()))
            })
            .collect::<Result<_, _>>()?;
        let cleanup = |staged: &[(Role, PathBuf)]| {
            for (_, temp) in staged {
                let _ = fs::remove_file(temp);
            }
        };

        let installed = ModelPaths::in_dir(&dir);
        let pick = |role: Role, current: &PathBuf| {
            staged
                .iter()
                .find(|(r, _)| *r == role)
                .map(|(_, temp)| temp.clone())
                .unwrap_or_else(|| current.clone())
        };
        let trial = ModelPaths {
            det: pick(Role::Det, &installed.det),
            cls: pick(Role::Cls, &installed.cls),
            rec: pick(Role::Rec, &installed.rec),
        };
        if trial.all_present() {
            if let Err(err) = trial.load(1) {
                cleanup(&staged);
                return Err(err);
            }
        }
        for (role, temp) in &staged {
            if let Err(err) = fs::rename(temp, dir.join(spec_for(*role).file)) {
                cleanup(&staged);
                return Err(err.to_string());
            }
        }
        engine.reset();
        Ok(status_in(&dir))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn collect_onnx(path: &Path, depth: u32, out: &mut Vec<PathBuf>) {
    if path.is_dir() {
        if depth > 2 {
            return;
        }
        let Ok(entries) = fs::read_dir(path) else {
            return;
        };
        for entry in entries.flatten() {
            collect_onnx(&entry.path(), depth + 1, out);
        }
    } else if path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("onnx"))
    {
        out.push(path.to_path_buf());
    }
}

fn role_of(name: &str) -> Option<Role> {
    let name = name.to_ascii_lowercase();
    if name.contains("cls") {
        Some(Role::Cls)
    } else if name.contains("det") {
        Some(Role::Det)
    } else if name.contains("rec") {
        Some(Role::Rec)
    } else {
        None
    }
}

/// 同一角色有多个候选时：与标准文件名一致的优先，其次名字含 mobile 的，最后按文件名排序取第一个。
fn pick_for_role(role: Role, candidates: &[PathBuf]) -> Option<PathBuf> {
    let standard = spec_for(role).file;
    let mut matching: Vec<&PathBuf> = candidates
        .iter()
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .and_then(role_of)
                == Some(role)
        })
        .collect();
    matching.sort_by_key(|path| {
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        (
            name != standard.to_ascii_lowercase(),
            !name.contains("mobile"),
            name,
        )
    });
    matching.first().map(|path| (*path).clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use paddle_ocr_rs::ocr_result::Point;

    fn block(text: &str, x: u32, y: u32, w: u32, h: u32, score: f32) -> TextBlock {
        TextBlock {
            box_points: vec![
                Point { x, y },
                Point { x: x + w, y },
                Point { x: x + w, y: y + h },
                Point { x, y: y + h },
            ],
            box_score: 1.0,
            angle_index: 0,
            angle_score: 1.0,
            text: text.into(),
            text_score: score,
        }
    }

    #[test]
    fn same_row_blocks_join_left_to_right_and_rows_break() {
        let text = blocks_to_text(vec![
            block("北京南站", 700, 34, 180, 58, 1.0),
            block("2025年03月15日08:00开", 50, 190, 500, 58, 1.0),
            block("G1234", 414, 32, 150, 58, 1.0),
            block("上海虹桥站", 57, 35, 230, 56, 1.0),
        ]);
        assert_eq!(text, "上海虹桥站 G1234 北京南站\n2025年03月15日08:00开");
    }

    #[test]
    fn slightly_skewed_row_still_joins() {
        let text = blocks_to_text(vec![
            block("右", 400, 108, 100, 50, 0.9),
            block("左", 50, 100, 100, 50, 0.9),
        ]);
        assert_eq!(text, "左 右");
    }

    #[test]
    fn drops_empty_and_low_confidence_blocks() {
        let text = blocks_to_text(vec![
            block("  ", 0, 0, 10, 10, 1.0),
            block("噪声", 0, 100, 40, 20, 0.1),
            block("车票", 0, 200, 40, 20, 0.9),
        ]);
        assert_eq!(text, "车票");
    }

    #[test]
    fn empty_input_gives_empty_text() {
        assert_eq!(blocks_to_text(Vec::new()), "");
    }

    #[test]
    fn classifies_model_files_by_name() {
        let names = [
            "ch_PP-OCRv5_det_mobile.onnx",
            "ch_PP-OCRv5_mobile_det.onnx",
            "ch_ppocr_mobile_v2.0_cls_infer.onnx",
            "ch_PP-OCRv5_rec_mobile_infer.onnx",
            "readme.onnx",
        ];
        let candidates: Vec<PathBuf> = names.iter().map(PathBuf::from).collect();
        assert_eq!(
            pick_for_role(Role::Det, &candidates),
            Some(PathBuf::from("ch_PP-OCRv5_det_mobile.onnx"))
        );
        assert_eq!(
            pick_for_role(Role::Cls, &candidates),
            Some(PathBuf::from("ch_ppocr_mobile_v2.0_cls_infer.onnx"))
        );
        assert_eq!(
            pick_for_role(Role::Rec, &candidates),
            Some(PathBuf::from("ch_PP-OCRv5_rec_mobile_infer.onnx"))
        );
        assert_eq!(role_of("readme.onnx"), None);
    }

    #[test]
    fn model_table_is_consistent() {
        for spec in &MODELS {
            assert_eq!(spec.sha256.len(), 64, "{}", spec.file);
            assert!(spec.size > 0 && !spec.urls.is_empty());
            assert_eq!(role_of(spec.file), Some(spec.role), "{}", spec.file);
        }
    }

    /// 联网测试：用最小的方向分类模型，逐个下载源验证能下到、SHA-256 与表里一致。
    /// `cargo test -- --ignored` 时运行。
    #[test]
    #[ignore = "需要联网"]
    fn every_source_serves_the_pinned_model() {
        let dir = std::env::temp_dir().join(format!("rail-folio-ocr-dl-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let spec = spec_for(Role::Cls);
        let agent = http_agent();
        for url in spec.urls {
            let mut last = (0, 0);
            download_from(&agent, url, spec, &dir, &mut |done, total| {
                last = (done, total)
            })
            .unwrap_or_else(|e| panic!("{url} 下载失败：{e}"));
            assert_eq!(file_len(&dir.join(spec.file)), spec.size, "{url}");
            assert_eq!(last.0, spec.size, "{url}");
            assert!(!dir.join(format!("{}.part", spec.file)).exists());
            fs::remove_file(dir.join(spec.file)).unwrap();
        }
        let _ = fs::remove_dir_all(&dir);
    }

    /// 浏览器测试生成的合成票面，不读取用户档案。仅显式执行时下载模型。
    #[test]
    #[ignore = "需要联网及 npm run test:e2e 生成的匿名票面"]
    fn anonymous_ticket_recognition() {
        let image = Path::new(env!("CARGO_MANIFEST_DIR")).join("../test-results/ticket.png");
        assert!(image.is_file(), "请先运行 npm run test:e2e");
        let dir = std::env::temp_dir().join(format!("rail-folio-fixture-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let result = (|| -> Result<String, String> {
            for spec in &MODELS {
                download_model(spec, &dir, &mut |_, _| {})?;
            }
            let paths = ModelPaths {
                det: dir.join(spec_for(Role::Det).file),
                cls: dir.join(spec_for(Role::Cls).file),
                rec: dir.join(spec_for(Role::Rec).file),
            };
            let mut ocr = paths.load(2)?;
            recognize(&mut ocr, image.to_str().unwrap())
        })();
        let _ = fs::remove_dir_all(&dir);
        let text = result.unwrap().replace(char::is_whitespace, "");
        for expected in ["上海虹桥", "南京南", "G123", "09:00"] {
            assert!(text.contains(expected), "未识别 {expected}: {text}");
        }
    }

    /// 真实模型冒烟测试：设置 `RAIL_FOLIO_OCR_MODELS`（模型目录）和 `RAIL_FOLIO_OCR_IMAGE`（图片）后运行。
    #[test]
    fn smoke_with_real_models() {
        let (Ok(models), Ok(image)) = (
            std::env::var("RAIL_FOLIO_OCR_MODELS"),
            std::env::var("RAIL_FOLIO_OCR_IMAGE"),
        ) else {
            return;
        };
        let paths = ModelPaths {
            det: Path::new(&models).join(spec_for(Role::Det).file),
            cls: Path::new(&models).join(spec_for(Role::Cls).file),
            rec: Path::new(&models).join(spec_for(Role::Rec).file),
        };
        let mut ocr = paths.load(2).expect("模型应能加载");
        let text = recognize(&mut ocr, &image).expect("应能识别");
        println!("{text}");
        assert!(!text.is_empty());
    }
}
