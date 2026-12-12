import { IsBoolean, IsUUID } from 'class-validator';

export class ViewPresenceDto {
  @IsUUID() sessionId!: string;
  @IsBoolean() active!: boolean;
}
