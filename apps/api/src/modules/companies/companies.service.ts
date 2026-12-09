import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import {
  assertCompanyInTenant,
  companyIdForUser,
  companyListWhere,
  requireCompanyId,
} from '../../common/utils/shop-scope';
import { CreateCompanyDto } from './dto/create-company.dto';
import { UpdateCompanyDto } from './dto/update-company.dto';
import { BrandingProfileService } from '../../common/branding/branding-profile.service';
import { BrandingResolverService } from '../../common/branding/branding-resolver.service';
import type { UpdateBrandingProfileDto } from '../../common/branding/dto/update-branding-profile.dto';

/**
 * The company fields the company routes send back: the same in the list, in detail and in what update and deactivate
 * return. Never the whole row, which also holds the trial and billing columns, the payment subscription id and the
 * columns Softdigit's staff set (suspension, a plan granted without payment): none of those are for a tenant's users.
 */
const COMPANY_RESPONSE_SELECT = {
  id: true,
  companyCode: true,
  companyName: true,
  address: true,
  brandingProfileId: true,
  isActive: true,
  subscriptionPlan: true,
  subscriptionStatus: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CompanySelect;

@Injectable()
export class CompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly branding: BrandingProfileService,
    private readonly brandingResolver: BrandingResolverService,
  ) {}

  async list(user: RequestUser) {
    return this.prisma.company.findMany({
      where: companyListWhere(user),
      orderBy: { companyCode: 'asc' },
      select: COMPANY_RESPONSE_SELECT,
    });
  }

  async create(user: RequestUser, dto: CreateCompanyDto) {
    void dto;
    if (companyIdForUser(user)) {
      throw new BadRequestException(
        'Your organisation already exists. Update your company profile instead of creating another.',
      );
    }
    throw new BadRequestException(
      'New organisations are created during sign-up. Sign out and use Create account if you need a separate organisation.',
    );
  }

  async get(user: RequestUser, id: string) {
    const item = await this.prisma.company.findUnique({ where: { id }, select: COMPANY_RESPONSE_SELECT });
    if (!item) throw new NotFoundException('Company not found');
    assertCompanyInTenant(user, item.id);
    return item;
  }

  async update(user: RequestUser, id: string, dto: UpdateCompanyDto) {
    const current = await this.get(user, id);
    const updated = await this.prisma.company.update({
      where: { id },
      data: {
        companyCode: dto.companyCode,
        companyName: dto.companyName,
        address: dto.address,
        isActive: dto.isActive,
        updatedById: user.id,
      },
      select: COMPANY_RESPONSE_SELECT,
    });
    const nameChanged = dto.companyName !== undefined && dto.companyName !== current.companyName;
    const addressChanged = dto.address !== undefined && dto.address !== current.address;
    if (nameChanged || addressChanged) {
      await this.branding.bumpBrandingVersionForCompany(id, user);
    }
    return updated;
  }

  async updateBranding(
    user: RequestUser,
    id: string,
    dto: UpdateBrandingProfileDto,
    logo?: Express.Multer.File,
  ) {
    await this.get(user, id);
    return this.branding.updateCompanyBranding(user, id, dto, logo);
  }

  async getBranding(user: RequestUser, id: string) {
    await this.get(user, id);
    const profile = await this.brandingResolver.resolveForCompany(id);
    return {
      profile,
      health: this.brandingResolver.buildHealth(profile),
    };
  }

  async remove(user: RequestUser, id: string) {
    await this.get(user, id);
    const companyId = requireCompanyId(user);
    const shopCount = await this.prisma.shop.count({ where: { companyId } });
    if (shopCount > 0) {
      throw new BadRequestException(
        'Cannot deactivate this company while plants are still linked. Deactivate plants first.',
      );
    }
    return this.prisma.company.update({
      where: { id },
      data: { isActive: false, updatedById: user.id },
      select: COMPANY_RESPONSE_SELECT,
    });
  }
}
