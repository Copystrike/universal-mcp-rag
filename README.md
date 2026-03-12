# Universal RAG

A modular RAG (Retrieval-Augmented Generation) system that indexes multiple internal code libraries and exposes them as prefixed MCP (Model Context Protocol) servers.

## Overview

Universal RAG allows you to:

- **Index multiple code libraries** into separate LanceDB tables
- **Expose each library as a prefixed MCP server** that AI assistants can use
- **Maintain context clarity** - AI tools specifically choose the correct library tool based on the query

## Architecture

### Why This Is Better Than One Big RAG

1. **Context Clarity**: When asking "How do I log in?", the AI will specifically choose `auth-lib-search` rather than searching a giant database that might contain irrelevant code.

2. **Scalability**: You can update the `auth-lib` index without affecting the others.

3. **Permissions**: You could give different API keys or access levels to different project servers.

## Installation

```bash
# Install dependencies
bun install

# Or with npm
npm install
```

## Usage

### 1. Index a Library

```bash
# Index your library
VOYAGE_API_KEY=xxx bun run src/indexer.ts ./internal/lib-ui ui-lib

# Index another library
VOYAGE_API_KEY=xxx bun run src/indexer.ts ./internal/lib-auth auth-lib

# Index a third library
VOYAGE_API_KEY=xxx bun run src/indexer.ts ./internal/lib-db db-lib
```

### 2. Configure Claude/Cursor

Add the following to your Claude Desktop or Cursor configuration:

```json
{
  "mcpServers": {
    "ui-library": {
      "command": "npx",
      "args": ["tsx", "src/mcp-server.ts"],
      "env": {
        "PROJECT_ID": "ui-lib",
        "VOYAGE_API_KEY": "xxx"
      }
    },
    "auth-library": {
      "command": "npx",
      "args": ["tsx", "src/mcp-server.ts"],
      "env": {
        "PROJECT_ID": "auth-lib",
        "VOYAGE_API_KEY": "xxx"
      }
    },
    "db-library": {
      "command": "npx",
      "args": ["tsx", "src/mcp-server.ts"],
      "env": {
        "PROJECT_ID": "db-lib",
        "VOYAGE_API_KEY": "xxx"
      }
    }
  }
}
```

### 3. Using the Tools

Claude/Cursor will now see three distinct search tools:

- `ui-lib-search` - Search the UI library
- `auth-lib-search` - Search the authentication library
- `db-lib-search` - Search the database library

## Supported File Types

- TypeScript: `.ts`, `.tsx`
- JavaScript: `.js`, `.jsx`
- Java: `.java`
- Python: `.py`
- Go: `.go`
- Rust: `.rs`
- C/C++: `.cpp`, `.c`, `.h`

## Project Structure

```
universal-rag/
├── src/
│   ├── Common/
│   │   └── Embedder.ts      # Voyage AI integration
│   ├── Database/
│   │   └── Database.ts      # LanceDB helper functions
│   └── Features/
│       ├── Indexing/
│       │   └── Indexer.ts   # CLI to index libraries (now supports PDF)
│       └── Searching/
│           └── McpServer.ts # MCP server for queries
├── data/                    # LanceDB storage (created automatically)
├── package.json
└── tsconfig.json
```

## Environment Variables

### Indexer
- `VOYAGE_API_KEY` - Required for embedding generation

### MCP Server
- `PROJECT_ID` - The project/library identifier (determines which table to query)
- `VOYAGE_API_KEY` - Required for query embedding
- `DB_PATH` - Optional, defaults to `./data/lancedb`

## Development

```bash
# Run type checking
bun run typecheck

# Run indexer
VOYAGE_API_KEY=xxx bun run src/indexer.ts <path> <project>

# Run MCP server
VOYAGE_API_KEY=xxx PROJECT_ID=my-project bun run src/mcp-server.ts
```

## License

MIT
