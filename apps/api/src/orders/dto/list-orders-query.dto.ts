import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { OrderStatus } from '@prisma/client';

/**
 * What narrows the orders list, and how much of it comes back.
 *
 * The status filter lives HERE, on the server, and that is the whole point of this file. It used to
 * live in the browser: the web fetched the first hundred orders and filtered them in JavaScript, which
 * is fine for a studio with ninety orders and a lie for one with a hundred and ten. The hundred and
 * eleventh order simply did not exist as far as the screen was concerned — not in the list, not in the
 * chip counts, not in the «согласие устарело» banner. Paging over a filter that runs after the cut
 * would have made the lie longer, not shorter.
 */
export class ListOrdersQueryDto {
  @IsOptional()
  @IsIn(['NEW', 'IN_PROGRESS', 'READY', 'DELIVERED'])
  status?: OrderStatus;

  /** One car's history: everything this plate has ever been through. */
  @IsOptional()
  @IsString()
  vehicleId?: string;

  /**
   * One client's history — a different question from one car's, and a studio asks both: a household
   * keeps two cars and a company keeps ten, so «what has this person been through here» cannot be
   * answered by filtering on a plate.
   *
   * It narrows, it never widens: the master scope (`orderScopeFor`) is applied on top, so a MASTER
   * passing a clientId still sees only the orders that are his.
   */
  @IsOptional()
  @IsString()
  clientId?: string;

  @IsOptional()
  @IsString()
  branchId?: string;

  /**
   * Page size. Defaults to 100 — the cap the list has always had — so a caller that knows nothing about
   * paging sees exactly what it saw before. The web asks for 20.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}
