import { BadRequestException, ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs/promises';
import * as path from 'path';
import { TenantStorageService } from '../observability/tenant-storage.service';
import { TenantContext } from '../tenant/tenant-context';
import { randomUUID } from 'node:crypto';

// sharp ships ESM declarations (default export) via `types` and CommonJS ones
// (`export =`) via `exports`. TypeScript 5.9 (root: ts-jest, CI typecheck) and
// 6 (nest build) pick different ones, so take the callable either way; at
// runtime require('sharp') is the function itself.
type SharpModule = typeof import('sharp');
type SharpFn = SharpModule extends { default: infer D } ? D : SharpModule;
const sharp = require('sharp') as SharpFn;

export const PRODUCT_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const PRODUCT_IMAGE_ALLOWED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

/** Longest edge of the stored display image / thumbnail, in pixels. */
const IMAGE_MAX_EDGE = 1024;
const THUMB_MAX_EDGE = 200;

@Injectable()
export class ProductImageStorageService {
  private readonly logger = new Logger(ProductImageStorageService.name);

  constructor(private readonly config: ConfigService, @Optional() private readonly accounting?: TenantStorageService) {}

  /**
   * Validate, compress, and persist a product image plus its thumbnail.
   * Everything is re-encoded to WebP via sharp, which both normalizes the
   * format (decode-reencode defuses crafted image payloads) and keeps files
   * small for mobile. Returns public URLs served from `/uploads/products/`.
   */
  async store(
    productId: string,
    file: Express.Multer.File,
    companyId?: string,
  ): Promise<{ imageUrl: string; thumbnailUrl: string }> {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Image upload was empty');
    }
    if (file.size > PRODUCT_IMAGE_MAX_BYTES) {
      throw new BadRequestException('Image exceeds maximum size of 8MB');
    }
    if (!PRODUCT_IMAGE_ALLOWED_MIME.has(file.mimetype)) {
      throw new BadRequestException('Image must be a PNG, JPEG, or WebP file');
    }

    let main: Buffer;
    let thumb: Buffer;
    try {
      const pipeline = sharp(file.buffer, { failOn: 'error' }).rotate();
      main = await pipeline
        .clone()
        .resize(IMAGE_MAX_EDGE, IMAGE_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
      thumb = await pipeline
        .clone()
        .resize(THUMB_MAX_EDGE, THUMB_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 70 })
        .toBuffer();
    } catch {
      throw new BadRequestException('File could not be decoded as an image');
    }

    const baseDir = this.config.get<string>('UPLOAD_STORAGE_DIR', './storage/uploads');
    const dir = path.join(baseDir, 'products');
    await fs.mkdir(dir, { recursive: true });

    // Timestamped names bust SPA/app caches after a re-upload while keeping
    // the productId prefix so stale files can be found and removed.
    const stamp = `${Date.now()}-${randomUUID()}`;
    const imageName = `${productId}-${stamp}.webp`;
    const thumbName = `${productId}-${stamp}-thumb.webp`;
    const tenant = companyId ?? TenantContext.get()?.companyId;
    if (this.accounting && !tenant) throw new ForbiddenException('Tenant scope required for product image');
    const write = async (name: string, buffer: Buffer) => {
      const save = () => fs.writeFile(path.join(dir, name), buffer, { mode: 0o644 });
      const cleanup = async () => { try { await fs.unlink(path.join(dir, name)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; } };
      if (this.accounting && tenant) await this.accounting.store(tenant, TenantStorageService.localKind('uploads', baseDir), `products/${name}`, buffer, save, cleanup);
      else await save();
    };
    await write(imageName, main);
    try { await write(thumbName, thumb); } catch (error) { await this.remove([`/uploads/products/${imageName}`], tenant ?? undefined); throw error; }

    return {
      imageUrl: `/uploads/products/${imageName}`,
      thumbnailUrl: `/uploads/products/${thumbName}`,
    };
  }

  /** Best-effort removal of previously stored files for this product. */
  async remove(urls: Array<string | null | undefined>, companyId?: string): Promise<void> {
    const baseDir = this.config.get<string>('UPLOAD_STORAGE_DIR', './storage/uploads');
    for (const url of urls) {
      if (!url || !url.startsWith('/uploads/products/')) continue;
      const name = path.basename(url);
      try {
        const remove = async () => { try { await fs.unlink(path.join(baseDir, 'products', name)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; } };
        const tenant = companyId ?? TenantContext.get()?.companyId;
        if (this.accounting && tenant) await this.accounting.remove(tenant, TenantStorageService.localKind('uploads', baseDir), `products/${name}`, remove);
        else await remove();
      } catch (err) {
        this.logger.warn(`Could not delete product image ${name}: ${String(err)}`);
      }
    }
  }
}
