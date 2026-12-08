import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { StatementRangeDto } from '../../reports/dto/statement-range.dto';

export class ReconcilePayrollDto extends StatementRangeDto {
  @IsString() @IsNotEmpty() @MaxLength(512)
  key: string;

  @IsString() @IsNotEmpty() @MaxLength(128)
  version: string;

  @IsIn(['both', 'keep', 'working'])
  decision: 'both' | 'keep' | 'working';

  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(128)
  keepItemId?: string;
}
