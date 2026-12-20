use crate::store::{FileEntry, human_size, relative_time};

pub fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 8);
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

const ICON_DOC: &str = r#"<svg class="icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/></svg>"#;

const ICON_IMAGE: &str = r#"<svg class="icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>"#;

const ICON_DOWNLOAD: &str = r#"<svg class="icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>"#;

const ICON_TRASH: &str = r#"<svg class="icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>"#;

/// The editor pane fragment swapped into `#editorPane` by htmx.
pub fn render_editor(title: &str, markdown: &str, filename: &str, badge: &str) -> String {
    let title = escape_html(title);
    let markdown = escape_html(markdown);
    let filename = escape_html(filename);
    let badge = escape_html(badge);
    let badge_class = match badge.as_str() {
        "Saved" => "saved",
        "Draft" => "draft",
        _ => "dirty",
    };
    format!(
        r#"<div class="editor-head">
  <input id="docTitle" class="doc-title" name="title" type="text" value="{title}" maxlength="120" placeholder="Untitled diagram" aria-label="Document title" autocomplete="off" spellcheck="false">
  <span class="dirty-badge {badge_class}" id="dirtyBadge">{badge}</span>
</div>
<input type="hidden" id="filename" name="filename" value="{filename}">
<textarea id="editor" class="editor" name="markdown" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="Type markdown with mermaid code blocks here…&#10;&#10;# My diagrams&#10;&#10;```mermaid&#10;flowchart LR&#10;  A --&gt; B&#10;```">{markdown}</textarea>"#
    )
}

pub fn render_documents_list(entries: &[FileEntry]) -> String {
    let mut html = String::from(r##"<div id="documentsList" class="file-list">"##);
    if entries.is_empty() {
        html.push_str(
            r##"<p class="empty-list">No saved documents yet. Write something and press <kbd>Save</kbd>.</p>"##,
        );
    }
    for entry in entries {
        let name = escape_html(&entry.name);
        let title = escape_html(&entry.title);
        let meta = format!(
            "{} · {}",
            relative_time(entry.modified),
            human_size(entry.size)
        );
        html.push_str(&format!(
            r##"<div class="file-item" data-name="{name}">
  <button type="button" class="file-open" hx-get="/api/documents/{name}/editor" hx-target="#editorPane" hx-swap="innerHTML" title="Open {title}">
    <span class="file-icon">{ICON_DOC}</span>
    <span class="file-info"><span class="file-title">{title}</span><span class="file-meta">{meta}</span></span>
  </button>
  <a class="icon-btn" href="/api/documents/{name}/download" download title="Download markdown" aria-label="Download {title}">{ICON_DOWNLOAD}</a>
  <button type="button" class="icon-btn danger" hx-delete="/api/documents/{name}" hx-target="#documentsList" hx-swap="outerHTML" hx-confirm="Delete &quot;{title}&quot;? This cannot be undone." title="Delete" aria-label="Delete {title}">{ICON_TRASH}</button>
</div>"##
        ));
    }
    html.push_str("</div>");
    html
}

pub fn render_exports_list(entries: &[FileEntry]) -> String {
    let mut html = String::from(r##"<div id="exportsList" class="file-list">"##);
    if entries.is_empty() {
        html.push_str(
            r##"<p class="empty-list">Exported SVGs will appear here. You can also import an <code>.svg</code> file.</p>"##,
        );
    }
    for entry in entries {
        let name = escape_html(&entry.name);
        let meta = format!(
            "{} · {}",
            relative_time(entry.modified),
            human_size(entry.size)
        );
        html.push_str(&format!(
            r##"<div class="file-item" data-export="{name}">
  <a class="file-open" href="/api/exports/{name}" download title="Download {name}">
    <span class="file-icon">{ICON_IMAGE}</span>
    <span class="file-info"><span class="file-title">{name}</span><span class="file-meta">{meta}</span></span>
  </a>
  <a class="icon-btn" href="/api/exports/{name}" download title="Download SVG" aria-label="Download {name}">{ICON_DOWNLOAD}</a>
  <button type="button" class="icon-btn danger" hx-delete="/api/exports/{name}" hx-target="#exportsList" hx-swap="outerHTML" hx-confirm="Delete exported file &quot;{name}&quot;?" title="Delete" aria-label="Delete {name}">{ICON_TRASH}</button>
</div>"##
        ));
    }
    html.push_str("</div>");
    html
}
