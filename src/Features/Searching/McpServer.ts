import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { connect, openTable, getTableName } from "../../Database/Database.js";
import { createEmbedder, getQueryEmbedding } from "../../Common/Embedder.js";
import path from "path";
import process from "process";

// Environment configuration
const PROJECT_ID = process.env.PROJECT_ID || "default";
const DEFAULT_DB_PATH = path.join(process.cwd(), "./data/lancedb");
const DB_PATH = process.env.DB_PATH
    ? (path.isAbsolute(process.env.DB_PATH) ? process.env.DB_PATH : path.resolve(process.env.DB_PATH))
    : DEFAULT_DB_PATH;
const TABLE_NAME = getTableName(PROJECT_ID);

/**
 * Main MCP Server implementation
 */
class RagMcpServer {
    private server: McpServer;
    private db: any;
    private table: any;
    private embedder: any;

    // Configuration constants
    private static readonly DEFAULT_LIMIT = 50;
    private static readonly FALLBACK_MODEL = "voyage-code-3";
    private static readonly MODEL_DETECTION_SCAN_LIMIT = 100;
    private static readonly SNIPPET_LENGTH = 800;
    private static readonly SCORE_DECIMALS = 4;
    private static readonly VERSION = "1.0.0";
    private static readonly TOOL_DESCRIPTION = "Search the vector database for a specific library/project";
    private static readonly RESULT_SEPARATOR = "\n\n---";
    private static readonly HTML_TAG_REGEX = /<[^>]+>/g;
    private static readonly SCRIPT_TAG_REGEX = /<script\b[^>]*>([\s\S]*?)<\/script>/gim;
    private static readonly STYLE_TAG_REGEX = /<style\b[^>]*>([\s\S]*?)<\/style>/gim;
    private static readonly WHITESPACE_REGEX = /\s+/g;

    constructor() {
        this.server = new McpServer({
            name: `${PROJECT_ID}-rag`,
            version: RagMcpServer.VERSION,
        });
    }

    /**
     * Initialize connections
     */
    async initialize() {
        console.error(`Initializing MCP server for project: ${PROJECT_ID}`);
        console.error(`Table: ${TABLE_NAME}`);

        // Connect to database
        this.db = await connect(DB_PATH);

        // Open table
        this.table = await openTable(this.db, TABLE_NAME);

        // Create embedder
        this.embedder = createEmbedder();

        console.error(`Connected to table: ${TABLE_NAME}`);
    }

    /**
     * Register search tool
     */
    registerSearchTool() {
        // Define tool variants
        const projectUnderscored = PROJECT_ID.replace(/-/g, "_");

        const toolNames = new Set([
            `${PROJECT_ID}_search`,
            `${PROJECT_ID}_se`,
            `${projectUnderscored}_search`,
            `${projectUnderscored}_se`
        ]);

        const searchHandler = async ({ query, limit, model }: { query: string, limit?: number; model?: string; }) => {
            try {
                // Auto-detect models if not provided
                let modelsToUse: string[] = model ? [model] : [];
                if (modelsToUse.length === 0) {
                    try {
                        const samples = await this.table.query().select(["model"]).limit(RagMcpServer.MODEL_DETECTION_SCAN_LIMIT).toArray();
                        const uniqueModels = Array.from(new Set(samples.map((s: any) => s.model).filter(Boolean))) as string[];

                        if (uniqueModels.length > 0) {
                            modelsToUse = uniqueModels;
                            console.error(`Detected models: ${modelsToUse.join(", ")}`);
                        } else {
                            modelsToUse = [RagMcpServer.FALLBACK_MODEL];
                            console.error(`Fallback model: ${modelsToUse[0]}`);
                        }
                    } catch (e) {
                        modelsToUse = [RagMcpServer.FALLBACK_MODEL];
                        console.error(`Error detecting models, using fallback: ${e}`);
                    }
                }

                // Perform search for each model
                const allResults: any[] = [];
                const searchErrors: string[] = [];

                for (const m of modelsToUse) {
                    try {
                        console.error(`Searching with model: ${m}`);
                        const queryVector = await getQueryEmbedding(this.embedder, query, m);
                        const results = await this.table
                            .search(queryVector)
                            .distanceType("cosine")
                            .limit(limit || RagMcpServer.DEFAULT_LIMIT)
                            .toArray();
                        allResults.push(...results);
                    } catch (err) {
                        const errMsg = `Error searching with model ${m}: ${err}`;
                        console.error(errMsg);
                        searchErrors.push(errMsg);
                    }
                }

                // Sort by distance and limit
                const mergedResults = allResults
                    .sort((a, b) => (a._distance || 0) - (b._distance || 0))
                    .slice(0, limit || RagMcpServer.DEFAULT_LIMIT);

                // Helper to strip HTML tags for better readability
                const stripHtml = (html: string) => {
                    return html
                        .replace(RagMcpServer.SCRIPT_TAG_REGEX, "")
                        .replace(RagMcpServer.STYLE_TAG_REGEX, "")
                        .replace(RagMcpServer.HTML_TAG_REGEX, " ")
                        .replace(RagMcpServer.WHITESPACE_REGEX, " ")
                        .trim();
                };

                // Format results as Markdown
                const markdownLines = mergedResults.map((row: any) => {
                    const file = row.file || "unknown";
                    const score = row._distance !== undefined ? (1 - row._distance).toFixed(RagMcpServer.SCORE_DECIMALS) : "0.0000";
                    const project = row.projectName || PROJECT_ID;
                    const usedModel = row.model || "unknown";

                    const cleanText = row.text?.includes("<") ? stripHtml(row.text) : row.text;
                    const snippet = cleanText?.substring(0, RagMcpServer.SNIPPET_LENGTH) + (cleanText?.length > RagMcpServer.SNIPPET_LENGTH ? "..." : "");

                    return `### [${score}] ${file}\n**Project:** ${project} | **Model:** ${usedModel}\n\n${snippet}${RagMcpServer.RESULT_SEPARATOR}`;
                });

                let markdownText = markdownLines.length > 0
                    ? `## Search Results for: "${query}"\n\n` + markdownLines.join("\n")
                    : "No results found.";

                if (markdownLines.length === 0) {
                    markdownText += `\n\n**Diagnostics:**\n- Project: ${PROJECT_ID}\n- Models attempted: ${modelsToUse.join(", ")}\n- Table name: ${TABLE_NAME}\n`;
                    if (searchErrors.length > 0) {
                        markdownText += `- Errors encountered:\n  - ${searchErrors.join("\n  - ")}`;
                    }
                }

                return {
                    content: [
                        {
                            type: "text" as const,
                            text: markdownText,
                        },
                    ],
                };
            } catch (error) {
                return {
                    content: [
                        {
                            type: "text" as const,
                            text: `Error searching: ${error}`,
                        },
                    ],
                };
            }
        };

        for (const name of toolNames) {
            this.server.registerTool(
                name,
                {
                    description: RagMcpServer.TOOL_DESCRIPTION,
                    inputSchema: {
                        query: z.string().describe("The search query for this specific library"),
                        limit: z.number().optional().default(RagMcpServer.DEFAULT_LIMIT).describe("Maximum number of results to return"),
                        model: z.string().optional().describe("Override the embedding model (e.g. voyage-4)"),
                    },
                },
                searchHandler
            );
            console.error(`Registered tool: ${name}`);
        }
    }

    /**
     * Start the server
     */
    async start() {
        await this.initialize();
        this.registerSearchTool();

        const transport = new StdioServerTransport();
        await this.server.connect(transport);

        console.error(`MCP Server running for project: ${PROJECT_ID}`);
    }
}

// Main entry point
async function main() {
    const server = new RagMcpServer();

    try {
        await server.start();
    } catch (error) {
        console.error(`Failed to start MCP server: ${error}`);
        process.exit(1);
    }
}

main();
