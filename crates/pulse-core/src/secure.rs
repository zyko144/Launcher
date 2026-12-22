//! Secrets de Pulse (clés Steam, SteamGridDB) chiffrés sur le disque avec la protection de Windows (DPAPI) :
//! seul ton compte Windows, sur ce PC, peut les relire. Un autre programme qui copie le fichier ne lit rien.

const PREFIX: &str = "dpapi:";

/// Chiffre un secret pour le fichier de Pulse. Vide reste vide.
#[cfg(windows)]
pub fn protect(s: &str) -> String {
    use base64::Engine;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CRYPT_INTEGER_BLOB};
    if s.is_empty() || s.starts_with(PREFIX) { return s.to_string(); }
    let mut data = s.as_bytes().to_vec();
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_mut_ptr() };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    // 1 = CRYPTPROTECT_UI_FORBIDDEN : jamais de fenêtre.
    let ok = unsafe { CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 1, &mut out) };
    if ok == 0 || out.pbData.is_null() { return s.to_string(); }
    let bytes = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize) }.to_vec();
    unsafe { LocalFree(out.pbData as _); }
    format!("{PREFIX}{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Relit un secret. Illisible (autre PC, autre compte Windows) : vide, il faudra le redonner.
#[cfg(windows)]
pub fn reveal(s: &str) -> String {
    use base64::Engine;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB};
    let Some(b64) = s.strip_prefix(PREFIX) else { return s.to_string() };
    let Ok(mut data) = base64::engine::general_purpose::STANDARD.decode(b64) else { return String::new() };
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_mut_ptr() };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    let ok = unsafe { CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 1, &mut out) };
    if ok == 0 || out.pbData.is_null() { return String::new(); }
    let bytes = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize) }.to_vec();
    unsafe { LocalFree(out.pbData as _); }
    String::from_utf8(bytes).unwrap_or_default()
}

#[cfg(not(windows))]
pub fn protect(s: &str) -> String { s.to_string() }
#[cfg(not(windows))]
pub fn reveal(s: &str) -> String { if s.starts_with(PREFIX) { String::new() } else { s.to_string() } }
