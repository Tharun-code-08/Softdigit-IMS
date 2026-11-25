import { ExecutionContext, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { apiKeyFromHeaders } from '../../modules/api-access/api-key-format';
import { ApiKeysService } from '../../modules/api-access/api-keys.service';
import type { RequestUser } from '../types/request-user';

type AuthRequest = { headers?: Record<string, string | string[] | undefined>; ip?: string; user?: RequestUser };

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  private apiKeys?: ApiKeysService;

  constructor(
    private readonly reflector: Reflector,
    private readonly moduleRef: ModuleRef,
  ) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }
    // B6.2a: a request carrying an API key (X-Api-Key, or a bearer token starting sdk_) authenticates with it alone.
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const key = apiKeyFromHeaders(request?.headers);
    if (key) return this.authenticateApiKey(request, key);
    return super.canActivate(context) as boolean | Promise<boolean>;
  }

  private async authenticateApiKey(request: AuthRequest, key: string): Promise<boolean> {
    // Resolved lazily and across modules: this guard is also instantiated by @UseGuards in feature modules.
    this.apiKeys ??= this.moduleRef.get(ApiKeysService, { strict: false });
    if (!this.apiKeys) throw new ServiceUnavailableException('API keys are not available');
    request.user = await this.apiKeys.authenticate(key, request as { headers?: Record<string, unknown>; ip?: string });
    return true;
  }
}
