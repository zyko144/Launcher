use once_cell::sync::Lazy;
use regex::Regex;

static STOP: Lazy<Regex> = Lazy::new(|| Regex::new(r"\b(the|edition|game of the year|goty|definitive|deluxe|standard|remastered|complete|ultimate|legacy|enhanced|version originale)\b").unwrap());
static NON: Lazy<Regex> = Lazy::new(|| Regex::new(r"[^a-z0-9]+").unwrap());

/// Titre réduit à l'essentiel, pour reconnaître un même jeu sur deux boutiques.
pub fn norm_title(s: &str) -> String {
    let lower = s.to_lowercase().replace(['™', '®', '©'], "").replace('&', "and");
    let no_stop = STOP.replace_all(&lower, "");
    NON.replace_all(&no_stop, "").into_owned()
}

static BLOCK: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)<\s*(br|/?p|/?h\d|/li|/?div|/?ul)\b[^>]*>").unwrap());
static LI: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)<li[^>]*>").unwrap());
static TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());
static NUM: Lazy<Regex> = Lazy::new(|| Regex::new(r"&#(\d+);").unwrap());
static ENT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)&([a-z]+);").unwrap());
static WS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());

fn entity(name: &str) -> Option<&'static str> {
    Some(match name.to_lowercase().as_str() {
        "amp" => "&", "lt" => "<", "gt" => ">", "quot" => "\"", "apos" => "'", "nbsp" => " ",
        "rsquo" => "’", "lsquo" => "‘", "rdquo" => "”", "ldquo" => "“", "hellip" => "…", "mdash" => "—", "ndash" => "–",
        "eacute" => "é", "egrave" => "è", "agrave" => "à", "ccedil" => "ç", "ecirc" => "ê", "ocirc" => "ô", "icirc" => "î", "ucirc" => "û",
        _ => return None,
    })
}

/// Description HTML du magasin Steam → paragraphes de texte propres.
pub fn html_to_paragraphs(html: &str) -> Vec<String> {
    let t = BLOCK.replace_all(html, "\n");
    let t = LI.replace_all(&t, "• ");
    let t = TAG.replace_all(&t, "");
    let t = NUM.replace_all(&t, |c: &regex::Captures| c[1].parse::<u32>().ok().and_then(char::from_u32).map(|ch| ch.to_string()).unwrap_or_default());
    let t = ENT.replace_all(&t, |c: &regex::Captures| entity(&c[1]).map(|s| s.to_string()).unwrap_or_else(|| c[0].to_string()));
    let mut out = vec![];
    let mut total = 0;
    for line in t.split('\n') {
        let l = WS.replace_all(line, " ").trim().to_string();
        if l.chars().count() < 2 { continue; }
        if total > 3500 { break; }
        total += l.len();
        out.push(l);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn titres() {
        assert_eq!(norm_title("Rocket League®"), norm_title("Rocket League"));
        assert_eq!(norm_title("The Witcher 3: Wild Hunt"), norm_title("Witcher 3 Wild Hunt"));
        assert_eq!(norm_title("Grand Theft Auto V Version originale"), norm_title("Grand Theft Auto V"));
        assert_eq!(norm_title("Grand Theft Auto V Legacy"), norm_title("Grand Theft Auto V"));
    }
    #[test]
    fn description() {
        let p = html_to_paragraphs("<h2>Jeu</h2><p>Un &amp; deux&nbsp;!<br>Trois</p><ul><li>A</li></ul><img src=\"x\">");
        assert_eq!(p, vec!["Jeu", "Un & deux !", "Trois", "• A"]);
    }
}
