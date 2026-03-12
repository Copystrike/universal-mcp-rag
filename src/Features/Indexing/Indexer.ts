import fs from "fs";
import path from "path";
import { PDFParse } from "pdf-parse";

import { connect, createTable, getTableName, CodeDocument } from "../../Database/Database.js";
import { createEmbedder, embedTexts } from "../../Common/Embedder.js";
import readline from "readline";

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

const question = (query: string) => new Promise((resolve) => rl.question(query, resolve));

// Supported file extensions for indexing
const SUPPORTED_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".java", ".py", ".go", ".rs", ".cpp", ".c", ".h", ".pdf", ".cs", ".csproj", ".sln", ".cshtml", ".razor", ".config", ".asax", ".ashx", ".asmx", ".aspx", ".html", ".htm"];

/**
 * Scan directory for code files
 */
function scanDirectory(dirPath: string): string[] {
    const files: string[] = [];

    function walk(dir: string) {
        const list = fs.readdirSync(dir);
        for (const item of list) {
            const fullPath = path.join(dir, item);
            const stat = fs.statSync(fullPath);

            if (stat.isDirectory()) {
                if (item !== "node_modules" && item !== ".git" && item !== "dist" && item !== "bin" && item !== "obj") {
                    walk(fullPath);
                }
            } else {
                const ext = path.extname(fullPath).toLowerCase();
                if (SUPPORTED_EXTENSIONS.includes(ext)) {
                    files.push(fullPath);
                }
            }
        }
    }

    walk(dirPath);
    return files;
}

/**
 * Simple chunking for text
 */
function chunkText(text: string, maxChars: number = 4000): string[] {
    const chunks: string[] = [];
    let currentPos = 0;

    while (currentPos < text.length) {
        let endPos = currentPos + maxChars;

        // Try to find a good breaking point (newline or period)
        if (endPos < text.length) {
            const nextNewline = text.indexOf("\n", endPos - 500);
            if (nextNewline !== -1 && nextNewline < endPos + 500) {
                endPos = nextNewline + 1;
            }
        }

        chunks.push(text.substring(currentPos, endPos).trim());
        currentPos = endPos;
    }

    return chunks;
}

/**
 * Extract text from PDF with chunking strategy for large files
 */
async function extractPdfContent(filePath: string): Promise<string[]> {
    const dataBuffer = fs.readFileSync(filePath);
    const parser = new PDFParse({ data: dataBuffer });
    const data = await parser.getText();
    await parser.destroy();

    // PDF parser returns the entire text. We need to chunk it carefully for 1000+ pages.
    // Each page typically has 2000-4000 characters.
    // We'll chunk by approximately 4000 characters to keep context together.
    return chunkText(data.text);
}

/**
 * Index a directory of files into LanceDB
 */
async function indexFiles(directory: string, projectId: string) {
    // Extract provided path
    let targetPath = directory;

    // Resolve absolute path immediately
    if (!path.isAbsolute(targetPath)) {
        targetPath = path.resolve(process.cwd(), targetPath);
    }

    // Check if it's a directory
    if (!fs.existsSync(targetPath)) {
        console.error(`Error: Path does not exist: ${targetPath}`);

        // Check if user is trying to use a Windows path in WSL
        // Even if shell strips \, the drive letter and colon often remain (e.g. D:path)
        // Or if they used \ but shell stripped them to mntdwindows...
        if (process.platform === 'linux') {
            const isWindowsStyle = directory.includes(':') || /^[a-zA-Z]:/.test(directory);
            const isMangledMnt = /^mnt[a-zA-Z]/.test(directory);
            const isProbablyMnt = directory.startsWith('mnt') || isMangledMnt;

            if (isWindowsStyle || isProbablyMnt) {
                console.error("\nTIP: It looks like you're using a Windows-style path or forgot leading slashes in WSL.");
                console.error("In WSL, Windows drives are at /mnt/[drive]/ and paths MUST start with /");

                let suggestion = "";
                if (isWindowsStyle) {
                    const match = directory.match(/([a-zA-Z]):/);
                    const drive = match ? match[1].toLowerCase() : 'c';
                    const cleanPath = directory.replace(/^[a-zA-Z]:/, '').replace(/\\/g, '/');
                    suggestion = `/mnt/${drive}${cleanPath.startsWith('/') ? '' : '/'}${cleanPath}`;
                } else if (isMangledMnt) {
                    // Handle "mntdwindows..." -> "/mnt/d/windows..."
                    const drive = directory.charAt(3).toLowerCase();
                    const rest = directory.substring(4);
                    suggestion = `/mnt/${drive}/${rest}`;
                } else if (isProbablyMnt && !directory.startsWith('/')) {
                    suggestion = `/${directory.replace(/\\/g, '/')}`;
                }

                if (suggestion) {
                    console.error(`\nSuggested command:`);
                    console.error(`VOYAGE_API_KEY=... bun run index "${suggestion}" ${projectId}`);
                }
                console.error("\nNOTE: Use forward slashes (/) and wrap paths in double quotes to prevent shell errors.");
            }
        }
        process.exit(1);
    }

    const stat = fs.statSync(targetPath);
    if (!stat.isDirectory()) {
        console.error(`Error: ${targetPath} is not a directory`);
        process.exit(1);
    }

    console.log(`Indexing ${targetPath} for project ${projectId}...`);
    const finalPath = targetPath;

    const db = await connect();
    const tableName = getTableName(projectId);

    // Ensure VOYAGE_API_KEY is available
    if (!process.env.VOYAGE_API_KEY) {
        console.error("Error: VOYAGE_API_KEY is not set in your environment or .env file.");
        process.exit(1);
    }

    const embedder = createEmbedder();

    const files = scanDirectory(finalPath);
    console.log(`Found ${files.length} supported files.`);

    const documents: CodeDocument[] = [];

    for (const file of files) {
        const ext = path.extname(file).toLowerCase();
        const relativePath = path.relative(finalPath, file);
        const model = (ext === ".html" || ext === ".htm") ? "voyage-4" : "voyage-code-3";

        try {
            if (ext === ".pdf") {
                console.log(`Processing PDF: ${relativePath}`);
                const chunks = await extractPdfContent(file);
                for (let i = 0; i < chunks.length; i++) {
                    documents.push({
                        text: chunks[i],
                        vector: [], // placeholder
                        file: `${relativePath}#chunk=${i}`,
                        projectName: projectId,
                        indexedAt: new Date().toISOString(),
                        model: model
                    });
                }
            } else {
                const content = fs.readFileSync(file, "utf-8");
                documents.push({
                    text: content,
                    vector: [],
                    file: relativePath,
                    projectName: projectId,
                    indexedAt: new Date().toISOString(),
                    model: model
                });
            }
        } catch (err) {
            console.error(`Error processing ${file}: ${err}`);
        }
    }

    if (documents.length === 0) {
        console.log("No documents to index.");
        return;
    }

    // Token estimation (approx 4 chars per token)
    const totalChars = documents.reduce((acc, doc) => acc + doc.text.length, 0);
    const estimatedTokens = Math.ceil(totalChars / 4);
    const estimatedCost = (estimatedTokens / 1_000_000) * 0.12;

    console.log(`\n--- Estimation ---`);
    console.log(`Chunks: ${documents.length}`);
    console.log(`Estimated Tokens: ${estimatedTokens.toLocaleString()}`);
    console.log(`Estimated Cost (approx): $${estimatedCost.toFixed(4)}`);
    console.log(`Models to be used: ${Array.from(new Set(documents.map(d => d.model))).join(", ")}`);
    console.log(`------------------\n`);

    if (estimatedCost > 0) {
        const answer = await question("Proceed with embedding? (y/n): ");
        if (typeof answer === 'string' && answer.toLowerCase() !== 'y') {
            console.log("Aborted by user.");
            rl.close();
            return;
        }
    }
    rl.close();

    console.log(`Generating embeddings for ${documents.length} document chunks...`);

    // Group documents by model for efficient batching
    const modelGroups: Record<string, CodeDocument[]> = {};
    for (const doc of documents) {
        if (!modelGroups[doc.model]) modelGroups[doc.model] = [];
        modelGroups[doc.model].push(doc);
    }

    for (const [model, groupDocs] of Object.entries(modelGroups)) {
        console.log(`Generating embeddings using ${model} for ${groupDocs.length} chunks...`);
        const texts = groupDocs.map(doc => doc.text);
        const embeddings = await embedTexts(embedder, texts, model, 1024);
        
        for (let i = 0; i < groupDocs.length; i++) {
            groupDocs[i].vector = embeddings[i];
        }
    }

    // Create/overwrite table
    await createTable(db, tableName, documents);
    console.log(`Successfully indexed ${documents.length} chunks into ${tableName}`);
}

// CLI argument handling
const args = process.argv.slice(2);
if (args.length < 2) {
    console.log("Usage: bun run index <directory> <projectId>");
    console.log("Note: VOYAGE_API_KEY must be set in your .env file or environment.");
    process.exit(1);
}

const [dir, id] = args;
indexFiles(path.resolve(dir), id).catch(err => {
    console.error(err);
    process.exit(1);
});
