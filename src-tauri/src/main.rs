#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use image::{codecs::jpeg::JpegEncoder, DynamicImage, ImageFormat, RgbaImage};
use std::{
    io::Cursor,
    path::{Path, PathBuf},
};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri_plugin_dialog::DialogExt;

const ENTRADA: [&str; 7] = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif"];

fn extension(ruta: &Path) -> String {
    ruta.extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn formato(ext: &str) -> Option<ImageFormat> {
    match ext {
        "png" => Some(ImageFormat::Png),
        "jpg" | "jpeg" => Some(ImageFormat::Jpeg),
        "webp" => Some(ImageFormat::WebP),
        "bmp" => Some(ImageFormat::Bmp),
        _ => None,
    }
}

/// Si el nombre elegido ya lleva una extensión compatible, manda esa;
/// si no, se añade la del formato seleccionado en la ventana.
fn resolver_destino(ruta: PathBuf, ext: &str) -> PathBuf {
    if formato(&extension(&ruta)).is_some() {
        return ruta;
    }
    let mut nombre = ruta.into_os_string();
    nombre.push(".");
    nombre.push(ext);
    nombre.into()
}

fn codificar(ancho: u32, alto: u32, rgba: Vec<u8>, f: ImageFormat) -> Result<Vec<u8>, String> {
    let img = RgbaImage::from_raw(ancho, alto, rgba)
        .ok_or("Los datos del lienzo no coinciden con su tamaño")?;
    // El lienzo siempre es opaco: descartar el canal alfa reduce el archivo.
    let img = DynamicImage::ImageRgb8(DynamicImage::ImageRgba8(img).to_rgb8());
    let mut salida = Cursor::new(Vec::new());
    if f == ImageFormat::Jpeg {
        img.write_with_encoder(JpegEncoder::new_with_quality(&mut salida, 92))
    } else {
        img.write_to(&mut salida, f)
    }
    .map_err(|e| e.to_string())?;
    Ok(salida.into_inner())
}

/// Recibe los píxeles RGBA en bruto, pregunta dónde guardar y escribe el archivo.
/// Devuelve la ruta, o `None` si se canceló el diálogo.
#[tauri::command]
async fn exportar(
    window: tauri::WebviewWindow,
    request: Request<'_>,
) -> Result<Option<String>, String> {
    let cabecera = |n: &str| {
        request
            .headers()
            .get(n)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned)
            .ok_or(format!("Falta el dato «{n}»"))
    };
    let ancho: u32 = cabecera("x-ancho")?.parse().map_err(|_| "Ancho no válido")?;
    let alto: u32 = cabecera("x-alto")?.parse().map_err(|_| "Alto no válido")?;
    let ext = cabecera("x-formato")?;
    formato(&ext).ok_or("Formato no compatible")?;
    let InvokeBody::Raw(rgba) = request.body() else {
        return Err("No se recibieron los píxeles del lienzo".into());
    };

    let elegido = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Exportar dibujo")
        .set_file_name(format!("dibujo.{ext}"))
        .add_filter(ext.to_uppercase(), &[ext.as_str()])
        .blocking_save_file();
    let Some(elegido) = elegido else {
        return Ok(None);
    };
    let ruta = resolver_destino(elegido.into_path().map_err(|e| e.to_string())?, &ext);
    let f = formato(&extension(&ruta)).ok_or("Formato no compatible")?;
    std::fs::write(&ruta, codificar(ancho, alto, rgba.clone(), f)?).map_err(|e| e.to_string())?;
    Ok(Some(ruta.display().to_string()))
}

/// Lee una imagen soltada sobre la ventana.
#[tauri::command]
async fn leer_imagen(ruta: PathBuf) -> Result<Response, String> {
    if !ENTRADA.contains(&extension(&ruta).as_str()) {
        return Err("Ese archivo no es una imagen compatible".into());
    }
    std::fs::read(&ruta).map(Response::new).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![exportar, leer_imagen])
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar Free Paint");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codifica_todos_los_formatos() {
        let rgba = [200, 30, 60, 255].repeat(16 * 9);
        for ext in ["png", "jpg", "webp", "bmp"] {
            let f = formato(ext).unwrap();
            let bytes = codificar(16, 9, rgba.clone(), f).unwrap();
            assert_eq!(image::guess_format(&bytes).unwrap(), f);
            let img = image::load_from_memory(&bytes).unwrap().to_rgb8();
            assert_eq!(img.dimensions(), (16, 9));
            let p = img.get_pixel(8, 4).0;
            for (a, b) in p.iter().zip([200u8, 30, 60]) {
                assert!(a.abs_diff(b) < 6, "{ext}: {p:?}");
            }
        }
    }

    #[test]
    fn rechaza_tamano_incoherente() {
        assert!(codificar(10, 10, vec![0; 8], ImageFormat::Png).is_err());
    }

    #[test]
    fn resuelve_la_extension() {
        let r = |p: &str| resolver_destino(p.into(), "png").display().to_string();
        assert_eq!(r("/a/gato"), "/a/gato.png");
        assert_eq!(r("/a/gato.v2"), "/a/gato.v2.png");
        assert_eq!(r("/a/gato.JPG"), "/a/gato.JPG");
    }
}
