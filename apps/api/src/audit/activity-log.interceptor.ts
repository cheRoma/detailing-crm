import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Observable } from 'rxjs';
import { concatMap } from 'rxjs/operators';
import { PrismaService } from '../prisma/prisma.service';

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
const NO_HTTP_AUDIT = Symbol('NO_HTTP_AUDIT');
/** The preview is read-only; its confirmation writes its own replay-safe audit event. */
export const NoHttpAudit = () => SetMetadata(NO_HTTP_AUDIT, true);

/** The slice of the Express request this interceptor reads. Nest augments it with `user` at auth. */
interface AuditRequest {
  method: string;
  originalUrl?: string;
  url?: string;
  params?: Record<string, string>;
  user?: { sub: string; orgId: string };
}

/** Appends one activity_log row per successful mutating request by an authenticated user. */
@Injectable()
export class ActivityLogInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<AuditRequest>();
    if (Reflect.getMetadata(NO_HTTP_AUDIT, ctx.getHandler())) return next.handle();
    const shouldLog = MUTATING.has(req.method) && req.user?.sub && req.user?.orgId;

    return next.handle().pipe(
      concatMap(async (data) => {
        if (shouldLog) {
          try {
            await this.write(req, data);
          } catch (err) {
            // Never let audit logging break the business action.
            console.error('activity log write failed', err);
          }
        }
        return data;
      }),
    );
  }

  private async write(req: AuditRequest, data: unknown) {
    // Only ever called under `shouldLog`, which proved `user` is present; re-read it so the types
    // agree and a future caller cannot slip past.
    const user = req.user;
    if (!user) return;

    // Store the concrete request path (not the route template), stripped of the query string.
    const path: string = (req.originalUrl ?? req.url ?? '').split('?')[0];
    const segments = path.split('/').filter(Boolean);
    const entityType = segments[0] ?? 'unknown';
    const params = req.params ?? {};
    const entityId =
      params.id ?? params.orderId ?? params.bookingId ?? params.supplierId ??
      (data && typeof data === 'object' && 'id' in data ? (data as { id?: string }).id : undefined) ?? null;

    await this.prisma.activityLog.create({
      data: {
        orgId: user.orgId,
        userId: user.sub,
        action: `${req.method} ${entityType}`,
        entityType,
        entityId: entityId ?? null,
        method: req.method,
        path,
        // Params only — never the request body (avoids logging passwords/tokens/PII).
        // NOTE: future routes with sensitive path params would need per-key redaction here.
        metadata: Object.keys(params).length ? params : undefined,
      },
    });
  }
}
