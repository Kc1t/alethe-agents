use std::ptr;
use std::thread;
use std::time::Duration;
use windows_sys::Win32::Foundation::GlobalFree;
use windows_sys::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    RegisterClipboardFormatW, SetClipboardData,
};
use windows_sys::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
};
use windows_sys::Win32::System::Ole::{CF_DIB, CF_HDROP, CF_UNICODETEXT};
use windows_sys::Win32::UI::Shell::{DragQueryFileW, HDROP};

use super::ClipboardPayload;

const CF_UNICODETEXT_U32: u32 = CF_UNICODETEXT as u32;
const CF_HDROP_U32: u32 = CF_HDROP as u32;
const CF_DIB_U32: u32 = CF_DIB as u32;

struct ClipboardGuard;

impl Drop for ClipboardGuard {
    fn drop(&mut self) {
        unsafe {
            CloseClipboard();
        }
    }
}

fn open_clipboard() -> Result<ClipboardGuard, String> {
    for _ in 0..20 {
        let opened = unsafe { OpenClipboard(ptr::null_mut()) };
        if opened != 0 {
            return Ok(ClipboardGuard);
        }
        thread::sleep(Duration::from_millis(15));
    }
    Err("clipboard ocupado".to_string())
}

pub fn write_text(text: &str) -> Result<(), String> {
    let _guard = open_clipboard()?;
    let mut wide = text.encode_utf16().collect::<Vec<u16>>();
    wide.push(0);
    let size_bytes = wide.len() * std::mem::size_of::<u16>();

    let handle = unsafe { GlobalAlloc(GMEM_MOVEABLE, size_bytes) };
    if handle.is_null() {
        return Err("GlobalAlloc clipboard failed".to_string());
    }

    let locked = unsafe { GlobalLock(handle) } as *mut u16;
    if locked.is_null() {
        unsafe {
            GlobalFree(handle);
        }
        return Err("GlobalLock clipboard failed".to_string());
    }

    unsafe {
        locked.copy_from_nonoverlapping(wide.as_ptr(), wide.len());
        GlobalUnlock(handle);
    }

    let emptied = unsafe { EmptyClipboard() };
    if emptied == 0 {
        unsafe {
            GlobalFree(handle);
        }
        return Err("EmptyClipboard failed".to_string());
    }

    let stored = unsafe { SetClipboardData(CF_UNICODETEXT_U32, handle) };
    if stored.is_null() {
        unsafe {
            GlobalFree(handle);
        }
        return Err("SetClipboardData failed".to_string());
    }

    Ok(())
}

pub fn read_text() -> Result<String, String> {
    let _guard = open_clipboard()?;
    let available = unsafe { IsClipboardFormatAvailable(CF_UNICODETEXT_U32) };
    if available == 0 {
        return Ok(String::new());
    }
    read_unicode_text_locked()
}

/// Reads CF_UNICODETEXT assuming the clipboard is already open.
fn read_unicode_text_locked() -> Result<String, String> {
    let handle = unsafe { GetClipboardData(CF_UNICODETEXT_U32) };
    if handle.is_null() {
        return Err("GetClipboardData failed".to_string());
    }

    let locked = unsafe { GlobalLock(handle) } as *const u16;
    if locked.is_null() {
        return Err("GlobalLock clipboard failed".to_string());
    }

    let mut len = 0usize;
    unsafe {
        while *locked.add(len) != 0 {
            len += 1;
        }
        let slice = std::slice::from_raw_parts(locked, len);
        let text = String::from_utf16_lossy(slice);
        GlobalUnlock(handle);
        Ok(text)
    }
}

/// Lists the CF_HDROP paths (files copied in Windows Explorer).
fn read_hdrop_paths() -> Result<Vec<String>, String> {
    let handle = unsafe { GetClipboardData(CF_HDROP_U32) };
    if handle.is_null() {
        return Err("GetClipboardData failed".to_string());
    }
    let hdrop = handle as HDROP;

    let count = unsafe { DragQueryFileW(hdrop, u32::MAX, ptr::null_mut(), 0) };
    let mut paths = Vec::with_capacity(count as usize);
    for i in 0..count {
        let len = unsafe { DragQueryFileW(hdrop, i, ptr::null_mut(), 0) };
        if len == 0 {
            continue;
        }
        let mut buf = vec![0u16; len as usize + 1];
        let written = unsafe { DragQueryFileW(hdrop, i, buf.as_mut_ptr(), buf.len() as u32) };
        if written == 0 {
            continue;
        }
        paths.push(String::from_utf16_lossy(&buf[..written as usize]));
    }
    Ok(paths)
}

/// Reads the raw bytes of a clipboard format already checked as
/// available (via GlobalLock/GlobalSize).
fn read_format_bytes(format: u32) -> Result<Vec<u8>, String> {
    let handle = unsafe { GetClipboardData(format) };
    if handle.is_null() {
        return Err("GetClipboardData failed".to_string());
    }
    let size = unsafe { GlobalSize(handle) };
    let locked = unsafe { GlobalLock(handle) } as *const u8;
    if locked.is_null() {
        return Err("GlobalLock clipboard failed".to_string());
    }
    let bytes = unsafe {
        let slice = std::slice::from_raw_parts(locked, size);
        let owned = slice.to_vec();
        GlobalUnlock(handle);
        owned
    };
    Ok(bytes)
}

fn write_bytes_to_temp_png(bytes: &[u8]) -> Result<String, String> {
    let path =
        std::env::temp_dir().join(format!("alethe-clipboard-img-{}.png", nanoid::nanoid!(8)));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Reads the registered "PNG" clipboard format that Chrome/Edge put on the clipboard.
fn read_registered_png() -> Option<Result<String, String>> {
    let name: Vec<u16> = "PNG".encode_utf16().chain(std::iter::once(0)).collect();
    let format = unsafe { RegisterClipboardFormatW(name.as_ptr()) };
    if format == 0 || unsafe { IsClipboardFormatAvailable(format) } == 0 {
        return None;
    }
    Some(read_format_bytes(format).and_then(|bytes| write_bytes_to_temp_png(&bytes)))
}

fn read_dib_as_png() -> Result<String, String> {
    let dib = read_format_bytes(CF_DIB_U32)?;
    if dib.len() < 40 {
        return Err("invalid DIB data".to_string());
    }

    let header_size = u32::from_le_bytes(dib[0..4].try_into().unwrap()) as usize;
    let bit_count = u16::from_le_bytes(dib[14..16].try_into().unwrap());
    let colors_used = u32::from_le_bytes(dib[32..36].try_into().unwrap());
    let palette_entries = if colors_used != 0 {
        colors_used as usize
    } else if bit_count <= 8 {
        1usize << bit_count
    } else {
        0
    };
    let pixel_offset = 14 + header_size + palette_entries * 4;
    let file_size = 14 + dib.len();

    let mut bmp = Vec::with_capacity(file_size);
    bmp.extend_from_slice(b"BM");
    bmp.extend_from_slice(&(file_size as u32).to_le_bytes());
    bmp.extend_from_slice(&0u16.to_le_bytes());
    bmp.extend_from_slice(&0u16.to_le_bytes());
    bmp.extend_from_slice(&(pixel_offset as u32).to_le_bytes());
    bmp.extend_from_slice(&dib);

    let img = image::load_from_memory_with_format(&bmp, image::ImageFormat::Bmp)
        .map_err(|e| e.to_string())?;
    let path =
        std::env::temp_dir().join(format!("alethe-clipboard-img-{}.png", nanoid::nanoid!(8)));
    img.save_with_format(&path, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

pub fn read_payload() -> Result<ClipboardPayload, String> {
    let _guard = open_clipboard()?;

    if unsafe { IsClipboardFormatAvailable(CF_UNICODETEXT_U32) } != 0 {
        return read_unicode_text_locked().map(|text| ClipboardPayload::Text { text });
    }

    if unsafe { IsClipboardFormatAvailable(CF_HDROP_U32) } != 0 {
        return read_hdrop_paths().map(|paths| ClipboardPayload::Paths { paths });
    }

    if let Some(result) = read_registered_png() {
        return result.map(|path| ClipboardPayload::Image { path });
    }

    if unsafe { IsClipboardFormatAvailable(CF_DIB_U32) } != 0 {
        return read_dib_as_png().map(|path| ClipboardPayload::Image { path });
    }

    Ok(ClipboardPayload::Empty)
}
