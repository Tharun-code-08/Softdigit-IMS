import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { PayslipVersion, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { BrandingResolverService } from '../../../common/branding/branding-resolver.service';
import { inlineUploadAsset } from '../../../common/pdf/inline-upload-asset';
import { onStoreOf, readStored, removeFile } from '../../../common/private-files/file-turns';
import { openFile, sealFile } from '../../../common/private-files/private-file';
import { Turns } from '../../../common/private-files/turns';
import { StorageService } from '../../../common/storage/storage.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { openEmployeeSecret } from '../../employees/employee-secrets';
import { firstPayrollShop } from './first-shop';
import { type KeptPayslip, toPrint } from './kept-payslip';
import { payslipKeyName } from './payslip-file-rotation';
import { payslipHtml } from './payslip-html';
import { pdfNotRead, pdfNotReady } from './payslip-refusals';
import { fileProblemOf } from './release-state';

type Version = Pick<PayslipVersion, 'id' | 'companyId' | 'employeeId' | 'printed'>;
const VERSION = { id: true, companyId: true, employeeId: true, printed: true } satisfies Prisma.PayslipVersionSelect;

/** Each PDF needs a page of a browser on the server, so there is one at a time, whatever it is for. */
const printing = new Turns();

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The PDFs of payslips. They lie encrypted in the store of the server, and no address of the store leads to one. */
@Injectable()
export class PayslipFilesService {
  private readonly logger = new Logger(PayslipFilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly branding: BrandingResolverService,
  ) {}

  /** Every PDF that is missing, one after the other. For every company, as that company; called with system access, which finds them. */
  async run(now = new Date()): Promise<void> {
    const isDue = { file: null, takenBackAt: null, OR: [{ fileNextAt: null }, { fileNextAt: { lte: now } }] } satisfies Prisma.PayslipVersionWhereInput;
    for (const { companyId } of await this.prisma.payslipVersion.groupBy({ by: ['companyId'], where: isDue, orderBy: { companyId: 'asc' } })) {
      // Not with runJobAsCompany: it refuses the work when the plan has ended or a limit is used up, and the payslips are due then too.
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
        const due = await this.prisma.payslipVersion.findMany({ where: { companyId, ...isDue }, orderBy: [{ fileTries: 'asc' }, { releasedAt: 'asc' }, { id: 'asc' }], select: VERSION });
        for (const version of due) {
          if (await this.claim(version.id, new Date())) await this.make(version).catch((error: unknown) => this.failed(version, error));
        }
      }).catch((error: unknown) => this.logger.error(`The payslips of company ${companyId} were not made: ${reasonOf(error)}`));
    }
  }

  /** It is tried again. When somebody in the company can put it right, the pages say so. */
  private async failed({ id }: Version, error: unknown): Promise<void> {
    this.logger.error(`The PDF of the payslip ${id} was not made. It is tried again: ${reasonOf(error)}`);
    await this.prisma.payslipVersion.update({ where: { id }, data: { fileProblem: fileProblemOf(error instanceof HttpException ? error.getStatus() : undefined) }, select: { id: true } });
  }

  /** The PDF that was made when the payslip was given out. */
  async read({ id, companyId }: Pick<Version, 'id' | 'companyId'>): Promise<Buffer> {
    const file = await this.prisma.payslipFile.findUnique({ where: { id } });
    if (!file) throw pdfNotReady();
    try {
      return openFile({ companyId, name: payslipKeyName(id) }, await readStored(this.storage, file.storageKey), file);
    } catch (error) {
      this.logger.error(`The payslip ${id} was not read`, error instanceof Error ? error.stack : String(error));
      throw pdfNotRead();
    }
  }

  /** The same content with two lines for signatures, for paper. It is made each time and kept nowhere. */
  async forSignatures(version: Version): Promise<Buffer> {
    return this.print(version, true);
  }

  /** Counted as a try before it begins, so that two servers do not make the same one, and one that never works does not hold up the others. */
  private async claim(id: string, now: Date): Promise<boolean> {
    // Again after 1 minute, then 2, 4 and so on, at most an hour.
    const taken = await this.prisma.$executeRaw`
      UPDATE payslip_versions SET file_tries = file_tries + 1, file_next_at = ${now}::timestamptz + make_interval(mins => least(60, 2 ^ least(file_tries, 6))::int)
      WHERE id = ${id}::uuid AND taken_back_at IS NULL AND (file_next_at IS NULL OR file_next_at <= ${now}::timestamptz)`;
    return taken > 0;
  }

  /**
   * The file before its row: with the row the payslip shows in the app. Each try has a place of its own, because the store never
   * writes over a file. The version names the place of the last try, and only that one can end with a row.
   */
  private async make(version: Version): Promise<void> {
    const { id, companyId } = version;
    const { file, key } = sealFile({ companyId, name: payslipKeyName(id) }, await this.print(version, false));
    const storageKey = `tenant-${companyId}/payslips/${randomUUID()}`;
    const { isMade, left } = await this.takePlace(id, storageKey);
    if (isMade) return;
    if (left) await removeFile(this.storage, companyId, left).catch((error: unknown) => this.logger.warn(`A file that belongs to no payslip was not removed: ${left}: ${reasonOf(error)}`));
    await onStoreOf(companyId, () => this.storage.writeBuffer(storageKey, file, { companyId, contentType: 'application/octet-stream' }));
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.payslipVersion.updateMany({ where: { id, fileKey: storageKey }, data: { fileKey: storageKey } });
      if (!count) throw new Error('A later try has taken over');
      await tx.payslipFile.create({ data: { id, companyId, createdAt: new Date(), storageKey, ...key } });
    });
  }

  /** From now on this try counts. `left`: where an earlier one, which ended without a row, can have left a file. */
  private takePlace(id: string, storageKey: string): Promise<{ isMade: boolean; left: string | null }> {
    return this.prisma.$transaction(async (tx) => {
      const [{ left }] = await tx.$queryRaw<{ left: string | null }[]>`SELECT file_key AS left FROM payslip_versions WHERE id = ${id}::uuid FOR UPDATE`;
      if (await tx.payslipFile.findUnique({ where: { id }, select: { id: true } })) return { isMade: true, left: null };
      await tx.payslipVersion.update({ where: { id }, data: { fileKey: storageKey }, select: { id: true } });
      return { isMade: false, left };
    });
  }

  private async print({ companyId, employeeId, printed }: Version, signatures: boolean): Promise<Buffer> {
    const [secrets, logo] = await Promise.all([
      this.prisma.employeeSecret.findMany({ where: { companyId, employeeId, kind: { in: ['UAN', 'ESI_NUMBER'] } } }),
      this.logoOf(companyId),
    ]);
    const numberOf = (kind: 'UAN' | 'ESI_NUMBER') => {
      const secret = secrets.find((row) => row.kind === kind);
      return secret ? openEmployeeSecret(secret) : null;
    };
    const html = payslipHtml(toPrint(printed as KeptPayslip, { uan: numberOf('UAN'), esiNumber: numberOf('ESI_NUMBER'), logo }), { signatures });
    // Loaded only when it is needed: it brings a whole browser.
    const { renderHtmlToPdfBuffer } = await import('../../../common/pdf/html-to-pdf.service');
    return printing.take('', () => renderHtmlToPdfBuffer(html, { pageSize: 'css' }));
  }

  private async logoOf(companyId: string): Promise<string | null> {
    const shopId = await firstPayrollShop(this.prisma, companyId);
    return shopId && inlineUploadAsset((await this.branding.resolveForShop(shopId)).logoUrl);
  }
}
