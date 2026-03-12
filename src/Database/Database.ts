import * as lancedb from "@lancedb/lancedb";
import { Table, Connection } from "@lancedb/lancedb";

export interface CodeDocument {
    text: string;
    vector: number[];
    file: string;
    projectName: string;
    [key: string]: any;
}

const DEFAULT_DB_PATH = "./data/lancedb";

/**
 * Connect to LanceDB database
 */
export async function connect(dbPath: string = DEFAULT_DB_PATH): Promise<Connection> {
    return await lancedb.connect(dbPath);
}

/**
 * Generate table name for a project
 */
export function getTableName(projectId: string): string {
    // Ensure table name is valid for lancedb
    return `lib_${projectId.replace(/[^a-zA-Z0-9]/g, "_")}`;
}

/**
 * Create or open a table
 */
export async function createTable(db: Connection, tableName: string, schema: any[] = []): Promise<Table> {
    try {
        return await db.openTable(tableName);
    } catch (error) {
        // Table doesn't exist, create it
        return await db.createTable(tableName, schema);
    }
}

/**
 * Open an existing table
 */
export async function openTable(db: Connection, tableName: string): Promise<Table> {
    return await db.openTable(tableName);
}
