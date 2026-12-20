mod store;
mod views;

use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Form, Multipart, Path, Query, State},
    http::{HeaderValue, StatusCode, header},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::json;
use std::path::PathBuf;
use store::{
    extract_title, is_safe_filename, list_documents, list_exports, looks_like_svg, slugify,
    title_from_stem, unique_name, wrap_mermaid_markdown,
};
use tower_http::{compression::CompressionLayer, services::ServeDir};
use views::{render_documents_list, render_editor, render_exports_list};

const MAX_MARKDOWN_BYTES: usize = 2 * 1024 * 1024;
const MAX_SVG_BYTES: usize = 20 * 1024 * 1024;
const INDEX_HTML: &str = include_str!("../static/index.html");
const SAMPLE_MARKDOWN: &str = include_str!("../assets/welcome.md");
const BLANK_MARKDOWN: &str = r#"# Untitled diagram

```mermaid
flowchart LR
    A[Start] --> B[Idea]
    B --> C[Ship it]
```
"#;

#[derive(Clone)]
struct AppState {
    documents_dir: PathBuf,
    exports_dir: PathBuf,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let data_root =
        PathBuf::from(std::env::var("MERMAID_DATA_DIR").unwrap_or_else(|_| "data".to_string()));
    let documents_dir = data_root.join("documents");
    let exports_dir = data_root.join("exports");
    tokio::fs::create_dir_all(&documents_dir).await?;
    tokio::fs::create_dir_all(&exports_dir).await?;

    let static_dir =
        PathBuf::from(std::env::var("MERMAID_STATIC_DIR").unwrap_or_else(|_| "static".to_string()));
    if !static_dir.join("index.html").is_file() {
        eprintln!(
            "warning: static files not found in {}. Run from the project root or set MERMAID_STATIC_DIR.",
            static_dir.display()
        );
    }

    let host = std::env::var("MERMAID_HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
    let port: u16 = std::env::var("MERMAID_PORT")
        .or_else(|_| std::env::var("PORT"))
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3001);

    let state = AppState {
        documents_dir,
        exports_dir,
    };

    let app = Router::new()
        .route("/", get(index))
        .route("/api/health", get(health))
        .route("/api/editor", get(default_editor))
        .route("/api/import", post(import_file))
        .route(
            "/api/documents",
            get(list_documents_handler).post(save_document),
        )
        .route("/api/documents/{name}/editor", get(load_document_editor))
        .route("/api/documents/{name}/download", get(download_document))
        .route(
            "/api/documents/{name}",
            axum::routing::delete(delete_document),
        )
        .route("/api/exports", get(list_exports_handler))
        .route("/api/exports/svg", post(save_svg_export))
        .route(
            "/api/exports/{name}",
            get(download_export).delete(delete_export),
        )
        .nest_service("/static", ServeDir::new(static_dir))
        .layer(DefaultBodyLimit::max(MAX_SVG_BYTES + 1024 * 1024))
        .layer(CompressionLayer::new())
        .with_state(state);

    let addr = format!("{host}:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    println!("Mermaid Studio running at http://{addr}");
    axum::serve(listener, app).await?;
    Ok(())
}

async fn index() -> Html<&'static str> {
    Html(INDEX_HTML)
}

async fn health() -> &'static str {
    "ok"
}

#[derive(Deserialize, Default)]
struct EditorQuery {
    new: Option<String>,
}

async fn default_editor(Query(query): Query<EditorQuery>) -> Html<String> {
    if query.new.is_some() {
        let title = "Untitled diagram";
        Html(render_editor(title, BLANK_MARKDOWN, "", "Draft"))
    } else {
        let title = extract_title(SAMPLE_MARKDOWN).unwrap_or_else(|| "Untitled diagram".into());
        Html(render_editor(&title, SAMPLE_MARKDOWN, "", "Draft"))
    }
}

async fn list_documents_handler(State(state): State<AppState>) -> Response {
    let entries = list_documents(&state.documents_dir).await;
    no_store_html(render_documents_list(&entries))
}

async fn list_exports_handler(State(state): State<AppState>) -> Response {
    let entries = list_exports(&state.exports_dir).await;
    no_store_html(render_exports_list(&entries))
}

async fn load_document_editor(State(state): State<AppState>, Path(name): Path<String>) -> Response {
    if !is_safe_filename(&name, "md") {
        return (StatusCode::NOT_FOUND, "Document not found").into_response();
    }
    match tokio::fs::read_to_string(state.documents_dir.join(&name)).await {
        Ok(markdown) => {
            let stem = name.strip_suffix(".md").unwrap_or(&name);
            let title = extract_title(&markdown).unwrap_or_else(|| title_from_stem(stem));
            Html(render_editor(&title, &markdown, &name, "Saved")).into_response()
        }
        Err(_) => (StatusCode::NOT_FOUND, "Document not found").into_response(),
    }
}

#[derive(Deserialize, Default)]
struct SaveForm {
    #[serde(default)]
    title: String,
    #[serde(default)]
    filename: String,
    #[serde(default)]
    markdown: String,
}

async fn save_document(State(state): State<AppState>, form: Form<SaveForm>) -> Response {
    let title = form.title.trim().to_string();
    let title = if title.is_empty() {
        "Untitled diagram".to_string()
    } else {
        title
    };
    if form.markdown.len() > MAX_MARKDOWN_BYTES {
        return error_toast("Markdown is too large to save (max 2 MB)");
    }

    let existing = form.filename.trim();
    let (final_name, created) = if !existing.is_empty()
        && is_safe_filename(existing, "md")
        && tokio::fs::try_exists(state.documents_dir.join(existing))
            .await
            .unwrap_or(false)
    {
        (existing.to_string(), false)
    } else {
        let stem = slugify(&title);
        (unique_name(&state.documents_dir, &stem, "md").await, true)
    };

    if tokio::fs::write(
        state.documents_dir.join(&final_name),
        form.markdown.as_bytes(),
    )
    .await
    .is_err()
    {
        return error_toast("Could not write the document to disk");
    }

    let message = if created {
        "Document created"
    } else {
        "Document saved"
    };
    trigger_response(json!({
        "saved": { "filename": final_name },
        "toast": { "message": message, "type": "success" }
    }))
}

async fn delete_document(State(state): State<AppState>, Path(name): Path<String>) -> Response {
    if is_safe_filename(&name, "md") {
        let _ = tokio::fs::remove_file(state.documents_dir.join(&name)).await;
    }
    let entries = list_documents(&state.documents_dir).await;
    no_store_html(render_documents_list(&entries))
}

async fn download_document(State(state): State<AppState>, Path(name): Path<String>) -> Response {
    if !is_safe_filename(&name, "md") {
        return (StatusCode::NOT_FOUND, "Document not found").into_response();
    }
    match tokio::fs::read(state.documents_dir.join(&name)).await {
        Ok(bytes) => attachment(bytes, "text/markdown; charset=utf-8", &name),
        Err(_) => (StatusCode::NOT_FOUND, "Document not found").into_response(),
    }
}

async fn import_file(State(state): State<AppState>, mut multipart: Multipart) -> Response {
    let mut found: Option<(Option<String>, Bytes)> = None;
    loop {
        match multipart.next_field().await {
            Ok(Some(field)) => {
                let field_name = field.name().unwrap_or_default().to_string();
                let file_name = field.file_name().map(|s| s.to_string());
                if field_name == "file" || file_name.is_some() {
                    match field.bytes().await {
                        Ok(bytes) => {
                            found = Some((file_name, bytes));
                            break;
                        }
                        Err(_) => return error_toast("Could not read the uploaded file"),
                    }
                }
            }
            Ok(None) => break,
            Err(_) => return error_toast("Could not read the upload"),
        }
    }

    let Some((file_name, bytes)) = found else {
        return error_toast("No file was uploaded");
    };
    if bytes.len() > MAX_SVG_BYTES {
        return error_toast("That file is too large (max 20 MB)");
    }

    let original_name = file_name
        .as_deref()
        .map(|n| n.rsplit('/').next().unwrap_or(n))
        .unwrap_or("");
    let ext = original_name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    let stem_raw = original_name
        .rsplit_once('.')
        .map(|(s, _)| s)
        .unwrap_or(original_name);

    let uploaded = match String::from_utf8(bytes.to_vec()) {
        Ok(text) => text,
        Err(_) => return error_toast("That file is not valid UTF-8 text"),
    };
    let text = uploaded
        .strip_prefix('\u{feff}')
        .unwrap_or(&uploaded)
        .to_string();

    if ext == "svg" || looks_like_svg(&text) {
        if text.len() > MAX_SVG_BYTES {
            return error_toast("That SVG file is too large (max 20 MB)");
        }
        if !looks_like_svg(&text) {
            return error_toast("That file is not a valid SVG document");
        }
        let stem = if stem_raw.trim().is_empty() {
            "imported-diagram".to_string()
        } else {
            slugify(stem_raw)
        };
        let filename = unique_name(&state.exports_dir, &stem, "svg").await;
        if tokio::fs::write(state.exports_dir.join(&filename), text.as_bytes())
            .await
            .is_err()
        {
            return error_toast("Could not save the imported SVG");
        }
        return trigger_no_swap(json!({
            "toast": { "message": format!("SVG imported as {filename}"), "type": "success" },
            "exports-changed": {}
        }));
    }

    if text.len() > MAX_MARKDOWN_BYTES {
        return error_toast("That markdown file is too large (max 2 MB)");
    }

    let is_raw_mermaid = matches!(ext.as_str(), "mmd" | "mermaid");
    let (title, markdown) = if is_raw_mermaid {
        let default_title = if stem_raw.trim().is_empty() {
            "Untitled diagram".to_string()
        } else {
            title_from_stem(stem_raw)
        };
        (
            default_title.clone(),
            wrap_mermaid_markdown(&default_title, &text),
        )
    } else {
        let title = extract_title(&text)
            .or_else(|| {
                if stem_raw.trim().is_empty() {
                    None
                } else {
                    Some(title_from_stem(stem_raw))
                }
            })
            .unwrap_or_else(|| "Untitled diagram".to_string());
        (title, text)
    };

    let mut response = Html(render_editor(&title, &markdown, "", "Draft")).into_response();
    let trigger = json!({
        "toast": {
            "message": if is_raw_mermaid { "Mermaid diagram imported" } else { "Markdown imported" },
            "type": "success"
        }
    })
    .to_string();
    if let Ok(value) = HeaderValue::from_str(&trigger) {
        response.headers_mut().insert("HX-Trigger", value);
    }
    response
}

#[derive(Deserialize, Default)]
struct ExportQuery {
    title: Option<String>,
}

async fn save_svg_export(
    State(state): State<AppState>,
    Query(query): Query<ExportQuery>,
    body: Bytes,
) -> Response {
    if body.len() > MAX_SVG_BYTES {
        return (StatusCode::PAYLOAD_TOO_LARGE, "SVG is too large").into_response();
    }
    let Ok(svg) = std::str::from_utf8(&body) else {
        return (StatusCode::BAD_REQUEST, "SVG must be UTF-8").into_response();
    };
    let trimmed = svg.trim_start();
    if !(trimmed.starts_with("<svg") || trimmed.starts_with("<?xml")) || !svg.contains("<svg") {
        return (StatusCode::BAD_REQUEST, "Invalid SVG payload").into_response();
    }
    let title = query.title.unwrap_or_default();
    let stem = if title.trim().is_empty() {
        "diagram".to_string()
    } else {
        slugify(&title)
    };
    let filename = unique_name(&state.exports_dir, &stem, "svg").await;
    if tokio::fs::write(state.exports_dir.join(&filename), body)
        .await
        .is_err()
    {
        return (StatusCode::INTERNAL_SERVER_ERROR, "Could not save export").into_response();
    }
    Json(json!({
        "filename": filename,
        "url": format!("/api/exports/{filename}")
    }))
    .into_response()
}

async fn download_export(State(state): State<AppState>, Path(name): Path<String>) -> Response {
    if !is_safe_filename(&name, "svg") {
        return (StatusCode::NOT_FOUND, "Export not found").into_response();
    }
    match tokio::fs::read(state.exports_dir.join(&name)).await {
        Ok(bytes) => attachment(bytes, "image/svg+xml; charset=utf-8", &name),
        Err(_) => (StatusCode::NOT_FOUND, "Export not found").into_response(),
    }
}

async fn delete_export(State(state): State<AppState>, Path(name): Path<String>) -> Response {
    if is_safe_filename(&name, "svg") {
        let _ = tokio::fs::remove_file(state.exports_dir.join(&name)).await;
    }
    let entries = list_exports(&state.exports_dir).await;
    no_store_html(render_exports_list(&entries))
}

fn no_store_html(html: String) -> Response {
    let mut response = Html(html).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn attachment(bytes: Vec<u8>, content_type: &'static str, filename: &str) -> Response {
    let disposition = format!("attachment; filename=\"{filename}\"");
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_DISPOSITION, disposition)
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(Body::from(bytes))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

/// 200 response that tells htmx to trigger custom events and swap nothing.
fn trigger_response(events: serde_json::Value) -> Response {
    let mut response = StatusCode::OK.into_response();
    let value = HeaderValue::from_str(&events.to_string())
        .unwrap_or_else(|_| HeaderValue::from_static("{}"));
    response.headers_mut().insert("HX-Trigger", value);
    response
}

/// 200 response that triggers events without touching the DOM.
fn trigger_no_swap(events: serde_json::Value) -> Response {
    let mut response = trigger_response(events);
    response
        .headers_mut()
        .insert("HX-Reswap", HeaderValue::from_static("none"));
    response
}

/// 200 response that shows an error toast without touching the DOM.
fn error_toast(message: &str) -> Response {
    trigger_no_swap(json!({
        "toast": { "message": message, "type": "error" }
    }))
}
