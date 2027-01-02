import { Injectable, Logger } from '@nestjs/common';
import { StorageService } from '@/common/storage/storage.service';
import type { AiAttachment } from '../ai/provider/ai-provider.interface';
import { inspectPhotos } from './attachment-inspection';

const ENDINGS: Record<AiAttachment['mediaType'], string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf' };

/**
 * The pages of a paper between its upload and its reading, in the company's own folder. They lie there for the minute it takes;
 * the reading keeps its own copies. Call it inside the company the pages belong to.
 */
@Injectable()
export class PaperPagesService {
  private readonly logger = new Logger(PaperPagesService.name);

  constructor(private readonly storage: StorageService) {}

  /** Where the pages of one try go. Known before anything is stored, so that whoever clears up can be told first. */
  keysFor(companyId: string, attempt: string, pages: AiAttachment[]): string[] {
    return pages.map((page, i) => `tenant-${companyId}/ai-papers/${attempt}/${i + 1}.${ENDINGS[page.mediaType]}`);
  }

  async keep(companyId: string, keys: string[], pages: AiAttachment[]): Promise<void> {
    for (const [i, key] of keys.entries()) await this.storage.writeBuffer(key, Buffer.from(pages[i].data, 'base64'), { companyId, contentType: pages[i].mediaType });
  }

  /** The pages as they were sent, checked again like an upload. Throws when one is gone. */
  async read(keys: string[], names: string[]): Promise<AiAttachment[]> {
    const files = [];
    for (const [i, key] of keys.entries()) {
      const buffer = await this.storage.readBuffer(key);
      files.push({ originalname: names[i] ?? '', buffer, size: buffer.length });
    }
    return inspectPhotos(files);
  }

  /** Never throws: false when a page could not be deleted, and then the clean-up a day later tries again. */
  async remove(keys: string[]): Promise<boolean> {
    let gone = true;
    for (const key of keys) {
      try {
        await this.storage.deleteObject(key);
      } catch (err) {
        gone = false;
        this.logger.warn(`Could not delete a page of a paper (${key}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return gone;
  }
}
