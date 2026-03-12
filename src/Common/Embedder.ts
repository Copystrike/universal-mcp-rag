import { VoyageAIClient } from "voyageai";

export interface EmbeddingResult {
    embedding: number[];
    index: number;
}

/**
 * Create a Voyage AI client
 */
export function createEmbedder(): VoyageAIClient {
    const apiKey = process.env.VOYAGE_API_KEY;

    if (!apiKey) {
        throw new Error("VOYAGE_API_KEY environment variable is required");
    }

    return new VoyageAIClient({ apiKey });
}

// Type alias for the client
export type VoyageClient = VoyageAIClient;

/**
 * Get embedding for a single text
 */
export async function getQueryEmbedding(
    client: VoyageClient, 
    text: string, 
    model: string = "voyage-code-3",
    outputDimension: number = 1024
): Promise<number[]> {
    const response = await client.embed({
        input: [text],
        model: model,
        inputType: "query",
        outputDimension: outputDimension
    });

    if (!response.data || response.data.length === 0 || !response.data[0].embedding) {
        throw new Error("Failed to get embedding from Voyage AI");
    }

    return response.data[0].embedding;
}

export async function embedTexts(
    client: VoyageClient, 
    texts: string[], 
    model: string = "voyage-code-3",
    outputDimension: number = 1024
): Promise<number[][]> {
    const MAX_DOCS_PER_BATCH = 128;
    // Voyage-3 models have a 120k token limit per batch.
    // We'll use a conservative 3 characters/token heuristic for safety with code/PDF content.
    const MAX_CHARS_PER_BATCH = 300000;

    const results: number[][] = [];
    let currentBatch: string[] = [];
    let currentBatchChars = 0;

    const sendBatch = async (batch: string[]) => {
        const response = await client.embed({
            input: batch,
            model: model,
            inputType: "document",
            outputDimension: outputDimension
        });

        if (response.data) {
            for (const item of response.data) {
                if (item.embedding) {
                    results.push(item.embedding);
                }
            }
        }
    };

    for (const text of texts) {
        // Check if adding this text would exceed either limit
        if (currentBatch.length >= MAX_DOCS_PER_BATCH ||
            (currentBatch.length > 0 && currentBatchChars + text.length > MAX_CHARS_PER_BATCH)) {

            await sendBatch(currentBatch);
            currentBatch = [];
            currentBatchChars = 0;
        }

        currentBatch.push(text);
        currentBatchChars += text.length;
    }

    if (currentBatch.length > 0) {
        await sendBatch(currentBatch);
    }

    return results;
}
