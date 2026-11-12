//! Desktop shell for the Retail IMS web app.
//!
//! The web bundle does all the work. The only native piece is where the
//! refresh token lives: the OS credential store rather than localStorage, so
//! another process reading the WebView profile on disk cannot lift a session.

use keyring::Entry;

const KEYCHAIN_SERVICE: &str = "com.softdigitconsulting.ims";
const KEYCHAIN_ACCOUNT: &str = "refresh-token";

fn entry() -> Result<Entry, String> {
    Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT).map_err(|e| e.to_string())
}

#[tauri::command]
fn refresh_token_get() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn refresh_token_set(token: String) -> Result<(), String> {
    entry()?.set_password(&token).map_err(|e| e.to_string())
}

#[tauri::command]
fn refresh_token_clear() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            refresh_token_get,
            refresh_token_set,
            refresh_token_clear
        ])
        .run(tauri::generate_context!())
        .expect("error while running the Retail IMS desktop app");
}
