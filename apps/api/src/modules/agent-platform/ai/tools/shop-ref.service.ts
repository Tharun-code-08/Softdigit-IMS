import { Injectable, OnModuleInit } from '@nestjs/common';
import { ShopsService } from '@/modules/shops/shops.service';
import { shopIdFromName } from './shop-ref';
import { ToolRegistry } from './tool-registry';

/** Lets a tool take a store's name where it wants an id (see shop-ref.ts). The stores are the person's own. */
@Injectable()
export class ShopRefService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly shops: ShopsService,
  ) {}

  onModuleInit(): void {
    this.registry.setShopResolver(async (user, name) => shopIdFromName(name, (await this.shops.list(user, {})).data as { id: string; shopName?: string | null }[]));
  }
}
