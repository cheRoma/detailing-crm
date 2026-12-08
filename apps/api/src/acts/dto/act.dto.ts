import { AcceptanceActKind, InspectionSection } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { DEFECT_KINDS } from '../inspection-zones';

export class CreateActDto {
  @IsEnum(AcceptanceActKind)
  kind: AcceptanceActKind;
}

export class AddDefectDto {
  @IsEnum(InspectionSection)
  section: InspectionSection;

  @IsString()
  @MaxLength(64)
  zone: string;

  @IsIn(DEFECT_KINDS as unknown as string[])
  kind: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class SignActDto {
  /**
   * Photo of the signed paper, already uploaded to this order. Signing without evidence of the
   * signature would leave the act claiming a consent it cannot show.
   */
  @IsString()
  signatureMediaId: string;
}
