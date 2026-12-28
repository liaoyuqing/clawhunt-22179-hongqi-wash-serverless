export interface StorageClient {
  getEntity(table: string, pk: string, rk: string): Promise<any | null>;
  listEntities(table: string, pk?: string): Promise<any[]>;
  insertEntity(table: string, entity: any): Promise<any>;
  upsertEntity(table: string, entity: any, etag?: string): Promise<any>;
  deleteEntity(table: string, pk: string, rk: string, etag?: string): Promise<boolean>;
  sendQueueMessage(queue: string, body: unknown): Promise<string>;
}

export interface FnContext {
  invocationId: string;
  releaseId: string;
  functionName: string;
  settings: Record<string, string | undefined>;
  now: Date;
  log: { info(message: string): void; warn(message: string): void; error(message: string): void };
  storage: StorageClient;
}

export interface HttpRequest {
  method: string;
  path: string;
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: any;
  rawBody?: string;
  headers?: Record<string, any>;
}

export interface HttpResponse {
  status?: number;
  jsonBody?: unknown;
  body?: string;
  headers?: Record<string, string>;
}

export interface WashConfig {
  dryFreeMinutes: number;
  nightDiscountPct: number;
  timeZone: string;
}
