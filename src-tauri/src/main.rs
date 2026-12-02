// The desktop app is a thin native window around the same game that runs in
// the browser. All game code lives in ../src (TypeScript).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Tower Infinite");
}
