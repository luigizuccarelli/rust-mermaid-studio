# Mermaid Studio

Write markdown on the left and watch every fenced `mermaid` block render live on the right.

## Flowchart

```mermaid
flowchart LR
    A[Write markdown] --> B[Mermaid block]
    B --> C{Live preview}
    C -->|Edit| A
    C -->|Save| D[(Library)]
    D --> E[Export SVG]
```

## Sequence

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant Editor
    participant Mermaid
    participant Library
    You->>Editor: Type a diagram
    Editor->>Mermaid: Render markdown block
    Mermaid-->>Editor: SVG preview
    You->>Library: Save or export SVG
    Library-->>You: .md / .svg file
```

## Mindmap

```mermaid
mindmap
  root((Mermaid Studio))
    Write
      Markdown editor
      Multiple diagrams
    Preview
      Live rendering
      Zoom and fit
    Library
      Save documents
      Import md or svg
      Export SVG and PNG
```

## Tips

- Use `Ctrl/Cmd + S` to save
- Use `Ctrl/Cmd + O` to import a markdown, `.mmd` or SVG file
- Pick another diagram in the preview toolbar
- Use `Ctrl/Cmd` + scroll to zoom the preview
