declare module "better-sqlite3" {
  interface RunResult {
    changes: number;
    lastInsertRowid: number | bigint;
  }
  interface Statement {
    run(...params: unknown[]): RunResult;
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  }
  interface Database {
    exec(sql: string): this;
    prepare(sql: string): Statement;
    close(): void;
    transaction<T extends (...args: unknown[]) => unknown>(fn: T): T;
  }
  const Database: new (path: string, options?: { readonly?: boolean }) => Database;
  export default Database;
}
