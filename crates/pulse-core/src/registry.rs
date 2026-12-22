//! Lecture du registre Windows (vide hors Windows).
use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq)]
pub enum RegVal { Str(String), Num(u64) }

impl RegVal {
    pub fn s(&self) -> String {
        match self { RegVal::Str(s) => s.clone(), RegVal::Num(n) => n.to_string() }
    }
}

pub type Values = HashMap<String, RegVal>;

/// Sous-clés directes d'une clé, avec leurs valeurs : [(nom de la sous-clé, valeurs)].
#[cfg(windows)]
pub fn subkeys(root: &str, path: &str) -> Vec<(String, Values)> {
    use winreg::enums::*;
    use winreg::RegKey;
    let hive = match root { "HKCU" => RegKey::predef(HKEY_CURRENT_USER), _ => RegKey::predef(HKEY_LOCAL_MACHINE) };
    let Ok(key) = hive.open_subkey_with_flags(path, KEY_READ) else { return vec![] };
    let mut out = vec![];
    for name in key.enum_keys().flatten() {
        let Ok(sub) = key.open_subkey_with_flags(&name, KEY_READ) else { continue };
        out.push((name, read_values(&sub)));
    }
    out
}

#[cfg(windows)]
fn read_values(key: &winreg::RegKey) -> Values {
    use winreg::enums::RegType;
    let mut m = HashMap::new();
    for (name, val) in key.enum_values().flatten() {
        let v = match val.vtype {
            RegType::REG_DWORD => key.get_value::<u32, _>(&name).ok().map(|n| RegVal::Num(n as u64)),
            RegType::REG_QWORD => key.get_value::<u64, _>(&name).ok().map(RegVal::Num),
            RegType::REG_SZ | RegType::REG_EXPAND_SZ => key.get_value::<String, _>(&name).ok().map(RegVal::Str),
            _ => None,
        };
        if let Some(v) = v { m.insert(name, v); }
    }
    m
}

#[cfg(windows)]
pub fn value(root: &str, path: &str, name: &str) -> Option<String> {
    use winreg::enums::*;
    use winreg::RegKey;
    let hive = match root { "HKCU" => RegKey::predef(HKEY_CURRENT_USER), _ => RegKey::predef(HKEY_LOCAL_MACHINE) };
    hive.open_subkey_with_flags(path, KEY_READ).ok()?.get_value::<String, _>(name).ok()
}

#[cfg(not(windows))]
pub fn subkeys(_root: &str, _path: &str) -> Vec<(String, Values)> { vec![] }
#[cfg(not(windows))]
pub fn value(_root: &str, _path: &str, _name: &str) -> Option<String> { None }
