//! Lecteur du format texte KeyValues de Valve (.vdf / .acf).
use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq)]
pub enum Vdf {
    Str(String),
    Obj(Vec<(String, Vdf)>),
}

impl Vdf {
    /// Valeur d'une clé (sans tenir compte de la casse).
    pub fn get(&self, key: &str) -> Option<&Vdf> {
        match self {
            Vdf::Obj(items) => items.iter().rev().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn path(&self, keys: &[&str]) -> Option<&Vdf> {
        let mut cur = self;
        for k in keys {
            cur = cur.get(k)?;
        }
        Some(cur)
    }
    pub fn str(&self, key: &str) -> Option<&str> {
        match self.get(key) {
            Some(Vdf::Str(s)) => Some(s.as_str()),
            _ => None,
        }
    }
    pub fn as_str(&self) -> Option<&str> {
        if let Vdf::Str(s) = self { Some(s) } else { None }
    }
    pub fn entries(&self) -> &[(String, Vdf)] {
        match self {
            Vdf::Obj(items) => items,
            _ => &[],
        }
    }
    pub fn to_map(&self) -> BTreeMap<String, String> {
        self.entries().iter().filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string()))).collect()
    }
}

pub fn parse(text: &str) -> Vdf {
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0usize;
    let n = chars.len();
    enum Tok { Open, Close, Str(String) }
    let next = |i: &mut usize| -> Option<Tok> {
        loop {
            while *i < n && (chars[*i].is_whitespace() || chars[*i] == '\u{feff}') { *i += 1; }
            if *i + 1 < n && chars[*i] == '/' && chars[*i + 1] == '/' {
                while *i < n && chars[*i] != '\n' { *i += 1; }
                continue;
            }
            break;
        }
        if *i >= n { return None; }
        match chars[*i] {
            '{' => { *i += 1; Some(Tok::Open) }
            '}' => { *i += 1; Some(Tok::Close) }
            '"' => {
                *i += 1;
                let mut s = String::new();
                while *i < n && chars[*i] != '"' {
                    if chars[*i] == '\\' && *i + 1 < n {
                        let e = chars[*i + 1];
                        s.push(match e { 'n' => '\n', 't' => '\t', other => other });
                        *i += 2;
                    } else { s.push(chars[*i]); *i += 1; }
                }
                *i += 1;
                Some(Tok::Str(s))
            }
            _ => {
                let mut s = String::new();
                while *i < n && !chars[*i].is_whitespace() && !matches!(chars[*i], '{' | '}' | '"') { s.push(chars[*i]); *i += 1; }
                Some(Tok::Str(s))
            }
        }
    };
    let mut stack: Vec<Vec<(String, Vdf)>> = vec![Vec::new()];
    let mut keys: Vec<String> = Vec::new();
    loop {
        let Some(k) = next(&mut i) else { break };
        match k {
            Tok::Close => {
                if stack.len() > 1 {
                    let obj = stack.pop().unwrap();
                    let key = keys.pop().unwrap_or_default();
                    stack.last_mut().unwrap().push((key, Vdf::Obj(obj)));
                }
            }
            Tok::Open => {}
            Tok::Str(key) => match next(&mut i) {
                Some(Tok::Open) => { keys.push(key); stack.push(Vec::new()); }
                Some(Tok::Str(v)) => stack.last_mut().unwrap().push((key, Vdf::Str(v))),
                Some(Tok::Close) | None => {
                    if stack.len() > 1 {
                        let obj = stack.pop().unwrap();
                        let k2 = keys.pop().unwrap_or_default();
                        stack.last_mut().unwrap().push((k2, Vdf::Obj(obj)));
                    }
                }
            },
        }
    }
    while stack.len() > 1 {
        let obj = stack.pop().unwrap();
        let key = keys.pop().unwrap_or_default();
        stack.last_mut().unwrap().push((key, Vdf::Obj(obj)));
    }
    Vdf::Obj(stack.pop().unwrap())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn blocs_chaines_commentaires_casse() {
        let v = parse("// c\n\"A\"\n{\n \"b\" \"1\"\n \"C\" { \"d\" \"x\\\"y\" }\n}");
        assert_eq!(v.path(&["a"]).unwrap().str("B"), Some("1"));
        assert_eq!(v.path(&["a", "c"]).unwrap().str("D"), Some("x\"y"));
    }
}
