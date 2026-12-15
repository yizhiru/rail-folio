mod commands;
mod ocr;
mod sync12306;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(ocr::OcrEngine::default())
        .invoke_handler(tauri::generate_handler![
            commands::load_archive,
            commands::save_archive,
            commands::archive_info,
            commands::read_history,
            commands::backup_archive,
            commands::write_text_file,
            commands::write_binary_file,
            commands::read_text_file,
            commands::list_images,
            ocr::ocr_images,
            ocr::ocr_model_status,
            ocr::ocr_download_models,
            ocr::ocr_import_models,
            ocr::ocr_open_model_dir,
            sync12306::sync_12306_orders,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
