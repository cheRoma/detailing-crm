import { IsString } from 'class-validator';

export class AssignItemMasterDto {
  @IsString()
  masterId: string;
}
