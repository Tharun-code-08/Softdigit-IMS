export type StorageWriteOptions = {
  /** Server-resolved scope, never accepted from an unvalidated upload body. */
  companyId?: string;
  contentType?: string;
  cacheControl?: string;
  /** Also stored when the plan or trial of the company has ended. How long after it is for the caller to say; its space has the same limit. */
  afterPlanEnded?: boolean;
};

export type StorageWriteResult = {
  assetKey: string;
  bytes: number;
  url?: string;
};

export type StoragePublicUrlOptions = {
  version?: number;
  expiresIn?: number; // Seconds for signed URLs
};

export interface StorageProvider {
  listObjects?(cursor?: string, limit?: number): Promise<{ keys: string[]; nextCursor?: string }>;
  /** Streaming integrity inspection for accounting reconciliation, without payload exposure. */
  inspectObject?(assetKey: string): Promise<{ bytes: number; checksum: string } | null>;
  // Write buffer to storage
  writeBuffer(assetKey: string, buffer: Buffer, options?: StorageWriteOptions): Promise<StorageWriteResult>;

  // Read buffer from storage
  readBuffer(assetKey: string): Promise<Buffer>;

  // Delete object from storage
  deleteObject(assetKey: string): Promise<void>;

  // Get public URL (unsigned, synchronous)
  getPublicUrl(assetKey: string, options?: StoragePublicUrlOptions): string;

  // Check if object exists
  exists(assetKey: string): Promise<boolean>;

  // Get signed URL (with expiration for secure access)
  getSignedUrl(assetKey: string, expiresIn?: number): Promise<string>;
}
