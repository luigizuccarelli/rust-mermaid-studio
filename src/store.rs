use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// Metadata for a stored file shown in the sidebar.
#[derive(Debug, Clone)]
pub struct FileEntry {
    pub name: String,
    pub title: String,
    pub size: u64,
    pub modified: SystemTime,
}

/// Turn arbitrary text into a safe, ASCII file stem.
pub fn slugify(input: &str) -> String {
    let mut out = String::new();
    let mut pending_dash = false;
    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() {
            if pending_dash && !out.is_empty() {
                out.push('-');
            }
            pending_dash = false;
            out.push(ch.to_ascii_lowercase());
        } else if !out.is_empty() {
            pending_dash = true;
        }
    }
    let mut s = out.trim_matches('-').to_string();
    if s.len() > 80 {
        s.truncate(80);
        s = s.trim_end_matches('-').to_string();
    }
    if s.is_empty() {
        s.push_str("untitled");
    }
    s
}

/// Return markdown without a leading YAML frontmatter block, if present.
fn strip_frontmatter(markdown: &str) -> &str {
    let mut lines = markdown.split_inclusive('\n');
    let Some(first) = lines.next() else {
        return markdown;
    };
    if first.trim() != "---" {
        return markdown;
    }
    let mut offset = first.len();
    for line in lines {
        offset += line.len();
        let trimmed = line.trim();
        if trimmed == "---" || trimmed == "..." {
            return &markdown[offset..];
        }
    }
    markdown
}

/// Extract the first level-1 heading from markdown, if any.
pub fn extract_title(markdown: &str) -> Option<String> {
    let mut opts = Options::empty();
    opts.insert(Options::ENABLE_TABLES);
    opts.insert(Options::ENABLE_STRIKETHROUGH);
    opts.insert(Options::ENABLE_TASKLISTS);

    let body = strip_frontmatter(markdown);
    let mut in_h1 = false;
    let mut buf = String::new();
    for ev in Parser::new_ext(body, opts) {
        match ev {
            Event::Start(Tag::Heading {
                level: HeadingLevel::H1,
                ..
            }) => {
                in_h1 = true;
                buf.clear();
            }
            Event::End(TagEnd::Heading(HeadingLevel::H1)) if in_h1 => {
                let title = buf.split_whitespace().collect::<Vec<_>>().join(" ");
                if !title.is_empty() {
                    return Some(title);
                }
                in_h1 = false;
            }
            Event::Text(t) | Event::Code(t) if in_h1 => buf.push_str(&t),
            Event::SoftBreak | Event::HardBreak if in_h1 => buf.push(' '),
            _ => {}
        }
    }
    None
}

/// Human friendly title from a file stem such as `my-project-notes`.
pub fn title_from_stem(stem: &str) -> String {
    let words: Vec<String> = stem
        .split(['-', '_'])
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut chars = w.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                None => String::new(),
            }
        })
        .collect();
    if words.is_empty() {
        "Untitled diagram".to_string()
    } else {
        words.join(" ")
    }
}

/// Only allow simple, single-component file names with the expected extension.
pub fn is_safe_filename(name: &str, expected_ext: &str) -> bool {
    if name.is_empty() || name.len() > 128 || name.starts_with('.') {
        return false;
    }
    if name.contains(['/', '\\', '\0']) {
        return false;
    }
    let Some((stem, ext)) = name.rsplit_once('.') else {
        return false;
    };
    if stem.is_empty() || !ext.eq_ignore_ascii_case(expected_ext.trim_start_matches('.')) {
        return false;
    }
    stem.chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Pick a filename that does not exist yet, adding `-1`, `-2`, ... if needed.
pub async fn unique_name(dir: &Path, stem: &str, ext: &str) -> String {
    let first = format!("{stem}.{ext}");
    if !tokio::fs::try_exists(dir.join(&first))
        .await
        .unwrap_or(false)
    {
        return first;
    }
    for i in 1..10_000 {
        let candidate = format!("{stem}-{i}.{ext}");
        if !tokio::fs::try_exists(dir.join(&candidate))
            .await
            .unwrap_or(false)
        {
            return candidate;
        }
    }
    format!("{stem}-{}.{ext}", now_secs())
}

pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub async fn list_documents(dir: &Path) -> Vec<FileEntry> {
    let mut entries = Vec::new();
    let Ok(mut reader) = tokio::fs::read_dir(dir).await else {
        return entries;
    };
    while let Ok(Some(entry)) = reader.next_entry().await {
        let name = entry.file_name().to_string_lossy().to_string();
        if !is_safe_filename(&name, "md") {
            continue;
        }
        let Ok(meta) = entry.metadata().await else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let content = tokio::fs::read_to_string(entry.path())
            .await
            .unwrap_or_default();
        let stem = name.strip_suffix(".md").unwrap_or(&name);
        let title = extract_title(&content).unwrap_or_else(|| title_from_stem(stem));
        entries.push(FileEntry {
            name,
            title,
            size: meta.len(),
            modified: meta.modified().unwrap_or(UNIX_EPOCH),
        });
    }
    entries.sort_by_key(|e| std::cmp::Reverse(e.modified));
    entries
}

pub async fn list_exports(dir: &Path) -> Vec<FileEntry> {
    let mut entries = Vec::new();
    let Ok(mut reader) = tokio::fs::read_dir(dir).await else {
        return entries;
    };
    while let Ok(Some(entry)) = reader.next_entry().await {
        let name = entry.file_name().to_string_lossy().to_string();
        if !is_safe_filename(&name, "svg") {
            continue;
        }
        let Ok(meta) = entry.metadata().await else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let stem = name.strip_suffix(".svg").unwrap_or(&name);
        entries.push(FileEntry {
            name: name.clone(),
            title: title_from_stem(stem),
            size: meta.len(),
            modified: meta.modified().unwrap_or(UNIX_EPOCH),
        });
    }
    entries.sort_by_key(|e| std::cmp::Reverse(e.modified));
    entries
}

pub fn relative_time(time: SystemTime) -> String {
    let secs = SystemTime::now()
        .duration_since(time)
        .unwrap_or_default()
        .as_secs();
    match secs {
        0..=9 => "just now".to_string(),
        10..=59 => format!("{secs}s ago"),
        60..=3599 => format!("{}m ago", secs / 60),
        3600..=86399 => format!("{}h ago", secs / 3600),
        86400..=2_591_999 => format!("{}d ago", secs / 86400),
        _ => format!("{}mo ago", secs / 2_592_000),
    }
}

pub fn human_size(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    }
}

/// Wrap raw Mermaid source into a markdown document with an H1 title.
/// The fence is made longer than any backtick run in the source so it cannot
/// be closed early by diagram text.
pub fn wrap_mermaid_markdown(title: &str, source: &str) -> String {
    let source = source.trim();
    let mut max_backticks = 0usize;
    for line in source.lines() {
        let run = line.trim_start().chars().take_while(|&c| c == '`').count();
        max_backticks = max_backticks.max(run);
    }
    let fence = "`".repeat(max_backticks.max(2) + 1);
    format!("# {title}\n\n{fence}mermaid\n{source}\n{fence}\n")
}

/// True when a string looks like an SVG document rather than markdown.
pub fn looks_like_svg(text: &str) -> bool {
    let trimmed = text.trim_start();
    let lower = trimmed.to_ascii_lowercase();
    (lower.starts_with("<svg") || lower.starts_with("<?xml")) && lower.contains("<svg")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugifies_titles() {
        assert_eq!(slugify("My Diagram!"), "my-diagram");
        assert_eq!(slugify("  Hello   World  "), "hello-world");
        assert_eq!(slugify("Café & Crème"), "caf-cr-me");
        assert_eq!(slugify("---"), "untitled");
        assert_eq!(slugify(""), "untitled");
        let long = slugify(&"a".repeat(200));
        assert_eq!(long.len(), 80);
    }

    #[test]
    fn extracts_first_h1() {
        let md = "# Hello *World*\n\n## Sub\n\n# Second\n";
        assert_eq!(extract_title(md).as_deref(), Some("Hello World"));
        assert_eq!(extract_title("## Not H1\n"), None);
        assert_eq!(
            extract_title("# `code` title\n").as_deref(),
            Some("code title")
        );
        assert_eq!(extract_title("#   \n"), None);
        let with_frontmatter =
            "---\n# a YAML comment\nmarkmap:\n  colorFreezeLevel: 2\n---\n\n# Real Title\n";
        assert_eq!(
            extract_title(with_frontmatter).as_deref(),
            Some("Real Title")
        );
        assert_eq!(extract_title("---\ntitle: hidden\n---\n## Only H2\n"), None);
    }

    #[test]
    fn validates_filenames() {
        assert!(is_safe_filename("my-diagram.md", "md"));
        assert!(is_safe_filename("Diagram_2.svg", "svg"));
        assert!(!is_safe_filename("../secret.md", "md"));
        assert!(!is_safe_filename("a/b.md", "md"));
        assert!(!is_safe_filename(".hidden.md", "md"));
        assert!(!is_safe_filename("map.txt", "md"));
        assert!(!is_safe_filename("map.md.exe", "md"));
        assert!(!is_safe_filename("", "md"));
    }

    #[test]
    fn titles_from_stems() {
        assert_eq!(title_from_stem("my-project-notes"), "My Project Notes");
        assert_eq!(title_from_stem(""), "Untitled diagram");
    }

    #[test]
    fn formats_sizes() {
        assert_eq!(human_size(512), "512 B");
        assert_eq!(human_size(2048), "2.0 KB");
    }

    #[test]
    fn wraps_mermaid_source_in_a_safe_fence() {
        let out = wrap_mermaid_markdown("Flow", "flowchart LR\n  A --> B");
        assert_eq!(out, "# Flow\n\n```mermaid\nflowchart LR\n  A --> B\n```\n");

        let tricky = "mindmap\n  root((x))\n    ```not a fence```\n";
        let out = wrap_mermaid_markdown("Tricky", tricky);
        assert!(out.contains("````mermaid\nmindmap"));
        assert!(out.ends_with("````\n"));
    }

    #[test]
    fn detects_svg_documents() {
        assert!(looks_like_svg(
            "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"
        ));
        assert!(looks_like_svg("<?xml version=\"1.0\"?>\n<svg></svg>"));
        assert!(!looks_like_svg("# Title\n\n<svg> not first"));
        assert!(!looks_like_svg("flowchart LR\n  A --> B"));
    }

    #[tokio::test]
    async fn bumps_existing_filenames_starting_at_one() {
        let dir = std::env::temp_dir().join(format!(
            "mermaid-store-test-{}-{}",
            std::process::id(),
            now_secs()
        ));
        tokio::fs::create_dir_all(&dir).await.unwrap();

        assert_eq!(unique_name(&dir, "diagram", "md").await, "diagram.md");
        tokio::fs::write(dir.join("diagram.md"), "a").await.unwrap();
        assert_eq!(unique_name(&dir, "diagram", "md").await, "diagram-1.md");
        tokio::fs::write(dir.join("diagram-1.md"), "b")
            .await
            .unwrap();
        assert_eq!(unique_name(&dir, "diagram", "md").await, "diagram-2.md");
        assert_eq!(unique_name(&dir, "diagram", "svg").await, "diagram.svg");
        tokio::fs::write(dir.join("diagram.svg"), "c")
            .await
            .unwrap();
        assert_eq!(unique_name(&dir, "diagram", "svg").await, "diagram-1.svg");

        tokio::fs::remove_dir_all(&dir).await.unwrap();
    }
}
