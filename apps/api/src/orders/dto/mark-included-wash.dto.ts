import { IsNotEmpty, IsString, ValidateIf } from 'class-validator';
import { AssignItemMasterDto } from './assign-item-master.dto';

export class MarkIncludedWashDto extends AssignItemMasterDto {
  // Older API callers omit this to accept the current tariff. The order card always sends it.
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  expectedWashServiceId?: string;
}
